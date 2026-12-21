import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PRESETS } from "@helmprotocol/sdk";
import { createServer } from "../src/server.js";

const NVDA = { address: "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec" as const, symbol: "NVDA", decimals: 18 };
const USDG = { address: "0x5fc5360d0400a0fd4f2af552add042d716f1d168" as const, symbol: "USDG", decimals: 6 };
const calls: string[] = [];

const fake = {
  account: "0x00000000000000000000000000000000000000a1" as const,
  async quote() {
    calls.push("quote");
    return { tokenIn: USDG, tokenOut: NVDA, amountIn: 180_000_000n, routes: [{ label: "Uniswap v3 0.05%", venue: 1, out: 1_280_000_000_000_000_000n }], best: { route: { venue: 1, pool: "0x00000000000000000000000000000000000000b1" as const, data: "0x" as const }, label: "Uniswap v3 0.05%", out: 1_280_000_000_000_000_000n }, fairOut: 1_285_000_000_000_000_000n, minOut: 1_273_600_000_000_000_000n, usd: 180_000_000n, check: { code: 0 as const, name: "OK", text: "Every rule passes. The trade runs." } };
  },
  async trade(a: { reason: string; amount: string }) {
    calls.push("trade:" + a.reason);
    if (a.amount === "5000") return { status: "queued" as const, tx: "0x01" as const, queueId: 3n, text: "waiting", reasonSaved: true };
    if (a.amount === "0.000001") return { status: "refused" as const, code: "OutsideHours", text: "Outside the account's active hours." };
    return { status: "done" as const, tx: "0x02" as const, amountIn: 180_000_000n, amountOut: 1_280_000_000_000_000_000n, route: "Uniswap v3 0.05%", reasonSaved: true };
  },
  async rules() {
    return PRESETS.normal;
  },
  async budget() {
    return { active: true, expiresAt: 0, perTradeUsd: 250_000_000n, dayLeftUsd: 820_000_000n, weekLeftUsd: 3_000_000_000n, lastTradeAt: 0, minGapSeconds: 60 };
  },
  async status() {
    return { account: "0xa1", owner: "0xb", guardian: "0x0", frozen: false, frozenReason: "", valueUsd: 1_000_000_000n, eth: 10n ** 17n, balances: [{ token: USDG, balance: 820_000_000n }] };
  },
  async history() {
    return { trades: [{ account: "0xa1", agent: "0xc", agentLabel: "Claude", tokenIn: USDG.address, tokenOut: NVDA.address, symbolIn: "USDG", symbolOut: "NVDA", amountIn: "180000000", amountOut: "1280000000000000000", decimalsIn: 6, decimalsOut: 18, usd: "180000000", venue: 1, pool: "0x", reason: "Pullback to the 20 day average.", reasonHash: "0x", tx: "0x02", block: 1, time: 1797422400, kind: "trade" as const }] };
  },
};

const fetchFn = (async (_u: string, init?: { body?: string }) => {
  const b = JSON.parse(init?.body ?? "{}");
  return new Response(JSON.stringify({ code: b.amount === "5000" ? 1 : 0, usd: "180000000", out: "1280000000000000000", route: "Uniswap v3 0.05%", tokenOut: NVDA, lines: [{ rule: "Slippage cap", pass: true, detail: "Within 1.0% of the fair price" }] }), { status: 200 });
}) as typeof fetch;

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer({ client: fake as never, fetch: fetchFn, engineUrl: "http://engine.test" }).connect(b);
  const c = new Client({ name: "test", version: "1" });
  await c.connect(a);
  return c;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (r: any) => JSON.parse((r.content as { text: string }[])[0]!.text);

describe("helm MCP server", () => {
  it("offers the seven tools", async () => {
    const c = await connect();
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["helm_budget", "helm_history", "helm_practice", "helm_quote", "helm_rules", "helm_status", "helm_swap"]);
  });

  it("quotes in plain units", async () => {
    const c = await connect();
    const r = json(await c.callTool({ name: "helm_quote", arguments: { tokenIn: "USDG", tokenOut: "NVDA", amount: "180" } }));
    expect(r.best.out).toBe("1.28 NVDA");
    expect(r.dollarValue).toBe("$180");
    expect(r.account).toContain("runs");
  });

  it("swaps with a reason and reports each outcome", async () => {
    const c = await connect();
    expect(json(await c.callTool({ name: "helm_swap", arguments: { tokenIn: "USDG", tokenOut: "NVDA", amount: "180", reason: "Pullback to the 20 day average." } })).status).toBe("done");
    expect(json(await c.callTool({ name: "helm_swap", arguments: { tokenIn: "USDG", tokenOut: "NVDA", amount: "5000", reason: "Big conviction." } }))).toMatchObject({ status: "queued", queueId: "3" });
    expect(json(await c.callTool({ name: "helm_swap", arguments: { tokenIn: "USDG", tokenOut: "NVDA", amount: "0.000001", reason: "Late night idea." } }))).toMatchObject({ status: "refused", rule: "OutsideHours" });
    expect(calls).toContain("trade:Pullback to the 20 day average.");
  });

  it("refuses a swap without a reason before calling anything", async () => {
    const c = await connect();
    const r = await c.callTool({ name: "helm_swap", arguments: { tokenIn: "USDG", tokenOut: "NVDA", amount: "1" } });
    expect(r.isError).toBe(true);
  });

  it("states the rules, the budget, the status and the history", async () => {
    const c = await connect();
    expect(json(await c.callTool({ name: "helm_rules", arguments: {} }))).toMatchObject({ perTrade: "$250", slippageCap: "1%", activeHoursUtc: "08:00 to 22:00" });
    expect(json(await c.callTool({ name: "helm_budget", arguments: {} }))).toMatchObject({ leftToday: "$820", perTrade: "$250" });
    expect(json(await c.callTool({ name: "helm_status", arguments: {} }))).toMatchObject({ frozen: false, value: "$1,000" });
    expect(json(await c.callTool({ name: "helm_history", arguments: { limit: 5 } }))[0].reason).toContain("Pullback");
  });

  it("practices on play money through the engine", async () => {
    const c = await connect();
    const r = json(await c.callTool({ name: "helm_practice", arguments: { tokenIn: "USDG", tokenOut: "NVDA", amount: "180" } }));
    expect(r.verdict).toContain("runs");
    expect(r.rules[0]).toContain("pass: Slippage cap");
  });
});
