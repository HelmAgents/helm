import { describe, it, expect } from "vitest";
import { openDb } from "../src/db.js";
import { PriceReader } from "../src/prices.js";
import { Performance, makerOf } from "../src/performance.js";
import { computeAlerts, accountAlerts } from "../src/alerts.js";

const ACC = "0x1111111111111111111111111111111111111111";
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const NVDA = "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec";

describe("performance", () => {
  it("scores each trade against not trading and against ETH", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO prices VALUES (?, 'WETH', ?, 18, 1, 'chainlink')").run(WETH, String(3300n * 10n ** 8n));
    db.prepare("INSERT INTO prices VALUES (?, 'NVDA', ?, 18, 1, 'chainlink')").run(NVDA, String(198n * 10n ** 8n));
    db.prepare("INSERT INTO prices VALUES (?, 'USDG', ?, 6, 1, 'chainlink')").run(USDG, String(10n ** 8n));
    db.prepare("INSERT INTO agents (account, key, label, config, active, added_block, added_at) VALUES (?, '0xa', 'Claude', '{}', 1, 1, 1), (?, '0xb', 'My grid bot', '{}', 1, 1, 1)").run(ACC, ACC);
    // Claude: 180 USDG into 1 NVDA when ETH was 3,000; NVDA is now 198 (+10%), ETH now 3,300 (+10%)
    db.prepare("INSERT INTO trades (account, block, log_index, time, tx, agent, token_in, token_out, amount_in, amount_out, usd, venue, pool, reason_hash, eth_price) VALUES (?, 1, 0, 100, '0x1', '0xa', ?, ?, '180000000', ?, '180000000', 1, '0x', '0x', ?)").run(ACC, USDG, NVDA, String(10n ** 18n), String(3000n * 10n ** 8n));
    // the bot sold 0.1 ETH for 300 USDG at 3,000: flat in dollars, 10% behind holding ETH
    db.prepare("INSERT INTO trades (account, block, log_index, time, tx, agent, token_in, token_out, amount_in, amount_out, usd, venue, pool, reason_hash, eth_price) VALUES (?, 2, 0, 200, '0x2', '0xb', ?, ?, ?, '300000000', '300000000', 1, '0x', '0x', ?)").run(ACC, "0x0000000000000000000000000000000000000000", USDG, String(10n ** 17n), String(3000n * 10n ** 8n));
    const p = new Performance(db, new PriceReader(db, {} as never));
    const s = p.agents(ACC);
    const claude = s.find((x) => x.agent === "0xa")!;
    const bot = s.find((x) => x.agent === "0xb")!;
    expect(claude.resultUsd).toBe("18000000");
    expect(claude.resultBps).toBe(1000);
    expect(claude.vsEthBps).toBe(0);
    expect(bot.resultBps).toBe(0);
    expect(bot.vsEthBps).toBe(-1000);
    expect(bot.maker).toBe("Own bot");
    expect(p.makers()[0]!.maker).toBe("Claude");
  });

  it("names makers from labels", () => {
    expect(makerOf("Claude Opus")).toBe("Claude");
    expect(makerOf("gpt trader")).toBe("ChatGPT");
    expect(makerOf("Cursor agent")).toBe("Cursor");
    expect(makerOf(null)).toBe("Own bot");
  });
});

describe("alerts", () => {
  it("names what is wrong in a sentence", () => {
    const a = computeAlerts({ now: 1, headAgeSeconds: 500, keeperMode: "live", keeperBalanceWei: 1n, failing: [{ job: "burn", count: 3, detail: "x" }], stageErrors: [], pricesAgeSeconds: 700 });
    expect(a.map((x) => x.key).sort()).toEqual(["fail:burn", "gas", "head", "prices"]);
    expect(computeAlerts({ now: 1, headAgeSeconds: 2, keeperMode: "read-only", keeperBalanceWei: null, failing: [], stageErrors: [], pricesAgeSeconds: 10 })).toEqual([]);
  });

  it("tells the owner about a freeze and a trade waiting", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO accounts (address, owner, preset, created_block, created_at, tx, frozen, frozen_reason) VALUES (?, '0x', 1, 1, 1, '0x', 1, 3)").run(ACC);
    db.prepare("INSERT INTO queue (account, id, agent, token_in, token_out, amount_in, min_out, usd, reason_hash, created_at, expires_at, status, tx) VALUES (?, 1, '0x', '0x', '0x', '1', '1', '1', '0x', 1, 1300, 'waiting', '0x')").run(ACC);
    const a = accountAlerts(db, ACC, 1000);
    expect(a[0]!.message).toContain("lost more than its loss limit");
    expect(a[1]!.message).toContain("expires in 5 minutes");
  });
});
