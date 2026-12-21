import { describe, it, expect } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { openDb } from "../src/db.js";
import { acceptReason, ReasonError } from "../src/reasons.js";
import { reasonHash, reasonMessage } from "@helmprotocol/sdk";
import { accountLog } from "./helpers.js";

const ACC = "0x1111111111111111111111111111111111111111";
const TX = "0x" + "07".repeat(32);

function receiptClient(agent: string, reason: string) {
  const l = accountLog(ACC, "Traded", { agent, tokenIn: "0x0000000000000000000000000000000000000000", tokenOut: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", amountIn: 1n, amountOut: 1n, usdValue: 1n, venue: 1, pool: ACC, reason: reasonHash(reason) }, 5n, TX);
  return { getTransactionReceipt: async () => ({ logs: [{ address: l.address, data: l.data, topics: l.topics }] }) } as never;
}

describe("reasons", () => {
  const key = privateKeyToAccount(generatePrivateKey());
  const reason = "Pullback to the 20 day average. Small size.";

  it("keeps a reason signed by the agent that made the trade and matching its hash", async () => {
    const db = openDb(":memory:");
    const signature = await key.signMessage({ message: reasonMessage(ACC, TX, reason) });
    const r = await acceptReason(db, receiptClient(key.address, reason), { account: ACC, tx: TX, reason, signature });
    expect(r.ok).toBe(true);
    expect((db.prepare("SELECT reason FROM reasons").get() as any).reason).toBe(reason);
  });

  it("refuses another key's signature", async () => {
    const db = openDb(":memory:");
    const other = privateKeyToAccount(generatePrivateKey());
    const signature = await other.signMessage({ message: reasonMessage(ACC, TX, reason) });
    await expect(acceptReason(db, receiptClient(key.address, reason), { account: ACC, tx: TX, reason, signature })).rejects.toThrow(ReasonError);
  });

  it("refuses text that does not hash to the trade's reason", async () => {
    const db = openDb(":memory:");
    const lie = "I was told to.";
    const signature = await key.signMessage({ message: reasonMessage(ACC, TX, lie) });
    await expect(acceptReason(db, receiptClient(key.address, reason), { account: ACC, tx: TX, reason: lie, signature })).rejects.toThrow(/does not match/);
  });

  it("refuses bad input", async () => {
    const db = openDb(":memory:");
    await expect(acceptReason(db, receiptClient(key.address, reason), { account: "nope" })).rejects.toThrow(/address/);
  });
});
