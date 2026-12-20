import { describe, it, expect } from "vitest";
import { openDb } from "../src/db.js";
import { publicStats } from "../src/stats.js";

describe("the homepage counters", () => {
  it("are zero before anything happened", () => {
    expect(publicStats(openDb(":memory:"))).toEqual({ accounts: 0, agents: 0, trades: 0, volumeUsd: "0" });
  });
  it("count accounts, agent keys and trades, and add up the volume exactly", () => {
    const db = openDb(":memory:");
    for (const a of ["0xa1", "0xa2"]) db.prepare("INSERT INTO accounts (address, owner, preset, created_block, created_at, tx) VALUES (?, '0xo', 1, 1, 1, '0xt')").run(a);
    for (const k of ["0xk1", "0xk2", "0xk3"]) db.prepare("INSERT INTO agents (account, key, label, config, active, added_block, added_at) VALUES ('0xa1', ?, 'Claude', '{}', 1, 1, 1)").run(k);
    const usd = ["123456789012345678901", "1"];
    usd.forEach((u, i) =>
      db.prepare("INSERT INTO trades (account, block, log_index, time, tx, agent, token_in, token_out, amount_in, amount_out, usd, venue, pool, reason_hash) VALUES ('0xa1', 5, ?, 1, '0xt', '0xk1', '0x1', '0x2', '1', '1', ?, 0, '0xp', '0xr')").run(i, u),
    );
    expect(publicStats(db)).toEqual({ accounts: 2, agents: 3, trades: 2, volumeUsd: "123456789012345678902" });
  });
});
