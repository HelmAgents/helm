import { describe, it, expect } from "vitest";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { ChainReader } from "../src/reader.js";
import { BlockTimes } from "../src/chain/time.js";
import { labelToBytes32, reasonHash } from "@helmprotocol/sdk";
import { accountLog } from "./helpers.js";

const ACC = "0x1111111111111111111111111111111111111111";
const AG = "0x2222222222222222222222222222222222222222";
const NVDA = "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec";
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";

function setup() {
  const db = openDb(":memory:");
  const cfg = loadConfig({ HELM_FACTORY: "0x3333333333333333333333333333333333333333" } as never);
  const times = new BlockTimes(db, { getBlock: async () => ({ number: 0n, timestamp: 0n }) } as never);
  const r = new ChainReader(db, {} as never, cfg, times);
  db.prepare("INSERT INTO accounts (address, owner, preset, created_block, created_at, tx) VALUES (?, ?, 1, 1, 1, '0x')").run(ACC, "0x4444444444444444444444444444444444444444");
  return { db, r };
}

const cfg = { perTradeUsd: 100n, perDayUsd: 200n, perWeekUsd: 300n, expiresAt: 0n, allTokens: true, label: labelToBytes32("Claude") };

describe("chain reader", () => {
  it("applies agents, trades, the queue and freezes", () => {
    const { db, r } = setup();
    expect(r.apply(accountLog(ACC, "AgentAdded", { agent: AG, config: cfg, gasSent: 0n }, 10n), 1000)).toBe(true);
    const agent = db.prepare("SELECT * FROM agents").get() as any;
    expect(agent.label).toBe("Claude");
    expect(agent.active).toBe(1);
    r.apply(accountLog(ACC, "Traded", { agent: AG, tokenIn: USDG, tokenOut: NVDA, amountIn: 100_000_000n, amountOut: 7n * 10n ** 17n, usdValue: 100_000_000n, venue: 1, pool: "0x5555555555555555555555555555555555555555", reason: reasonHash("Pullback to the 20 day average.") }, 11n, "0x" + "01".repeat(32)), 1010);
    const t = db.prepare("SELECT * FROM trades").get() as any;
    expect(t.amount_out).toBe("700000000000000000");
    expect(t.agent).toBe(AG);
    r.apply(accountLog(ACC, "Queued", { id: 1n, agent: AG, tokenIn: USDG, tokenOut: NVDA, amountIn: 1_900_000_000n, minOut: 1n, usdValue: 1_900_000_000n, expiresAt: 5000n, reason: reasonHash("big") }, 12n, "0x" + "02".repeat(32)), 1020);
    expect((db.prepare("SELECT status FROM queue").get() as any).status).toBe("waiting");
    r.apply(accountLog(ACC, "QueueApproved", { id: 1n, amountOut: 13n }, 13n, "0x" + "03".repeat(32)), 1030);
    expect((db.prepare("SELECT status, done_tx FROM queue").get() as any).status).toBe("approved");
    r.apply(accountLog(ACC, "Frozen", { by: ACC, reason: 4 }, 14n), 1040);
    expect((db.prepare("SELECT frozen, frozen_reason FROM accounts").get() as any)).toEqual({ frozen: 1, frozen_reason: 4 });
    expect(r.apply(accountLog(ACC, "Unfrozen", {}, 15n), 1050)).toBe(true);
    expect((db.prepare("SELECT frozen FROM accounts").get() as any).frozen).toBe(0);
    r.apply(accountLog(ACC, "AgentRemoved", { agent: AG }, 16n), 1060);
    expect((db.prepare("SELECT active FROM agents").get() as any).active).toBe(0);
  });

  it("never applies the same log twice", () => {
    const { db, r } = setup();
    const l = accountLog(ACC, "AgentAdded", { agent: AG, config: cfg, gasSent: 0n }, 10n);
    expect(r.apply(l, 1)).toBe(true);
    expect(r.apply(l, 1)).toBe(false);
    expect((db.prepare("SELECT COUNT(*) AS n FROM events").get() as any).n).toBe(1);
  });

  it("emits every applied event to listeners", () => {
    const { r } = setup();
    const seen: string[] = [];
    r.listeners.push((e) => seen.push(e.name));
    r.apply(accountLog(ACC, "Frozen", { by: ACC, reason: 1 }, 20n), 1);
    expect(seen).toEqual(["Frozen"]);
  });
});
