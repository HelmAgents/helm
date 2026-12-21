// Phase 38: the trade log with each agent's reason. The account keeps keccak256 of the reason with the trade on chain.
// The agent sends the text here, signed by its own key; it is kept only when the signer is the agent that made that
// trade and the text hashes to the hash on chain. Rows then carry the reason next to the explorer link.
import { decodeEventLog, recoverMessageAddress, type PublicClient } from "viem";
import { HelmAccountAbi, MAX_REASON, cleanReason, reasonHash, reasonMessage } from "@helmprotocol/sdk";
import type { DB } from "./db.js";
import type { PriceReader } from "./prices.js";

export class ReasonError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const HEX = /^0x[0-9a-fA-F]+$/;

export async function acceptReason(db: DB, client: Pick<PublicClient, "getTransactionReceipt">, body: unknown, now = Math.floor(Date.now() / 1000)) {
  const b = body as { account?: string; tx?: string; reason?: string; signature?: string };
  if (!b || typeof b.account !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(b.account)) throw new ReasonError(400, "account must be an address");
  if (typeof b.tx !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(b.tx)) throw new ReasonError(400, "tx must be a transaction hash");
  if (typeof b.reason !== "string" || !cleanReason(b.reason)) throw new ReasonError(400, "reason is empty");
  if (b.reason.length > MAX_REASON * 4) throw new ReasonError(400, "reason is too long");
  if (typeof b.signature !== "string" || !HEX.test(b.signature)) throw new ReasonError(400, "signature missing");
  const account = b.account.toLowerCase();
  const tx = b.tx.toLowerCase();
  const reason = cleanReason(b.reason);
  const signer = (await recoverMessageAddress({ message: reasonMessage(account, tx, reason), signature: b.signature as `0x${string}` })).toLowerCase();
  // the trade itself, from the chain: who made it and which hash it carries
  const receipt = await client.getTransactionReceipt({ hash: tx as `0x${string}` }).catch(() => null);
  if (!receipt) throw new ReasonError(404, "transaction not found yet");
  let agent: string | null = null;
  let hash: string | null = null;
  for (const l of receipt.logs) {
    if (l.address.toLowerCase() !== account) continue;
    try {
      const ev = decodeEventLog({ abi: HelmAccountAbi, data: l.data, topics: l.topics }) as { eventName: string; args: Record<string, unknown> };
      if (ev.eventName === "Traded" || ev.eventName === "Queued") {
        agent = String(ev.args.agent).toLowerCase();
        hash = String(ev.args.reason).toLowerCase();
      }
    } catch {
      /* not an account event */
    }
  }
  if (!agent || !hash) throw new ReasonError(404, "no trade of this account in that transaction");
  if (signer !== agent) throw new ReasonError(403, "signed by a key that did not make this trade");
  const verified = reasonHash(reason).toLowerCase() === hash;
  if (!verified) throw new ReasonError(409, "the reason does not match the hash the trade carries on chain");
  db.prepare("INSERT OR REPLACE INTO reasons (tx, account, agent, reason, hash, signature, verified, received_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)").run(tx, account, agent, reason, hash, b.signature, now);
  return { ok: true, tx, agent, hash };
}

export interface TradeRow {
  account: string;
  agent: string;
  agentLabel: string | null;
  tokenIn: string;
  tokenOut: string;
  symbolIn: string;
  symbolOut: string;
  amountIn: string;
  amountOut: string;
  decimalsIn: number;
  decimalsOut: number;
  usd: string;
  venue: number;
  pool: string;
  reason: string | null;
  reasonHash: string;
  tx: string;
  block: number;
  time: number;
  kind: "trade" | "queued" | "approved";
}

/** Trades with their reasons and agent labels, newest first. */
export function tradeRows(db: DB, prices: PriceReader, where: { account?: string; agent?: string; limit: number; before?: number }): TradeRow[] {
  const cond: string[] = [];
  const args: (string | number)[] = [];
  if (where.account) {
    cond.push("t.account = ?");
    args.push(where.account);
  }
  if (where.agent) {
    cond.push("t.agent = ?");
    args.push(where.agent);
  }
  if (where.before) {
    cond.push("t.block < ?");
    args.push(where.before);
  }
  const rows = db
    .prepare(
      `SELECT t.*, COALESCE(r.reason, r2.reason) AS reason_text, a.label AS label FROM trades t
       LEFT JOIN reasons r ON r.tx = t.tx AND r.verified = 1
       LEFT JOIN queue q ON q.account = t.account AND q.id = t.approved_id
       LEFT JOIN reasons r2 ON r2.tx = q.tx AND r2.verified = 1
       LEFT JOIN agents a ON a.account = t.account AND a.key = t.agent
       ${cond.length ? "WHERE " + cond.join(" AND ") : ""} ORDER BY t.block DESC, t.log_index DESC LIMIT ?`,
    )
    .all(...args, where.limit) as Record<string, any>[];
  return rows.map((r) => ({
    account: r.account,
    agent: r.agent,
    agentLabel: r.label ?? null,
    tokenIn: r.token_in,
    tokenOut: r.token_out,
    symbolIn: prices.symbol(r.token_in),
    symbolOut: prices.symbol(r.token_out),
    amountIn: r.amount_in,
    amountOut: r.amount_out,
    decimalsIn: prices.decimals(r.token_in) ?? 18,
    decimalsOut: prices.decimals(r.token_out) ?? 18,
    usd: r.usd,
    venue: r.venue,
    pool: r.pool,
    reason: r.reason_text ?? null,
    reasonHash: r.reason_hash,
    tx: r.tx,
    block: r.block,
    time: r.time,
    kind: r.approved_id ? "approved" : "trade",
  }));
}

export function queueRows(db: DB, prices: PriceReader, account: string, now = Math.floor(Date.now() / 1000)) {
  const rows = db
    .prepare(
      `SELECT q.*, r.reason AS reason_text, a.label AS label FROM queue q
       LEFT JOIN reasons r ON r.tx = q.tx AND r.verified = 1
       LEFT JOIN agents a ON a.account = q.account AND a.key = q.agent
       WHERE q.account = ? ORDER BY q.id DESC LIMIT 100`,
    )
    .all(account) as Record<string, any>[];
  return rows.map((q) => ({
    id: q.id,
    agent: q.agent,
    agentLabel: q.label ?? null,
    tokenIn: q.token_in,
    tokenOut: q.token_out,
    symbolIn: prices.symbol(q.token_in),
    symbolOut: prices.symbol(q.token_out),
    decimalsIn: prices.decimals(q.token_in) ?? 18,
    decimalsOut: prices.decimals(q.token_out) ?? 18,
    amountIn: q.amount_in,
    minOut: q.min_out,
    usd: q.usd,
    reason: q.reason_text ?? null,
    createdAt: q.created_at,
    expiresAt: q.expires_at,
    status: q.status === "waiting" && now >= q.expires_at ? "expired" : q.status,
    tx: q.tx,
    doneTx: q.done_tx,
  }));
}
