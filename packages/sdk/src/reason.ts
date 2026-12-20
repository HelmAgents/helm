// An agent's reason for a trade. The account stores keccak256 of the text with the trade on chain; the text itself is
// sent to the engine, signed by the same agent key, and the engine keeps it only when the hash matches the trade's.
import { keccak256, toBytes } from "viem";

export const MAX_REASON = 500;

export function reasonHash(reason: string): `0x${string}` {
  return keccak256(toBytes(cleanReason(reason)));
}

export function cleanReason(reason: string): string {
  return reason.replace(/\s+/g, " ").trim().slice(0, MAX_REASON);
}

/** The message an agent signs to hand its reason to the engine: it names the account and the transaction. */
export function reasonMessage(account: string, tx: string, reason: string): string {
  return `Helm trade reason\naccount ${account.toLowerCase()}\ntx ${tx.toLowerCase()}\n${cleanReason(reason)}`;
}
