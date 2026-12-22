// Who may change an account's Autopilot: its owner, and nobody else. Every write carries an EIP-191 signature over a
// message that names the chain, the account, the action, the hash of the exact settings, a nonce and an expiry a few
// minutes away (the SDK's autopilotMessage). The signer is recovered and compared with the account's owner as the
// chain says it is right now; the same signed message is never taken twice.
import { keccak256, recoverMessageAddress, toBytes } from "viem";
import { AUTOPILOT_ACTIONS, AUTOPILOT_MAX_TTL, autopilotMessage, type AutopilotAction } from "@helmprotocol/sdk";
import type { Store } from "./store.js";

export class AuthError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface SignedWrite {
  action: AutopilotAction;
  payload: unknown;
  nonce: string;
  expires: number;
  signature: `0x${string}`;
}

export function readWrite(body: unknown): SignedWrite {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.action !== "string" || !(AUTOPILOT_ACTIONS as readonly string[]).includes(b.action)) throw new AuthError(400, "unknown action");
  if (typeof b.nonce !== "string" || !/^[A-Za-z0-9]{8,64}$/.test(b.nonce)) throw new AuthError(400, "nonce must be 8 to 64 letters and digits");
  if (typeof b.expires !== "number" || !Number.isInteger(b.expires)) throw new AuthError(400, "expires must be unix seconds");
  if (typeof b.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(b.signature)) throw new AuthError(400, "signature missing");
  return { action: b.action as AutopilotAction, payload: b.payload ?? {}, nonce: b.nonce, expires: b.expires, signature: b.signature as `0x${string}` };
}

/** Throws unless `w` was signed by the account's owner, has not expired, is not dated too far ahead and was not used
 *  before. `ownerOf` reads the owner from the chain. `now` is this machine's clock (the one the signer's page used). */
export async function authorise(store: Store, ownerOf: (account: string) => Promise<string | null>, account: string, w: SignedWrite, now = Math.floor(Date.now() / 1000)): Promise<string> {
  if (w.expires <= now) throw new AuthError(401, "the signed request has expired; sign it again");
  if (w.expires > now + AUTOPILOT_MAX_TTL + 60) throw new AuthError(401, "the expiry is too far ahead");
  const message = autopilotMessage({ account, action: w.action, payload: w.payload, nonce: w.nonce, expires: w.expires });
  let signer: string;
  try {
    signer = (await recoverMessageAddress({ message, signature: w.signature })).toLowerCase();
  } catch {
    throw new AuthError(401, "the signature could not be read");
  }
  const owner = (await ownerOf(account))?.toLowerCase() ?? null;
  if (!owner) throw new AuthError(404, "not a Helm account");
  if (signer !== owner) throw new AuthError(403, "only the account's owner can change its Autopilot");
  if (!store.use(keccak256(toBytes(message)), w.expires, now)) throw new AuthError(409, "this signed request was already used");
  return owner;
}
