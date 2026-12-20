import { describe, it, expect } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { openDb } from "../src/db.js";
import { PriceReader } from "../src/prices.js";
import { Push, subscribeMessage, type Subscription } from "../src/push.js";

const ACC = "0x1111111111111111111111111111111111111111";

describe("web push", () => {
  it("only the owner turns it on, and a queued trade reaches each device once", async () => {
    const db = openDb(":memory:");
    const owner = privateKeyToAccount(generatePrivateKey());
    db.prepare("INSERT INTO accounts (address, owner, preset, created_block, created_at, tx) VALUES (?, ?, 1, 1, 1, '0x')").run(ACC, owner.address.toLowerCase());
    const sent: { sub: Subscription; payload: string }[] = [];
    const push = new Push(db, new PriceReader(db, {} as never), "https://example.invalid", "https://example.invalid", {}, async (sub, payload) => {
      sent.push({ sub, payload });
      return { statusCode: 201 };
    });
    const sub = { endpoint: "https://push.example.invalid/abc123", keys: { p256dh: "p", auth: "a" } };
    const stranger = privateKeyToAccount(generatePrivateKey());
    await expect(push.subscribe({ account: ACC, subscription: sub, signature: await stranger.signMessage({ message: subscribeMessage(ACC, sub.endpoint) }) })).rejects.toThrow(/owner/);
    await push.subscribe({ account: ACC, subscription: sub, signature: await owner.signMessage({ message: subscribeMessage(ACC, sub.endpoint) }) });
    expect(push.count(ACC)).toBe(1);
    const now = 1000;
    db.prepare("INSERT INTO agents (account, key, label, config, active, added_block, added_at) VALUES (?, ?, 'ChatGPT', '{}', 1, 1, 1)").run(ACC, "0x2222222222222222222222222222222222222222");
    db.prepare("INSERT INTO queue (account, id, agent, token_in, token_out, amount_in, min_out, usd, reason_hash, created_at, expires_at, status, tx) VALUES (?, 1, ?, ?, ?, ?, '1', ?, '0x', ?, ?, 'waiting', '0x')").run(ACC, "0x2222222222222222222222222222222222222222", "0x5fc5360d0400a0fd4f2af552add042d716f1d168", "0x322f0929c4625ed5bad873c95208d54e1c003b2d", "1900000000", "1900000000", now, now + 3600);
    const r = await push.notify(ACC, 1, now);
    expect(r).toEqual({ sent: 1, failed: 0 });
    const p = JSON.parse(sent[0]!.payload);
    expect(p.title).toBe("Approval needed");
    expect(p.body).toBe("ChatGPT wants to buy TSLA with 1,900 USDG (about $1,900), above your limit.");
    expect(p.url).toContain("/app/approvals?account=");
    expect((await push.notify(ACC, 1, now)).sent).toBe(0);
  });

  it("drops a device the push service says is gone", async () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO push_subs (endpoint, account, owner, p256dh, auth, created_at) VALUES ('https://x.invalid/1', ?, '0x', 'p', 'a', 1)").run(ACC);
    db.prepare("INSERT INTO queue (account, id, agent, token_in, token_out, amount_in, min_out, usd, reason_hash, created_at, expires_at, status, tx) VALUES (?, 2, '0x', '0x0000000000000000000000000000000000000000', '0x5fc5360d0400a0fd4f2af552add042d716f1d168', '1', '1', '1', '0x', 1, 99999, 'waiting', '0x')").run(ACC);
    const push = new Push(db, new PriceReader(db, {} as never), "https://s.invalid", "s.invalid", {}, async () => {
      throw Object.assign(new Error("gone"), { statusCode: 410 });
    });
    expect((await push.notify(ACC, 2, 10)).failed).toBe(1);
    expect(push.count(ACC)).toBe(0);
  });
});
