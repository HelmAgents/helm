// Phase 42: how the burn keeper signs, and the rule that keeps it from ever sending from the wrong place. It sends only
// when a key (HELM_KEEPER_KEY) or, on a local fork, an unlocked account (HELM_KEEPER_ACCOUNT) is set, AND either every
// node it talks to is on this machine (a fork) or the host says so in so many words (HELM_KEEPER_SEND=1, set only on
// the server that runs it). Without both it simulates every job and reports what it would have done.
import { createWalletClient, http, type PublicClient, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { robinhoodChain } from "@helmprotocol/sdk";
import type { Config } from "./config.js";
import { onlyLocal } from "./chain/client.js";

export type Mode = "read-only" | "fork" | "live";

export interface Signer {
  address: `0x${string}`;
  mode: Mode;
  send(to: `0x${string}`, data: `0x${string}`, gas: bigint): Promise<`0x${string}`>;
}

/** Why the keeper will or will not send, in a sentence. */
export function sendingMode(cfg: Pick<Config, "keeperKey" | "keeperAccount" | "keeperSend">, urls: string[]): { mode: Mode; why: string } {
  const local = urls.length > 0 && onlyLocal(urls);
  if (!cfg.keeperKey && !cfg.keeperAccount) return { mode: "read-only", why: "No keeper key on this host: every job is simulated and nothing is sent." };
  if (cfg.keeperAccount && !cfg.keeperKey && !local) return { mode: "read-only", why: "An unlocked account only works on a local fork." };
  if (local) return { mode: "fork", why: "Sends to the local fork only." };
  if (cfg.keeperSend) return { mode: "live", why: "Sends from the keeper wallet." };
  return { mode: "read-only", why: "A key is set but HELM_KEEPER_SEND is not: simulating only." };
}

export function makeSigner(cfg: Config, client: PublicClient, urls: string[]): Signer | null {
  const { mode } = sendingMode(cfg, urls);
  if (mode === "read-only") return null;
  const url = urls[0]!;
  let wallet: WalletClient;
  let address: `0x${string}`;
  if (cfg.keeperKey) {
    const account = privateKeyToAccount(cfg.keeperKey as `0x${string}`);
    address = account.address;
    wallet = createWalletClient({ chain: robinhoodChain, transport: http(url), account });
  } else {
    address = cfg.keeperAccount as `0x${string}`;
    wallet = createWalletClient({ chain: robinhoodChain, transport: http(url), account: address });
  }
  // one send at a time, each with the pending nonce, so jobs never collide
  let queue: Promise<unknown> = Promise.resolve();
  return {
    address,
    mode,
    send(to, data, gas) {
      const run = async () => {
        const nonce = await client.getTransactionCount({ address, blockTag: "pending" });
        const hash = await wallet.sendTransaction({ to, data, gas, nonce, chain: robinhoodChain, account: wallet.account ?? address } as never);
        // a local fork reads the real chain's state as it goes and can take minutes over one transaction
        const r = await client.waitForTransactionReceipt({ hash, timeout: mode === "fork" ? 1_800_000 : 120_000, pollingInterval: 2000 });
        if (r.status !== "success") throw new Error(`reverted on chain: ${hash}`);
        return hash;
      };
      const p = queue.then(run, run);
      queue = p.catch(() => undefined);
      return p;
    },
  };
}
