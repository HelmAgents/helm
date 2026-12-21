// Phase 42: the burn keeper. Two jobs, both open to anyone on chain: the splitter's sweep() (claims $HELM's fees from
// the launchpad and divides them) and the pot's burn() (buys $HELM and burns it). Each turn every job is simulated
// first; it is sent only when the simulation says it would do something AND the signer may send (signer.ts: a key on
// the server with HELM_KEEPER_SEND=1, or a local fork). Otherwise it is recorded as what it would have done. The token
// numbers the site shows are read here too.
import { encodeFunctionData, type PublicClient } from "viem";
import { HelmBurnPotAbi, HelmSplitterAbi, ERC20_ABI } from "@helmprotocol/sdk";
import type { DB } from "./db.js";
import type { Signer } from "./signer.js";
import { describeRpcError } from "./chain/client.js";

export interface KeeperResult {
  job: "sweep" | "burn";
  outcome: "sent" | "would-send" | "nothing" | "failed" | "off";
  detail: string;
  tx?: string;
}

export interface TokenState {
  token: string | null;
  totalSupply: string | null;
  burned: string;
  burns: number;
  ethSpent: string;
  potEth: string;
  nextBurnAt: number | null;
  burnReady: boolean;
  divided: string;
  at: number;
}

export class Keeper {
  lastToken: TokenState | null = null;

  constructor(
    private db: DB,
    private client: PublicClient,
    private signer: Signer | null,
    private from: `0x${string}`,
    private c: { splitter: `0x${string}` | null; burnPot: `0x${string}` | null; token: `0x${string}` | null },
  ) {}

  get enabled() {
    return !!(this.c.splitter || this.c.burnPot);
  }

  private log(r: KeeperResult, now: number) {
    if (r.outcome === "nothing" || r.outcome === "off") return;
    this.db.prepare("INSERT INTO keeper_runs (at, job, outcome, detail, tx) VALUES (?, ?, ?, ?, ?)").run(now, r.job, r.outcome, r.detail, r.tx ?? null);
    this.db.prepare("DELETE FROM keeper_runs WHERE id < (SELECT MAX(id) - 5000 FROM keeper_runs)").run();
  }

  private async run(job: KeeperResult["job"], to: `0x${string}`, data: `0x${string}`, worth: (ret: `0x${string}`) => boolean, describe: string): Promise<KeeperResult> {
    let ret: `0x${string}`;
    try {
      const r = await this.client.call({ to, data, account: this.from });
      ret = (r.data ?? "0x") as `0x${string}`;
    } catch (e) {
      const m = describeRpcError(e);
      // a refusal the contract states (too soon, too small, nothing yet) is the normal answer, not a failure
      if (/TooSoon|TooSmall|NothingToBurn|NoMarket|NotSet|execution reverted/i.test(m)) return { job, outcome: "nothing", detail: m };
      return { job, outcome: "failed", detail: m };
    }
    if (!worth(ret)) return { job, outcome: "nothing", detail: "nothing to do" };
    if (!this.signer) return { job, outcome: "would-send", detail: `would ${describe}` };
    try {
      const gas = await this.client.estimateGas({ to, data, account: this.signer.address });
      const tx = await this.signer.send(to, data, (gas * 13n) / 10n + 30_000n);
      return { job, outcome: "sent", detail: describe, tx };
    } catch (e) {
      return { job, outcome: "failed", detail: describeRpcError(e) };
    }
  }

  async tick(now = Math.floor(Date.now() / 1000)): Promise<KeeperResult[]> {
    const out: KeeperResult[] = [];
    if (this.c.splitter) {
      const data = encodeFunctionData({ abi: HelmSplitterAbi, functionName: "sweep" });
      out.push(await this.run("sweep", this.c.splitter, data, (r) => r.length >= 66 && BigInt(r.slice(0, 66)) > 0n, "sweep the token's fees and divide them"));
    }
    if (this.c.burnPot) {
      const pv = (await this.client.readContract({ address: this.c.burnPot, abi: HelmBurnPotAbi, functionName: "preview" }).catch(() => null)) as readonly [bigint, bigint, boolean, bigint] | null;
      if (pv && pv[2]) {
        const data = encodeFunctionData({ abi: HelmBurnPotAbi, functionName: "burn", args: [0n] });
        out.push(await this.run("burn", this.c.burnPot, data, () => true, "buy back $HELM and burn it"));
      } else out.push({ job: "burn", outcome: "nothing", detail: "not due yet" });
    }
    for (const r of out) this.log(r, now);
    await this.readToken(now).catch(() => undefined);
    return out;
  }

  async readToken(now = Math.floor(Date.now() / 1000)): Promise<TokenState | null> {
    if (!this.c.burnPot) return null;
    const pot = this.c.burnPot;
    const read = (fn: string) => this.client.readContract({ address: pot, abi: HelmBurnPotAbi, functionName: fn as never }) as Promise<any>;
    const [token, burned, burns, spent, preview, eth] = await Promise.all([read("token"), read("totalBurned"), read("burnCount"), read("totalEthSpent"), read("preview"), this.client.getBalance({ address: pot })]);
    const t = (token as string).toLowerCase();
    const set = !/^0x0+$/.test(t);
    const supply = set ? ((await this.client.readContract({ address: t as `0x${string}`, abi: ERC20_ABI, functionName: "totalSupply" })) as bigint) : null;
    const divided = this.c.splitter ? ((await this.client.readContract({ address: this.c.splitter, abi: HelmSplitterAbi, functionName: "totalDivided" })) as bigint) : 0n;
    const p = preview as readonly [bigint, bigint, boolean, bigint];
    this.lastToken = {
      token: set ? t : null,
      totalSupply: supply?.toString() ?? null,
      burned: String(burned),
      burns: Number(burns),
      ethSpent: String(spent),
      potEth: eth.toString(),
      nextBurnAt: p[1] > 0n ? Number(p[1]) : null,
      burnReady: p[2],
      divided: divided.toString(),
      at: now,
    };
    return this.lastToken;
  }

  recent(n = 40) {
    return this.db.prepare("SELECT at, job, outcome, detail, tx FROM keeper_runs ORDER BY id DESC LIMIT ?").all(n);
  }
}
