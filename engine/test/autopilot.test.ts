import { describe, it, expect } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { autopilotMessage, dcaNext, dcaSlot, reasonHash, type AutopilotAction, type TradeResult } from "@helmprotocol/sdk";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { Vault } from "../src/autopilot/crypto.js";
import { AuthError, authorise, readWrite } from "../src/autopilot/auth.js";
import { ParamError, cleanParams, tokenOf, type Tok } from "../src/autopilot/params.js";
import { amountFor, averageCost, costOf, dipDue, dropBps, exitDecision, paidPrice8, rebalancePlan, usdOf } from "../src/autopilot/rules.js";
import { GIVE_UP_SECONDS, Scheduler, fmt, stamp, type AccountState, type Outcome, type Ports, type Quote } from "../src/autopilot/scheduler.js";
import { Store, type KeyRow } from "../src/autopilot/store.js";
import { Autopilot, AutopilotError, autopilotMode } from "../src/autopilot/index.js";

const ACC = "0x1111111111111111111111111111111111111111";
const SECRET = "a-test-secret-that-is-long-enough-000000";
const USD = 1_000_000n;
const E18 = 10n ** 18n;
// Monday 5 January 2026 00:00 UTC
const MON = 1_767_571_200;

describe("the Autopilot key at rest", () => {
  const pk = generatePrivateKey();
  it("opens what it sealed, and the sealed text does not hold the key", () => {
    const v = new Vault(SECRET);
    const sealed = v.seal(ACC, pk);
    expect(sealed).not.toContain(pk.slice(2));
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(v.open(ACC, sealed)).toBe(pk);
    expect(v.seal(ACC, pk)).not.toBe(sealed);
  });
  it("does not open under another account, another secret or after a change", () => {
    const v = new Vault(SECRET);
    const sealed = v.seal(ACC, pk);
    expect(() => v.open("0x2222222222222222222222222222222222222222", sealed)).toThrow();
    expect(() => new Vault(SECRET.replace("a-", "b-")).open(ACC, sealed)).toThrow();
    const parts = sealed.split(".");
    parts[3] = Buffer.from(Buffer.from(parts[3]!, "base64url").map((b, i) => (i === 0 ? b ^ 1 : b))).toString("base64url");
    expect(() => v.open(ACC, parts.join("."))).toThrow();
  });
  it("refuses to work without a real secret", () => {
    expect(() => new Vault("")).toThrow(/HELM_AUTOPILOT_SECRET/);
    expect(() => new Vault("short")).toThrow(/at least 32/);
  });
});

describe("only the owner changes an account's Autopilot", () => {
  const owner = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  const ownerOf = async (a: string) => (a === ACC ? owner.address : null);
  const now = 1_800_000_000;
  const sign = async (who: typeof owner, over: Partial<{ account: string; action: AutopilotAction; payload: unknown; nonce: string; expires: number }> = {}) => {
    const w = { account: ACC, action: "set" as AutopilotAction, payload: { kind: "dca", params: { token: "NVDA", amountUsdg: "50", interval: "weekly", weekday: 0, hour: 14 } }, nonce: "abcdef0123456789", expires: now + 300, ...over };
    return { action: w.action, payload: w.payload, nonce: w.nonce, expires: w.expires, signature: await who.signMessage({ message: autopilotMessage(w) }) };
  };

  it("takes a change the owner signed", async () => {
    const store = new Store(openDb(":memory:"));
    expect(await authorise(store, ownerOf, ACC, readWrite(await sign(owner)), now)).toBe(owner.address.toLowerCase());
  });
  it("refuses any other signer", async () => {
    const store = new Store(openDb(":memory:"));
    await expect(authorise(store, ownerOf, ACC, readWrite(await sign(other)), now)).rejects.toMatchObject({ status: 403 });
  });
  it("refuses the same signed change twice", async () => {
    const store = new Store(openDb(":memory:"));
    const w = readWrite(await sign(owner));
    await authorise(store, ownerOf, ACC, w, now);
    await expect(authorise(store, ownerOf, ACC, w, now + 5)).rejects.toMatchObject({ status: 409 });
  });
  it("refuses an expired change and one dated too far ahead", async () => {
    const store = new Store(openDb(":memory:"));
    await expect(authorise(store, ownerOf, ACC, readWrite(await sign(owner, { expires: now - 1 })), now)).rejects.toMatchObject({ status: 401 });
    await expect(authorise(store, ownerOf, ACC, readWrite(await sign(owner, { expires: now + 86_400 })), now)).rejects.toMatchObject({ status: 401 });
  });
  it("refuses settings, an action or an account other than the ones signed", async () => {
    const store = new Store(openDb(":memory:"));
    const w = await sign(owner);
    await expect(authorise(store, ownerOf, ACC, readWrite({ ...w, payload: { kind: "dca", params: { token: "NVDA", amountUsdg: "5000", interval: "weekly", weekday: 0, hour: 14 } } }), now)).rejects.toMatchObject({ status: 403 });
    await expect(authorise(store, ownerOf, ACC, readWrite({ ...w, action: "delete" }), now)).rejects.toMatchObject({ status: 403 });
    const elsewhere = "0x3333333333333333333333333333333333333333";
    await expect(authorise(store, async () => owner.address, elsewhere, readWrite(w), now)).rejects.toMatchObject({ status: 403 });
  });
  it("refuses an address that is not a Helm account, and input that is not a signed change", async () => {
    const store = new Store(openDb(":memory:"));
    await expect(authorise(store, async () => null, ACC, readWrite(await sign(owner)), now)).rejects.toMatchObject({ status: 404 });
    expect(() => readWrite({ action: "withdraw" })).toThrow(AuthError);
    expect(() => readWrite({ action: "set", nonce: "x", expires: now, signature: "0x00" })).toThrow(/nonce/);
    expect(() => readWrite({ action: "set", nonce: "abcdef0123456789", expires: now, signature: "0x1234" })).toThrow(/signature/);
  });
  it("the signed payload's key order does not matter", async () => {
    const store = new Store(openDb(":memory:"));
    const w = await sign(owner, { payload: { kind: "dca", params: { hour: 14, weekday: 0, interval: "weekly", amountUsdg: "50", token: "NVDA" } } });
    await authorise(store, ownerOf, ACC, readWrite({ ...w, payload: { params: { token: "NVDA", amountUsdg: "50", interval: "weekly", weekday: 0, hour: 14 }, kind: "dca" } }), now);
  });
});

describe("what a strategy may hold", () => {
  it("reads each kind into a clean object", () => {
    expect(cleanParams("dca", { token: "nvda", amountUsdg: "50.00", interval: "weekly", weekday: 2, hour: 14, extra: "x" })).toEqual({ token: "NVDA", amountUsdg: "50", interval: "weekly", weekday: 2, hour: 14 });
    expect(cleanParams("dca", { token: "ETH", amountUsdg: "12.5", interval: "daily", hour: 0 })).toEqual({ token: "ETH", amountUsdg: "12.5", interval: "daily", weekday: 0, hour: 0 });
    expect(cleanParams("rebalance", { targets: [{ token: "NVDA", pct: 40 }, { token: "ETH", pct: 20 }], driftPct: 5 })).toEqual({ targets: [{ token: "NVDA", pct: 40 }, { token: "ETH", pct: 20 }], driftPct: 5 });
    expect(cleanParams("dip", { token: "TSLA", dropPct: 8, lookbackDays: 7, amountUsdg: "100", cooldownHours: 24 })).toEqual({ token: "TSLA", dropPct: 8, lookbackDays: 7, amountUsdg: "100", cooldownHours: 24 });
    expect(cleanParams("exit", { rules: [{ token: "NVDA", takeProfitPct: 20, stopLossPct: "" }] })).toEqual({ rules: [{ token: "NVDA", takeProfitPct: 20, stopLossPct: null }] });
  });
  it("refuses what is out of range", () => {
    const bad = (kind: Parameters<typeof cleanParams>[0], p: unknown, re: RegExp) => expect(() => cleanParams(kind, p)).toThrow(re);
    bad("dca", { token: "USDG", amountUsdg: "50", interval: "daily", hour: 1 }, /not a token/);
    bad("dca", { token: "DOGE", amountUsdg: "50", interval: "daily", hour: 1 }, /not a token/);
    bad("dca", { token: "NVDA", amountUsdg: "0.5", interval: "daily", hour: 1 }, /1 to 1,000,000/);
    bad("dca", { token: "NVDA", amountUsdg: "1.0000001", interval: "daily", hour: 1 }, /6 decimals/);
    bad("dca", { token: "NVDA", amountUsdg: "-5", interval: "daily", hour: 1 }, /amount/);
    bad("dca", { token: "NVDA", amountUsdg: "50", interval: "hourly", hour: 1 }, /daily or weekly/);
    bad("dca", { token: "NVDA", amountUsdg: "50", interval: "weekly", weekday: 7, hour: 1 }, /weekday/);
    bad("dca", { token: "NVDA", amountUsdg: "50", interval: "daily", hour: 24 }, /hour/);
    bad("dca", { token: "NVDA", amountUsdg: "50", interval: "daily", hour: 1.5 }, /hour/);
    bad("rebalance", { targets: [], driftPct: 5 }, /one to three/);
    bad("rebalance", { targets: [{ token: "NVDA", pct: 60 }, { token: "ETH", pct: 50 }], driftPct: 5 }, /more than 100/);
    bad("rebalance", { targets: [{ token: "NVDA", pct: 30 }, { token: "NVDA", pct: 30 }], driftPct: 5 }, /twice/);
    bad("rebalance", { targets: [{ token: "NVDA", pct: 30 }], driftPct: 0 }, /drift/);
    bad("dip", { token: "NVDA", dropPct: 0, lookbackDays: 7, amountUsdg: "10", cooldownHours: 24 }, /drop/);
    bad("dip", { token: "NVDA", dropPct: 5, lookbackDays: 90, amountUsdg: "10", cooldownHours: 24 }, /lookback/);
    bad("exit", { rules: [{ token: "NVDA" }] }, /take profit, a stop loss or both/);
    bad("exit", { rules: [{ token: "NVDA", stopLossPct: 100 }] }, /stop loss/);
    bad("exit", { rules: [{ token: "NVDA", stopLossPct: 5 }, { token: "NVDA", takeProfitPct: 5 }] }, /two exit rules/);
    bad("exit", null, /missing/);
    expect(() => cleanParams("dca", [])).toThrow(ParamError);
  });
});

describe("DCA times", () => {
  it("daily: the latest hour that has come, and the next", () => {
    const p = { interval: "daily" as const, weekday: 0, hour: 14 };
    expect(dcaSlot(p, MON + 14 * 3600)).toBe(MON + 14 * 3600);
    expect(dcaSlot(p, MON + 14 * 3600 - 1)).toBe(MON - 86_400 + 14 * 3600);
    expect(dcaSlot(p, MON + 23 * 3600)).toBe(MON + 14 * 3600);
    expect(dcaNext(p, MON + 15 * 3600)).toBe(MON + 86_400 + 14 * 3600);
  });
  it("weekly: Monday is 0, and the slot is at most a week old", () => {
    const p = { interval: "weekly" as const, weekday: 2, hour: 9 };
    const wed = MON + 2 * 86_400 + 9 * 3600;
    expect(dcaSlot(p, wed)).toBe(wed);
    expect(dcaSlot(p, wed - 1)).toBe(wed - 7 * 86_400);
    expect(dcaSlot(p, wed + 6 * 86_400)).toBe(wed);
    expect(dcaNext(p, wed + 60)).toBe(wed + 7 * 86_400);
    expect(dcaSlot({ interval: "weekly", weekday: 0, hour: 0 }, MON)).toBe(MON);
    expect(dcaSlot({ interval: "weekly", weekday: 6, hour: 23 }, MON)).toBe(MON - 3600);
  });
});

describe("rebalance arithmetic", () => {
  const P = (d: number) => BigInt(Math.round(d * 1e8));
  it("leaves a mix inside its drift alone", () => {
    const plan = rebalancePlan([{ token: "NVDA", balance: 2n * E18, decimals: 18, price8: P(200), targetPct: 40 }], { balance: 560n * USD, price8: P(1) }, 5);
    // NVDA is 400 of 960: 41.6%, inside 40% plus or minus 5 points
    expect(plan.weights[0]!.nowBps).toBe(4166);
    expect(plan.trades).toEqual([]);
  });
  it("sells what is over and buys what is under, back to the target", () => {
    const plan = rebalancePlan(
      [
        { token: "NVDA", balance: 4n * E18, decimals: 18, price8: P(200), targetPct: 40 },
        { token: "ETH", balance: 0n, decimals: 18, price8: P(3000), targetPct: 20 },
      ],
      { balance: 200n * USD, price8: P(1) },
      5,
    );
    expect(plan.total).toBe(1000n * USD);
    expect(plan.trades.map((t) => [t.side, t.token, t.usd])).toEqual([
      ["sell", "NVDA", 400n * USD],
      ["buy", "ETH", 200n * USD],
    ]);
    expect(plan.trades[0]!.amountIn).toBe(2n * E18);
    expect(plan.trades[1]!.amountIn).toBe(200n * USD);
  });
  it("rounds down and never plans more than the account holds", () => {
    const plan = rebalancePlan([{ token: "NVDA", balance: 1n * E18, decimals: 18, price8: P(333.33333333), targetPct: 90 }], { balance: 10n * USD, price8: P(1) }, 1);
    // wants about 309 dollars of NVDA, holds 333: a small sale, in whole units of the token, rounded down
    const t = plan.trades[0]!;
    expect(t.side).toBe("sell");
    expect(t.amountIn <= 1n * E18).toBe(true);
    expect(usdOf(t.amountIn, P(333.33333333), 18) <= t.usd).toBe(true);
    const buy = rebalancePlan([{ token: "NVDA", balance: 0n, decimals: 18, price8: P(200), targetPct: 100 }], { balance: 37_123_456n, price8: P(1) }, 1);
    expect(buy.trades[0]!.amountIn).toBe(37_123_456n);
  });
  it("buys share the USDG on hand and tiny trades are dropped", () => {
    const plan = rebalancePlan(
      [
        { token: "NVDA", balance: 0n, decimals: 18, price8: P(200), targetPct: 50 },
        { token: "TSLA", balance: 10n * E18, decimals: 18, price8: P(100), targetPct: 50 },
      ],
      { balance: 100n * USD, price8: P(1) },
      5,
    );
    // total 1,100: NVDA wants 550 but only 100 USDG is there
    expect(plan.trades.find((t) => t.side === "buy")!.amountIn).toBe(100n * USD);
    const none = rebalancePlan([{ token: "NVDA", balance: 0n, decimals: 18, price8: P(200), targetPct: 50 }], { balance: 1_500_000n, price8: P(1) }, 1);
    expect(none.trades).toEqual([]);
    expect(rebalancePlan([{ token: "NVDA", balance: 0n, decimals: 18, price8: P(200), targetPct: 50 }], { balance: 0n, price8: P(1) }, 1).trades).toEqual([]);
  });
  it("converts dollars and amounts on the digits", () => {
    expect(usdOf(1n * E18, P(123.45), 18)).toBe(123_450_000n);
    expect(amountFor(100n * USD, P(200), 18)).toBe(E18 / 2n);
    expect(amountFor(1n, P(3), 18)).toBe(333_333_333_333n);
    expect(amountFor(100n * USD, 0n, 18)).toBe(0n);
  });
});

describe("buy the dip arithmetic", () => {
  it("measures the drop from the high and the price really paid", () => {
    expect(dropBps(20_000_000_000n, 18_400_000_000n)).toBe(800);
    expect(dropBps(20_000_000_000n, 21_000_000_000n)).toBe(0);
    expect(paidPrice8(100n * USD, E18 / 2n, 18)).toBe(20_000_000_000n);
    expect(paidPrice8(100n * USD, 0n, 18)).toBe(0n);
  });
  it("is due at the drop, not before, and rests through the cooldown", () => {
    const a = { high8: 20_000_000_000n, dropPct: 8, cooldownHours: 24, now: 1_000_000 };
    expect(dipDue({ ...a, price8: 18_400_000_000n, lastRunAt: null }).due).toBe(true);
    expect(dipDue({ ...a, price8: 18_400_000_001n, lastRunAt: null }).due).toBe(false);
    expect(dipDue({ ...a, price8: 15_000_000_000n, lastRunAt: 1_000_000 - 3600 })).toMatchObject({ due: false, coolingUntil: 1_000_000 - 3600 + 86_400 });
    expect(dipDue({ ...a, price8: 15_000_000_000n, lastRunAt: 1_000_000 - 86_400 }).due).toBe(true);
    expect(dipDue({ ...a, high8: null, price8: 1n, lastRunAt: null }).due).toBe(false);
  });
});

describe("exit rule arithmetic", () => {
  const N = "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec";
  const U = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
  const buy = (units: bigint, usd: bigint) => ({ tokenIn: U, tokenOut: N, amountIn: usd, amountOut: units, usd });
  const sell = (units: bigint, usd: bigint) => ({ tokenIn: N, tokenOut: U, amountIn: units, amountOut: usd, usd });
  it("averages buys and takes a sale's share off the cost", () => {
    const avg = averageCost([buy(1n * E18, 200n * USD), buy(1n * E18, 100n * USD)], N);
    expect(avg).toEqual({ units: 2n * E18, costUsd: 300n * USD });
    const after = averageCost([buy(1n * E18, 200n * USD), buy(1n * E18, 100n * USD), sell(E18 / 2n, 90n * USD)], N);
    expect(after).toEqual({ units: (3n * E18) / 2n, costUsd: 225n * USD });
    expect(averageCost([sell(1n * E18, 90n * USD)], N)).toEqual({ units: 0n, costUsd: 0n });
    expect(averageCost([buy(1n * E18, 100n * USD), sell(5n * E18, 90n * USD)], N)).toEqual({ units: 0n, costUsd: 0n });
  });
  it("prices the whole balance at the average, and has no cost for what was never bought", () => {
    expect(costOf({ units: 2n * E18, costUsd: 300n * USD }, 2n * E18)).toBe(300n * USD);
    expect(costOf({ units: 2n * E18, costUsd: 300n * USD }, 3n * E18)).toBe(450n * USD);
    expect(costOf({ units: 0n, costUsd: 0n }, 3n * E18)).toBe(null);
  });
  it("takes profit at the gain, stops at the loss, and waits between", () => {
    const r = { costUsd: 100n * USD, takeProfitPct: 20, stopLossPct: 10 };
    expect(exitDecision({ ...r, proceedsUsd: 120n * USD })).toEqual({ action: "take-profit", pnlBps: 2000 });
    expect(exitDecision({ ...r, proceedsUsd: 119_990_000n }).action).toBe(null);
    expect(exitDecision({ ...r, proceedsUsd: 90n * USD })).toEqual({ action: "stop-loss", pnlBps: -1000 });
    expect(exitDecision({ ...r, proceedsUsd: 90_010_000n }).action).toBe(null);
    expect(exitDecision({ ...r, stopLossPct: null, proceedsUsd: 10n * USD }).action).toBe(null);
    expect(exitDecision({ ...r, costUsd: 0n, proceedsUsd: 10n * USD }).action).toBe(null);
  });
});

// ---------------------------------------------------------------- the scheduler against a stand-in chain

function world(over: Partial<AccountState> = {}) {
  const store = new Store(openDb(":memory:"));
  const key = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
  const w = {
    store,
    key,
    state: { now: MON + 14 * 3600 + 30, frozen: false, agent: { known: true, active: true }, gasWei: 10n ** 15n, gasNeeded: 10n ** 13n, ...over } as AccountState,
    bal: new Map<string, bigint>([["USDG", 1000n * USD]]),
    price: new Map<string, bigint>(),
    high: new Map<string, bigint>(),
    // tokens out per USDG (6 decimals) in, as a price in dollars
    px: new Map<string, number>([["NVDA", 200], ["ETH", 3000], ["TSLA", 100]]),
    check: { code: 0, name: "OK", text: "" } as Pick<Quote, "code" | "name" | "text">,
    result: null as null | ((n: number) => TradeResult | Error),
    sent: [] as { tokenIn: string; tokenOut: string; amountIn: bigint; reason: string }[],
    outcomes: new Map<string, Outcome>(),
    waiting: new Set<number>(),
    costs: [] as { tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; usd: bigint }[],
  };
  const out = (tin: Tok, tout: Tok, amt: bigint) => (tin.symbol === "USDG" ? (amt * 10n ** 12n * 100n) / BigInt(Math.round(w.px.get(tout.symbol)! * 100)) : (amt * BigInt(Math.round(w.px.get(tin.symbol)! * 100))) / 100n / 10n ** 12n);
  const ports: Ports = {
    state: async () => ({ ...w.state, agent: { ...w.state.agent } }),
    balances: async (_a, toks) => toks.map((t) => w.bal.get(t.symbol) ?? 0n),
    price8: (t) => w.price.get(t) ?? null,
    high8: (t) => w.high.get(t) ?? null,
    quote: async (_k, tin, tout, amt) => ({ out: out(tin, tout, amt), ...w.check }),
    trade: async (_k, tin, tout, amt, reason) => {
      w.sent.push({ tokenIn: tin.symbol, tokenOut: tout.symbol, amountIn: amt, reason });
      const r = w.result ? w.result(w.sent.length) : ({ status: "done", tx: ("0x" + String(w.sent.length).padStart(64, "0")) as `0x${string}`, amountIn: amt, amountOut: out(tin, tout, amt), route: "Uniswap v3 0.05%", reasonSaved: true } as TradeResult);
      if (r instanceof Error) throw r;
      return r;
    },
    costTrades: () => w.costs,
    outcome: (_a, _k, h) => w.outcomes.get(h) ?? null,
    queueWaiting: (_a, id) => w.waiting.has(id),
  };
  store.putKey(ACC, key, "sealed", 0);
  store.setEnabled(ACC, true, 0);
  const sched = new Scheduler(store, ports, () => w.state.now);
  return { ...w, w, ports, sched, k: () => store.key(ACC) as KeyRow, runs: () => store.runs(ACC) };
}
const DCA = { token: "NVDA", amountUsdg: "50", interval: "daily" as const, weekday: 0, hour: 14 };

describe("the scheduler: DCA", () => {
  it("buys once when its hour comes, with a clear reason, and never twice for the same slot", async () => {
    const x = world();
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    await x.sched.tick();
    await x.sched.tick();
    expect(x.sent.length).toBe(1);
    expect(x.sent[0]).toMatchObject({ tokenIn: "USDG", tokenOut: "NVDA", amountIn: 50n * USD });
    expect(x.sent[0]!.reason).toBe("Autopilot DCA, daily 50 USDG into NVDA. Run of 5 Jan 14h00 UTC.");
    const [r] = x.runs();
    expect(r).toMatchObject({ kind: "dca", status: "done", slot: String(MON + 14 * 3600), tokenIn: "USDG", tokenOut: "NVDA", amountIn: "50000000" });
    expect(r!.amountOut).toBe((E18 / 4n).toString());
  });
  it("runs again at the next slot, and shows when that is", async () => {
    const x = world();
    x.store.setStrategy(ACC, "dca", DCA, MON);
    expect(x.store.strategy(ACC, "dca")!.nextRunAt).toBe(null);
    await x.sched.tick();
    expect(x.store.strategy(ACC, "dca")!.nextRunAt).toBe(MON + 14 * 3600);
    await x.sched.tick();
    expect(x.store.strategy(ACC, "dca")!.nextRunAt).toBe(MON + 86_400 + 14 * 3600);
    x.w.state.now += 86_400;
    await x.sched.tick();
    expect(x.sent.length).toBe(2);
    expect(x.sent[1]!.reason).toContain("6 Jan 14h00 UTC");
  });
  it("a new or changed strategy never runs for a time already past", async () => {
    const x = world();
    x.store.setStrategy(ACC, "dca", DCA, MON + 14 * 3600 + 10);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.runs().length).toBe(0);
  });
  it("skips a slot it missed by more than the grace time", async () => {
    const x = world({ now: MON + 21 * 3600 });
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
  });
  it("a paused strategy and a disabled Autopilot do nothing", async () => {
    const x = world();
    x.store.setStrategy(ACC, "dca", DCA, MON);
    x.store.pauseStrategy(ACC, "dca", false, MON);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    // resumed after the hour: waits for the next one
    x.store.pauseStrategy(ACC, "dca", true, x.w.state.now);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    x.store.setStrategy(ACC, "dca", DCA, MON);
    x.store.setEnabled(ACC, false, MON, "owner");
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
  });
  it("refuses, with the rule, when the account holds too little USDG", async () => {
    const x = world();
    x.bal.set("USDG", 49_999_999n);
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.runs().length).toBe(1);
    expect(x.runs()[0]).toMatchObject({ status: "refused", rule: "InsufficientBalance" });
    expect(x.runs()[0]!.detail).toContain("49.99 USDG");
  });
  it("records a trade the account's rules refuse, with the rule", async () => {
    const x = world();
    x.w.check = { code: 8, name: "OutsideHours", text: "Outside the account's active hours." };
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.runs()).toHaveLength(1);
    expect(x.runs()[0]).toMatchObject({ status: "refused", rule: "OutsideHours", detail: "Outside the account's active hours." });
  });
  it("records a trade refused at the last step (the simulation or the chain)", async () => {
    const x = world();
    x.w.result = () => ({ status: "refused", code: "SellCheckFailed", text: "The sell check failed." });
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    await x.sched.tick();
    expect(x.sent.length).toBe(1);
    expect(x.runs()[0]).toMatchObject({ status: "refused", rule: "SellCheckFailed" });
  });
  it("a trade over a limit is recorded as waiting for approval", async () => {
    const x = world();
    x.w.check = { code: 1, name: "QUEUE", text: "Over a limit" };
    x.w.result = () => ({ status: "queued", tx: ("0x" + "9".repeat(64)) as `0x${string}`, queueId: 7n, text: "Over a limit: the trade is waiting for the owner's approval.", reasonSaved: true });
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    await x.sched.tick();
    expect(x.sent.length).toBe(1);
    expect(x.runs()[0]).toMatchObject({ status: "queued", queueId: 7, rule: "QUEUE" });
  });
  it("too soon after the key's last trade is not a refusal: the run waits a turn", async () => {
    const x = world();
    x.w.check = { code: 9, name: "TooSoon", text: "Too soon after this agent's last trade." };
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    expect(x.runs().length).toBe(0);
    x.w.check = { code: 0, name: "OK", text: "" };
    x.w.state.now += 60;
    await x.sched.tick();
    expect(x.sent.length).toBe(1);
  });
});

describe("the scheduler: frozen, revoked, no gas", () => {
  it("a frozen account is refused, once per slot, and nothing is sent", async () => {
    const x = world({ frozen: true });
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.runs()).toHaveLength(1);
    expect(x.runs()[0]).toMatchObject({ status: "refused", rule: "IsFrozen" });
  });
  it("a revoked key turns Autopilot off and says so once", async () => {
    const x = world();
    x.w.state.agent = { known: true, active: false };
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    await x.sched.tick();
    x.w.state.now += 86_400;
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.k().enabled).toBe(0);
    expect(x.k().note).toBe("revoked");
    expect(x.runs()).toHaveLength(1);
    expect(x.runs()[0]).toMatchObject({ kind: "system", status: "refused", rule: "NotAgent" });
  });
  it("a key not added to the account yet only waits", async () => {
    const x = world();
    x.w.state.agent = { known: false, active: false };
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.runs().length).toBe(0);
    expect(x.k().enabled).toBe(1);
    expect(x.store.strategy(ACC, "dca")!.watch).toMatch(/Waiting for the Autopilot key/);
  });
  it("no gas is refused with its own rule", async () => {
    const x = world({ gasWei: 0n });
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.runs()[0]).toMatchObject({ status: "refused", rule: "NoGas" });
  });
  it("one account failing does not stop the next", async () => {
    const x = world();
    const B = "0x2222222222222222222222222222222222222222";
    x.store.putKey(B, x.key, "sealed", 0);
    x.store.setEnabled(B, true, 0);
    x.store.setStrategy(B, "dca", DCA, MON);
    const state = x.ports.state;
    x.ports.state = async (a, k) => {
      if (a === ACC) throw new Error("node down https://secret.example/key");
      return state(a, k);
    };
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    expect(x.sent.length).toBe(1);
    expect(x.sched.errors.get(ACC)).toBe("node down <node>");
  });
});

describe("the scheduler: a crash in the middle", () => {
  it("a run whose answer was lost stays pending, blocks everything else, and is settled from the chain", async () => {
    const x = world();
    x.w.result = () => new Error("socket hang up");
    x.store.setStrategy(ACC, "dca", DCA, MON);
    x.store.setStrategy(ACC, "dip", { token: "ETH", dropPct: 5, lookbackDays: 7, amountUsdg: "10", cooldownHours: 24 }, MON);
    x.high.set(tokenOf("ETH").address, 400_000_000_000n);
    await x.sched.tick();
    expect(x.sent.length).toBe(1);
    expect(x.runs()[0]!.status).toBe("pending");
    // a new process: same database, nothing sent again, nothing else started while it is open
    x.w.result = null;
    const again = new Scheduler(x.store, x.ports, () => x.w.state.now);
    await again.tick();
    await again.tick();
    expect(x.sent.length).toBe(1);
    // the reader finds the trade on chain under the run's reason hash
    x.outcomes.set(reasonHash(x.sent[0]!.reason).toLowerCase(), { status: "done", tx: "0x" + "5".repeat(64), amountOut: "123" });
    await again.tick();
    const dca = x.runs().find((r) => r.kind === "dca")!;
    expect(dca).toMatchObject({ status: "done", tx: "0x" + "5".repeat(64), amountOut: "123" });
    expect(x.sent.filter((s) => s.tokenOut === "NVDA").length).toBe(1);
  });
  it("settles a lost answer as waiting for approval when the chain queued it", async () => {
    const x = world();
    x.w.result = () => new Error("timeout");
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    x.outcomes.set(reasonHash(x.sent[0]!.reason).toLowerCase(), { status: "queued", tx: "0x" + "6".repeat(64), queueId: 3 });
    await x.sched.tick();
    expect(x.runs()[0]).toMatchObject({ status: "queued", queueId: 3 });
  });
  it("closes a run the chain never saw once its deadline is long past, and does not send it again", async () => {
    const x = world();
    x.w.result = () => new Error("timeout");
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    x.w.result = null;
    x.w.state.now += GIVE_UP_SECONDS - 60;
    await x.sched.tick();
    expect(x.runs()[0]!.status).toBe("pending");
    x.w.state.now += 120;
    await x.sched.tick();
    await x.sched.tick();
    expect(x.runs()[0]).toMatchObject({ status: "refused", rule: "NotConfirmed" });
    expect(x.sent.length).toBe(1);
  });
  it("the slot is taken before the trade is sent", async () => {
    const x = world();
    let during: string | null = null;
    x.w.result = () => {
      during = x.runs()[0]?.status ?? null;
      return new Error("lost");
    };
    x.store.setStrategy(ACC, "dca", DCA, MON);
    await x.sched.tick();
    expect(during).toBe("pending");
    expect(x.store.begin({ account: ACC, kind: "dca", slot: String(MON + 14 * 3600), token: "NVDA", at: 1, status: "pending", reason: "x", reasonHash: "0x00" })).toBe(null);
  });
});

describe("the scheduler: buy the dip", () => {
  const DIP = { token: "NVDA", dropPct: 8, lookbackDays: 7, amountUsdg: "100", cooldownHours: 24 };
  const N = tokenOf("NVDA").address;
  it("waits above the drop, buys at it, then rests for the cooldown", async () => {
    const x = world();
    x.high.set(N, 21_000_000_000n);
    x.store.setStrategy(ACC, "dip", DIP, MON);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.store.strategy(ACC, "dip")!.watch).toBe("NVDA is 4.8% under its 7 day high. Buys 100 USDG at 8% under.");
    x.px.set("NVDA", 190);
    await x.sched.tick();
    expect(x.sent.length).toBe(1);
    expect(x.sent[0]!.reason).toBe("Autopilot buy the dip, NVDA is 9.5% under its 7 day high, buying 100 USDG. Run of 5 Jan 14h00 UTC.");
    x.w.state.now += 3 * 3600;
    await x.sched.tick();
    expect(x.sent.length).toBe(1);
    expect(x.store.strategy(ACC, "dip")!.watch).toMatch(/Resting until 6 Jan 14h00 UTC/);
    x.w.state.now += 22 * 3600;
    await x.sched.tick();
    expect(x.sent.length).toBe(2);
  });
  it("does nothing without price history", async () => {
    const x = world();
    x.px.set("NVDA", 1);
    x.store.setStrategy(ACC, "dip", DIP, MON);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.store.strategy(ACC, "dip")!.watch).toMatch(/No price history/);
  });
  it("a refusal that repeats is kept as one row", async () => {
    const x = world();
    x.high.set(N, 30_000_000_000n);
    x.bal.set("USDG", 5n * USD);
    x.store.setStrategy(ACC, "dip", DIP, MON);
    for (let i = 0; i < 4; i++) {
      await x.sched.tick();
      x.w.state.now += 60;
    }
    expect(x.runs()).toHaveLength(1);
    expect(x.runs()[0]).toMatchObject({ status: "refused", rule: "InsufficientBalance", seen: 4 });
  });
  it("while its trade waits for the owner it does not ask again", async () => {
    const x = world();
    x.high.set(N, 30_000_000_000n);
    x.w.result = () => ({ status: "queued", tx: ("0x" + "9".repeat(64)) as `0x${string}`, queueId: 4n, text: "waiting", reasonSaved: true });
    x.waiting.add(4);
    x.store.setStrategy(ACC, "dip", { ...DIP, cooldownHours: 1 }, MON);
    await x.sched.tick();
    x.w.state.now += 5 * 3600;
    await x.sched.tick();
    expect(x.sent.length).toBe(1);
    x.waiting.delete(4);
    await x.sched.tick();
    expect(x.sent.length).toBe(2);
  });
});

describe("the scheduler: exit rules", () => {
  const N = tokenOf("NVDA").address;
  const U = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
  const held = (x: ReturnType<typeof world>) => {
    x.bal.set("NVDA", 1n * E18);
    x.costs.push({ tokenIn: U, tokenOut: N, amountIn: 200n * USD, amountOut: 1n * E18, usd: 200n * USD });
  };
  it("stop loss sells the whole position to USDG", async () => {
    const x = world();
    held(x);
    x.store.setStrategy(ACC, "exit", { rules: [{ token: "NVDA", takeProfitPct: 25, stopLossPct: 10 }] }, MON);
    x.px.set("NVDA", 185);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.store.strategy(ACC, "exit")!.watch).toBe("NVDA is -7.5% against its average cost. Sells at +25% or -10%.");
    x.px.set("NVDA", 179);
    await x.sched.tick();
    expect(x.sent).toHaveLength(1);
    expect(x.sent[0]).toMatchObject({ tokenIn: "NVDA", tokenOut: "USDG", amountIn: 1n * E18 });
    expect(x.sent[0]!.reason).toBe("Autopilot stop loss, NVDA is 10.5% under its average cost, selling the position to USDG. Run of 5 Jan 14h00 UTC.");
  });
  it("take profit sells at the gain", async () => {
    const x = world();
    held(x);
    x.store.setStrategy(ACC, "exit", { rules: [{ token: "NVDA", takeProfitPct: 25, stopLossPct: null }] }, MON);
    x.px.set("NVDA", 251);
    await x.sched.tick();
    expect(x.sent[0]!.reason).toMatch(/^Autopilot take profit, NVDA is 25\.5% over its average cost/);
  });
  it("leaves alone what is not held, and what was deposited rather than bought", async () => {
    const x = world();
    x.store.setStrategy(ACC, "exit", { rules: [{ token: "NVDA", takeProfitPct: 1, stopLossPct: 1 }, { token: "ETH", takeProfitPct: 1, stopLossPct: 1 }] }, MON);
    x.bal.set("ETH", 1n * E18);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.store.strategy(ACC, "exit")!.watch).toBe("No NVDA held. ETH has no average cost yet: it was not bought through the account.");
  });
});

describe("the scheduler: rebalance", () => {
  it("trades back to the mix when a token drifts past the threshold, and not twice in a row", async () => {
    const x = world();
    x.price.set(tokenOf("NVDA").address, 20_000_000_000n);
    x.price.set("0x5fc5360d0400a0fd4f2af552add042d716f1d168", 100_000_000n);
    x.store.setStrategy(ACC, "rebalance", { targets: [{ token: "NVDA", pct: 40 }], driftPct: 5 }, MON);
    await x.sched.tick();
    expect(x.sent).toHaveLength(1);
    expect(x.sent[0]).toMatchObject({ tokenIn: "USDG", tokenOut: "NVDA", amountIn: 400n * USD });
    expect(x.sent[0]!.reason).toBe("Autopilot rebalance, NVDA is 0% of the mix against a 40% target, buying 400 USDG of it. Run of 5 Jan 14h00 UTC.");
    await x.sched.tick();
    expect(x.sent).toHaveLength(1);
    x.bal.set("NVDA", 2n * E18);
    x.bal.set("USDG", 600n * USD);
    x.w.state.now += 2 * 3600;
    await x.sched.tick();
    expect(x.sent).toHaveLength(1);
    expect(x.store.strategy(ACC, "rebalance")!.watch).toBe("NVDA 40% of 40%. Trades when one is more than 5 points off.");
  });
  it("does not weigh a mix it cannot price", async () => {
    const x = world();
    x.store.setStrategy(ACC, "rebalance", { targets: [{ token: "NVDA", pct: 40 }], driftPct: 5 }, MON);
    await x.sched.tick();
    expect(x.sent.length).toBe(0);
    expect(x.store.strategy(ACC, "rebalance")!.watch).toMatch(/No price for NVDA/);
  });
});

describe("text helpers", () => {
  it("writes times and amounts without rounding up", () => {
    expect(stamp(MON + 14 * 3600 + 5 * 60)).toBe("5 Jan 14h05 UTC");
    expect(fmt(49_999_999n, 6)).toBe("49.99");
    expect(fmt(50_000_000n, 6)).toBe("50");
    expect(fmt(1_500_000n, 6, 2)).toBe("1.5");
  });
});

// ---------------------------------------------------------------- the module as the engine holds it

describe("Autopilot on the engine", () => {
  const owner = privateKeyToAccount(generatePrivateKey());
  const client = (who = owner.address) => ({ readContract: async () => who, getBlock: async () => ({ timestamp: BigInt(MON) }), getBalance: async () => 0n, multicall: async () => [] }) as never;
  const make = (env: Record<string, string>, urls = ["http://127.0.0.1:1"]) => {
    const db = openDb(":memory:");
    return { db, ap: new Autopilot(db, client(), { price: () => null } as never, loadConfig({ ...env } as never), urls) };
  };
  const signed = async (action: AutopilotAction, payload: unknown = {}, who = owner) => {
    const w = { account: ACC, action, payload, nonce: Math.random().toString(36).slice(2).padEnd(10, "0"), expires: Math.floor(Date.now() / 1000) + 300 };
    return { ...w, signature: await who.signMessage({ message: autopilotMessage(w) }) };
  };

  it("is off, and takes no change, without HELM_AUTOPILOT_SECRET", async () => {
    const { ap } = make({});
    expect(ap.available).toBe(false);
    expect(ap.trading).toBe(false);
    expect(ap.mode.mode).toBe("off");
    await expect(ap.write(ACC, await signed("enable"))).rejects.toMatchObject({ status: 503 });
    expect(make({ HELM_AUTOPILOT_SECRET: "too-short" }).ap.available).toBe(false);
  });
  it("trades on a fork, or where the host says so, and only holds otherwise", () => {
    const cfg = (send: boolean) => ({ autopilotSecret: SECRET, autopilotSend: send });
    expect(autopilotMode(cfg(false), ["http://127.0.0.1:8646"]).mode).toBe("fork");
    expect(autopilotMode(cfg(false), ["https://rpc.mainnet.chain.robinhood.com"]).mode).toBe("hold");
    expect(autopilotMode(cfg(true), ["https://rpc.mainnet.chain.robinhood.com"]).mode).toBe("live");
    expect(autopilotMode({ autopilotSecret: "", autopilotSend: true }, ["http://127.0.0.1:8646"]).mode).toBe("off");
    const held = make({ HELM_AUTOPILOT_SECRET: SECRET }, ["https://rpc.mainnet.chain.robinhood.com"]).ap;
    expect(held.available).toBe(true);
    expect(held.trading).toBe(false);
  });
  it("enable makes one key, sealed, and shows only its address", async () => {
    const { ap, db } = make({ HELM_AUTOPILOT_SECRET: SECRET });
    const v = await ap.write(ACC, await signed("enable"));
    expect(v.enabled).toBe(true);
    expect(v.key).toMatch(/^0x[0-9a-f]{40}$/);
    expect(v.keyState).toBe("not-added");
    expect(JSON.stringify(v)).not.toMatch(/sealed|v1\./);
    const row = db.prepare("SELECT * FROM autopilot").get() as { address: string; sealed: string };
    expect(privateKeyToAccount(new Vault(SECRET).open(ACC, row.sealed)).address.toLowerCase()).toBe(v.key);
    // off and on again: the same key
    await ap.write(ACC, await signed("disable"));
    expect((await ap.view(ACC)).enabled).toBe(false);
    expect((await ap.write(ACC, await signed("enable"))).key).toBe(v.key);
  });
  it("sets, pauses, resumes and deletes a strategy, each with the owner's signature", async () => {
    const { ap } = make({ HELM_AUTOPILOT_SECRET: SECRET });
    await expect(ap.write(ACC, await signed("set", { kind: "dca", params: DCA }))).rejects.toMatchObject({ status: 409 });
    await ap.write(ACC, await signed("enable"));
    let v = await ap.write(ACC, await signed("set", { kind: "dca", params: { ...DCA, amountUsdg: "50.0" } }));
    expect(v.strategies).toHaveLength(1);
    expect(v.strategies[0]).toMatchObject({ kind: "dca", enabled: true, params: DCA });
    v = await ap.write(ACC, await signed("pause", { kind: "dca" }));
    expect(v.strategies[0]!.enabled).toBe(false);
    v = await ap.write(ACC, await signed("resume", { kind: "dca" }));
    expect(v.strategies[0]!.enabled).toBe(true);
    v = await ap.write(ACC, await signed("delete", { kind: "dca" }));
    expect(v.strategies).toHaveLength(0);
    await expect(ap.write(ACC, await signed("delete", { kind: "dca" }))).rejects.toMatchObject({ status: 404 });
  });
  it("refuses bad settings, an unknown kind, another signer and a replay", async () => {
    const { ap } = make({ HELM_AUTOPILOT_SECRET: SECRET });
    await ap.write(ACC, await signed("enable"));
    await expect(ap.write(ACC, await signed("set", { kind: "dca", params: { ...DCA, hour: 99 } }))).rejects.toMatchObject({ status: 400 });
    await expect(ap.write(ACC, await signed("set", { kind: "grid", params: {} }))).rejects.toMatchObject({ status: 400 });
    const stranger = privateKeyToAccount(generatePrivateKey());
    await expect(ap.write(ACC, await signed("set", { kind: "dca", params: DCA }, stranger))).rejects.toMatchObject({ status: 403 });
    const once = await signed("set", { kind: "dca", params: DCA });
    await ap.write(ACC, once);
    await expect(ap.write(ACC, once)).rejects.toBeInstanceOf(AutopilotError);
    await expect(ap.write(ACC, once)).rejects.toMatchObject({ status: 409 });
  });
  it("with a factory set, only accounts the factory made are taken", async () => {
    const db = openDb(":memory:");
    const ap = new Autopilot(db, client(), { price: () => null } as never, loadConfig({ HELM_AUTOPILOT_SECRET: SECRET, HELM_FACTORY: "0x9dE427f92a0e6e089b3e236FF399d2Ab6Fc1A899" } as never), ["http://127.0.0.1:1"]);
    await expect(ap.write(ACC, await signed("enable"))).rejects.toMatchObject({ status: 404 });
    db.prepare("INSERT INTO accounts (address, owner, preset, created_block, created_at, tx) VALUES (?, ?, 1, 1, 1, '0x')").run(ACC, owner.address.toLowerCase());
    expect((await ap.write(ACC, await signed("enable"))).enabled).toBe(true);
  });
});
