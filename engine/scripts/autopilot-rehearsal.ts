// Helm Autopilot, end to end, on a local copy of Robinhood Chain with real pools and nothing seeded.
//
//   cd engine && npx tsx scripts/autopilot-rehearsal.ts            run every check, then stop everything and clean up
//   cd engine && npx tsx scripts/autopilot-rehearsal.ts --keep     the same, then keep the fork and the engine running
//                                                                 with an account for the site
//   cd engine && npx tsx scripts/autopilot-rehearsal.ts --stage    no checks: only the fork, the engine and that account
//
// Like scripts/rehearsal.ts: the fork reads the real chain through scripts/readonly-proxy.mjs (reads only), every
// transaction goes to the local anvil, from keys made for this run or from anvil's own test accounts, and the script
// refuses any node but 127.0.0.1. The Autopilot secret is made for the run and never printed.
//
// The checks, in order: the owner turns Autopilot on with a signature (a stranger's and a replay are refused) and adds
// its key as an agent; a DCA runs once at its hour; a big sale from a funded fork wallet moves the real pool and buy
// the dip triggers; a stop loss sells the position; a rebalance trades back to the mix; a run over the Autopilot's
// own limit waits for the owner; a frozen account is refused; revoking the key stops everything.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { homedir } from "node:os";
import { createPublicClient, createWalletClient, encodeAbiParameters, encodeFunctionData, http, parseEther, type PublicClient, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { HelmAccountAbi, HelmFactoryAbi, HelmRouterAbi, ERC20_ABI, PRESETS, autopilotMessage, autopilotNonce, labelToBytes32, findRoutes, quoteAll, quoteRoute, robinhoodChain, type AutopilotAction, type Rules } from "@helmprotocol/sdk";
import { ENGINE_DIR, loadConfig, parseEnvFile } from "../src/config.js";
import { openDb } from "../src/db.js";
import { App } from "../src/app.js";
import { serve } from "../src/api.js";

const ROOT = join(ENGINE_DIR, "..");
const FOUNDRY = join(homedir(), ".foundry", "bin");
const CONTRACTS = join(ROOT, "contracts");
const OUT_DIR = join(ROOT, ".rehearsal");
const PROXY_PORT = Number(process.env.REHEARSAL_PROXY_PORT || 8741);
const ANVIL_PORT = Number(process.env.REHEARSAL_ANVIL_PORT || 8742);
const ENGINE_PORT = Number(process.env.REHEARSAL_ENGINE_PORT || 8743);
const CONTROL_PORT = Number(process.env.REHEARSAL_CONTROL_PORT || 8744);
const RPC = "http://127.0.0.1:" + ANVIL_PORT;
const ENGINE = "http://127.0.0.1:" + ENGINE_PORT;
const STAGE = process.argv.includes("--stage");
const KEEP = STAGE || process.argv.includes("--keep");

const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168" as const;
const NATIVE = "0x0000000000000000000000000000000000000000" as const;
const USD = 1_000_000n;

const checks: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail = "") {
  checks.push({ name, ok, detail });
  console.log((ok ? "ok   " : "FAIL ") + name + (detail ? ": " + detail : ""));
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const procs: ChildProcess[] = [];
function stopAll() {
  for (const p of procs) {
    try {
      p.kill("SIGTERM");
    } catch {}
  }
}
process.on("exit", stopAll);
for (const s of ["SIGINT", "SIGTERM"] as const)
  process.on(s, () => {
    stopAll();
    process.exit(1);
  });

function portFree(port: number): boolean {
  try {
    execFileSync("lsof", ["-i", ":" + port, "-sTCP:LISTEN"], { stdio: "pipe" });
    return false;
  } catch {
    return true;
  }
}

async function main() {
  if (!RPC.startsWith("http://127.0.0.1")) throw new Error("the rehearsal only ever talks to a local fork");
  for (const p of [PROXY_PORT, ANVIL_PORT, ENGINE_PORT, ...(KEEP ? [CONTROL_PORT] : [])]) if (!portFree(p)) throw new Error("port " + p + " is taken; stop what runs there first");
  mkdirSync(OUT_DIR, { recursive: true });

  // 1. the read-only go-between, and anvil forking through it
  procs.push(spawn("nice", ["-n", "10", "node", join(ROOT, "scripts", "readonly-proxy.mjs"), String(PROXY_PORT)], { stdio: "ignore" }));
  await sleep(700);
  procs.push(spawn("nice", ["-n", "10", join(FOUNDRY, "anvil"), "--fork-url", "http://127.0.0.1:" + PROXY_PORT, "--chain-id", "4663", "--port", String(ANVIL_PORT), "--silent"], { stdio: "ignore" }));
  const pub = createPublicClient({ chain: robinhoodChain, transport: http(RPC, { timeout: 900_000 }) }) as PublicClient;
  for (let i = 0; i < 240; i++) {
    try {
      await pub.getChainId();
      break;
    } catch {
      await sleep(500);
    }
  }
  const rpc = (method: string, params: unknown[] = []) => pub.request({ method, params } as never) as Promise<unknown>;
  await rpc("anvil_mine", ["0x1"]);
  check("a local fork of Robinhood Chain, through the read-only proxy", (await pub.getChainId()) === 4663, "block " + (await pub.getBlockNumber()));

  const key = () => generatePrivateKey();
  const k = { owner: key(), stranger: key(), guardian: key(), deployer: key(), whale: key() };
  const acct = Object.fromEntries(Object.entries(k).map(([n, v]) => [n, privateKeyToAccount(v)])) as Record<keyof typeof k, ReturnType<typeof privateKeyToAccount>>;
  for (const a of Object.values(acct)) await rpc("anvil_setCode", [a.address, "0x"]);
  const fund = (a: string, eth: string) => rpc("anvil_setBalance", [a, "0x" + parseEther(eth).toString(16)]);
  await fund(acct.owner.address, "5");
  await fund(acct.deployer.address, "50");
  // the funded fork wallet that will move the pool
  await fund(acct.whale.address, "2000000");
  const wallet = (pk: Hex) => createWalletClient({ chain: robinhoodChain, transport: http(RPC, { timeout: 900_000 }), account: privateKeyToAccount(pk) });
  // a sender is a key made for this run, or the address of one of anvil's own test accounts (anvil signs for those)
  const addressOf = (who: Hex) => (who.length === 66 ? privateKeyToAccount(who).address : who) as `0x${string}`;
  const send = async (who: Hex, to: `0x${string}`, data: Hex, value = 0n) => {
    const hash =
      who.length === 66
        ? await wallet(who).sendTransaction({ to, data, value, chain: robinhoodChain, gas: 8_000_000n } as never)
        : ((await rpc("eth_sendTransaction", [{ from: who, to, data, value: "0x" + value.toString(16), gas: "0x7a1200" }])) as Hex);
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 900_000, pollingInterval: 1000 });
    if (r.status !== "success") throw new Error("reverted: " + hash);
    return r;
  };
  const read = <T>(address: `0x${string}`, abi: unknown, functionName: string, args: unknown[] = []) => pub.readContract({ address, abi: abi as never, functionName, args } as never) as Promise<T>;
  const chainNow = async () => Number((await pub.getBlock()).timestamp);
  const jumpTo = async (t: number) => {
    await rpc("evm_setNextBlockTimestamp", ["0x" + t.toString(16)]);
    await rpc("anvil_mine", ["0x1"]);
  };
  const pass = async (seconds: number) => {
    await rpc("evm_increaseTime", ["0x" + seconds.toString(16)]);
    await rpc("anvil_mine", ["0x1"]);
  };

  // 2. the account system, deployed by the real deploy script
  mkdirSync(join(CONTRACTS, "broadcast"), { recursive: true });
  const envFile = join(CONTRACTS, "broadcast", "autopilot-rehearsal.env");
  if (existsSync(envFile)) rmSync(envFile);
  await rpc("anvil_impersonateAccount", [acct.deployer.address]);
  const startBlock = await pub.getBlockNumber();
  execFileSync("nice", ["-n", "10", join(FOUNDRY, "forge"), "script", "script/Deploy.s.sol:Deploy", "--rpc-url", RPC, "--unlocked", "--sender", acct.deployer.address, "--broadcast", "--slow", "--threads", "3"], { cwd: CONTRACTS, env: { ...process.env, OUT: "autopilot-rehearsal" }, stdio: "pipe", maxBuffer: 64 << 20 });
  const addr = parseEnvFile(readFileSync(envFile, "utf8"));
  const factory = addr.HELM_FACTORY!.toLowerCase() as `0x${string}`;
  const router = addr.HELM_ROUTER!.toLowerCase() as `0x${string}`;
  check("the account system deployed by the deploy script (no new contract for Autopilot)", (await pub.getCode({ address: factory }))!.length > 2, "factory " + factory);

  // 3. the engine on the fork, with an Autopilot secret made for this run
  const dbPath = join(OUT_DIR, "autopilot.sqlite");
  for (const f of [dbPath, dbPath + "-wal", dbPath + "-shm"]) if (existsSync(f)) rmSync(f);
  Object.assign(process.env, { HELM_RPC_URL: RPC, HELM_RPC_ONLY: "1", HELM_RPC_SPACING_MS: "2", HELM_FACTORY: factory, HELM_START_BLOCK: startBlock.toString(), HELM_DB_PATH: dbPath, HELM_POLL_MS: "1500", HELM_AUTOPILOT_MS: "2500", HELM_AUTOPILOT_SECRET: randomBytes(32).toString("hex"), HELM_SITE_URL: "http://127.0.0.1:3743" });
  const db = openDb(dbPath);
  const engineClient = createPublicClient({ chain: robinhoodChain, transport: http(RPC, { timeout: 900_000 }), batch: { multicall: { wait: 16 } } }) as PublicClient;
  const app = new App(db, engineClient, loadConfig(process.env), { urls: [RPC] });
  const server = serve(app, ENGINE_PORT, "127.0.0.1");
  app.run();
  const waitFor = async (what: string, f: () => unknown | Promise<unknown>, ms = 600_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await f()) return true;
      await sleep(700);
    }
    throw new Error("timed out waiting for " + what);
  };
  check("the engine runs Autopilot on the fork only", app.autopilot.mode.mode === "fork" && app.autopilot.trading, app.autopilot.mode.why);
  await waitFor("the first prices", () => app.prices.all().length > 0);

  // ---------------- what the checks share ----------------
  const api = async <T>(path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const r = await fetch(ENGINE + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
    return { status: r.status, body: (await r.json()) as T };
  };
  type View = { enabled: boolean; note: string | null; key: string | null; keyState: string; strategies: { kind: string; enabled: boolean; watch: string | null; nextRunAt: number | null }[] };
  type Run = { id: number; kind: string; status: string; queueStatus: string | null; reason: string; rule: string | null; detail: string | null; tx: string | null; queueId: number | null; tokenIn: string | null; tokenOut: string | null };
  const signed = async (who: ReturnType<typeof privateKeyToAccount>, account: string, action: AutopilotAction, payload: unknown = {}) => {
    const w = { account, action, payload, nonce: autopilotNonce(), expires: Math.floor(Date.now() / 1000) + 300 };
    return { action, payload, nonce: w.nonce, expires: w.expires, signature: await who.signMessage({ message: autopilotMessage(w) }) };
  };
  /** A swap on the real pool that pays best for `probe` (a small amount finds the same pool without pricing the whole size). */
  const swapAs = async (pk: Hex, tokenIn: string, tokenOut: string, amountIn: bigint, probe = amountIn) => {
    const best = (await quoteAll(pub, tokenIn, tokenOut, probe)).find((r) => r.out && r.out > 0n);
    if (!best) throw new Error("no pool for the swap");
    const route = encodeAbiParameters([{ type: "tuple", components: [{ name: "venue", type: "uint8" }, { name: "pool", type: "address" }, { name: "data", type: "bytes" }] }], [best.route]);
    await send(pk, router, encodeFunctionData({ abi: HelmRouterAbi, functionName: "swap", args: [tokenIn as `0x${string}`, tokenOut as `0x${string}`, amountIn, 0n, route] }), tokenIn === NATIVE ? amountIn : 0n);
    return best;
  };
  /** A Helm account for `owner`, holding USDG the owner swapped for on the real pool and deposited. */
  const openAccount = async (pk: Hex, saltByte: string, rules: Rules, ethIn: string) => {
    const who = { address: addressOf(pk) };
    const salt = ("0x" + saltByte.repeat(32)) as Hex;
    const account = (await read<string>(factory, HelmFactoryAbi, "predict", [who.address, salt])).toLowerCase() as `0x${string}`;
    await send(pk, factory, encodeFunctionData({ abi: HelmFactoryAbi, functionName: "createAccount", args: [salt, rules as never, acct.guardian.address, NATIVE, 0n] }), parseEther("0.004"));
    await swapAs(pk, NATIVE, USDG, parseEther(ethIn));
    const usdg = await read<bigint>(USDG, ERC20_ABI, "balanceOf", [who.address]);
    await send(pk, USDG, encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [account, usdg] }));
    await send(pk, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "deposit", args: [USDG, usdg] }));
    return { account, usdg };
  };
  const agentCfg = (perTrade: bigint) => ({ perTradeUsd: perTrade * USD, perDayUsd: perTrade * 4n * USD, perWeekUsd: perTrade * 12n * USD, expiresAt: 0n, allTokens: true, label: labelToBytes32("Autopilot") });
  // the owner's rules for this run: trading at any hour, and a slippage cap wide enough for the moved pool
  const rules: Rules = { ...PRESETS.normal, maxSlippageBps: 1500, startMinute: 0, endMinute: 0, weekdays: 0x7f, minGapSeconds: 30, fastTrades: 30, lossFreezeBps: 2500 };

  const rehearse = async () => {
  // ---------------- the account ----------------
  const { account, usdg: deposited } = await openAccount(k.owner, "a1", rules, "1");
  await waitFor("the engine to read the account", () => db.prepare("SELECT 1 FROM accounts WHERE address = ?").get(account));
  check("a fresh wallet opens an account and deposits USDG it swapped for on the real pool", deposited > 500n * USD, (deposited / USD).toString() + " USDG");
  const runs = async () => (await api<{ runs: Run[] }>(`/api/accounts/${account}/autopilot/runs`)).body.runs;
  const view = async () => (await api<View>(`/api/accounts/${account}/autopilot`)).body;
  const set = async (kind: string, params: unknown) => {
    const r = await api<View & { error?: string }>(`/api/accounts/${account}/autopilot`, await signed(acct.owner, account, "set", { kind, params }));
    if (r.status !== 200) throw new Error("set " + kind + ": " + r.status + " " + r.body.error);
  };
  const act = async (action: AutopilotAction, kind?: string) => {
    const r = await api<View & { error?: string }>(`/api/accounts/${account}/autopilot`, await signed(acct.owner, account, action, kind ? { kind } : {}));
    if (r.status !== 200) throw new Error(action + ": " + r.status + " " + r.body.error);
  };
  const tradesBy = (agent: string) => (db.prepare("SELECT COUNT(*) AS n FROM trades WHERE account = ? AND agent = ?").get(account, agent) as { n: number }).n;
  /** the next full hour on the chain's clock, as a DCA time */
  const nextHour = async () => {
    const t = (Math.floor((await chainNow()) / 3600) + 1) * 3600;
    return { at: t, hour: new Date(t * 1000).getUTCHours() };
  };
  const turns = (n: number) => sleep(n * 2600 + 1500);

  // ---------------- 1. enable: the owner's signature, then addAgent ----------------
  const no = await api<{ error: string }>(`/api/accounts/${account}/autopilot`, await signed(acct.stranger, account, "enable"));
  check("a stranger's signature cannot turn Autopilot on", no.status === 403, no.status + " " + no.body.error);
  const body = await signed(acct.owner, account, "enable");
  const on = await api<View>(`/api/accounts/${account}/autopilot`, body);
  const apKey = (on.body.key ?? "") as `0x${string}`;
  check("the owner's signature turns it on: the engine makes one key and shows only its address", on.status === 200 && on.body.enabled && /^0x[0-9a-f]{40}$/.test(apKey) && on.body.keyState === "not-added", apKey);
  const replay = await api<{ error: string }>(`/api/accounts/${account}/autopilot`, body);
  check("the same signed request is refused a second time", replay.status === 409, replay.status + " " + replay.body.error);
  const row = db.prepare("SELECT sealed FROM autopilot WHERE account = ?").get(account) as { sealed: string };
  check("the key is sealed at rest and no read gives it out", row.sealed.startsWith("v1.") && !JSON.stringify(on.body).includes(row.sealed.slice(3, 40)) && !/sealed|privateKey/.test(JSON.stringify(await view())));
  await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "addAgent", args: [apKey, agentCfg(150n), []] }), parseEther("0.02"));
  await waitFor("the engine to read the new agent", async () => (await view()).keyState === "active");
  const onChain = await read<{ active: boolean; cfg: { label: Hex; perTradeUsd: bigint } }>(account, HelmAccountAbi, "agent", [apKey]);
  check("the owner adds that address as the agent \"Autopilot\", with its own budgets and gas", onChain.active && onChain.cfg.label === labelToBytes32("Autopilot") && onChain.cfg.perTradeUsd === 150n * USD && (await pub.getBalance({ address: apKey })) === parseEther("0.02"), "150 USDG a trade, 0.02 ETH of gas (the fork prices gas far above the real chain)");

  // ---------------- 2. a DCA runs ----------------
  let h = await nextHour();
  await set("dca", { token: "ETH", amountUsdg: "100", interval: "daily", hour: h.hour });
  await turns(2);
  check("a DCA does nothing before its hour", (await runs()).length === 0);
  await jumpTo(h.at + 5);
  await waitFor("the DCA run", async () => (await runs()).some((r) => r.kind === "dca" && r.status !== "pending"));
  const dca = (await runs()).find((r) => r.kind === "dca")!;
  check("the DCA runs at its hour through the SDK with the Autopilot key", dca.status === "done" && !!dca.tx, dca.reason);
  await waitFor("the engine to read the trade", () => tradesBy(apKey) === 1);
  check("its reason is verified against the hash on chain", !!db.prepare("SELECT 1 FROM reasons WHERE tx = ? AND verified = 1 AND agent = ?").get(dca.tx!.toLowerCase(), apKey), dca.reason);
  const ethAfterDca = await read<bigint>(account, HelmAccountAbi, "ethBalance");
  await pass(40);
  await turns(3);
  check("the same slot never buys twice", (await runs()).filter((r) => r.kind === "dca").length === 1 && tradesBy(apKey) === 1 && (await read<bigint>(account, HelmAccountAbi, "ethBalance")) === ethAfterDca);

  // ---------------- 3. buy the dip, after a real pool is moved ----------------
  const buyPrice = async () => {
    const q = (await quoteAll(pub, USDG, NATIVE, 20n * USD)).find((r) => r.out && r.out > 0n);
    return (20n * USD * 10n ** 20n) / q!.out!; // dollars per ETH, 8 decimals
  };
  const p0 = await buyPrice();
  // the drop that is already there against the 7 day high, so the rule sits a few points under today's price
  await set("dip", { token: "ETH", dropPct: 90, lookbackDays: 7, amountUsdg: "20", cooldownHours: 24 });
  const hours = () => (db.prepare("SELECT COUNT(*) AS n FROM price_hours WHERE token = ? AND hour >= ?").get("0x0bd7d308f8e1639fab988df18a8011f41eacad73", Math.floor(Date.now() / 3_600_000) - 168) as { n: number }).n;
  await waitFor("a week of ETH prices from Chainlink", () => hours() >= 100, 420_000).catch(() => false);
  check("the engine holds the last week's ETH prices, hour by hour, from Chainlink", hours() >= 24, hours() + " hours");
  await turns(2);
  await waitFor("the dip strategy to measure the price", async () => /under its 7 day high|at its 7 day high/.test((await view()).strategies.find((s) => s.kind === "dip")?.watch ?? ""));
  const w0 = (await view()).strategies.find((s) => s.kind === "dip")!.watch!;
  const already = Number(w0.match(/is ([\d.]+)% under/)?.[1] ?? 0);
  const dropPct = Math.ceil(already) + 3;
  await set("dip", { token: "ETH", dropPct, lookbackDays: 7, amountUsdg: "20", cooldownHours: 24 });
  await turns(3);
  check("buy the dip waits while the price is above its line", !(await runs()).some((r) => r.kind === "dip"), w0);
  // a funded fork wallet sells ETH into every real ETH and USDG pool, each until it pays about 6% less than before
  // (on the real chain traders level the pools; here the one wallet does it). Buy the dip is paused meanwhile, so
  // its buy is not caught between two of the sales.
  await act("pause", "dip");
  const probe = parseEther("0.05");
  const sellPrice = async () => {
    const q = (await quoteAll(pub, NATIVE, USDG, probe)).find((r) => r.out && r.out > 0n);
    return q!.out! * 20n; // USDG (6 decimals) per ETH
  };
  const s0 = await sellPrice();
  const want = dropPct - already + 2.5;
  const target = (s0 * BigInt(10_000 - Math.round(want * 100))) / 10_000n;
  let sold = 0n;
  let pools = 0;
  for (const c of await findRoutes(pub, NATIVE, USDG)) {
    const at = async () => ((await quoteRoute(pub, c, NATIVE, USDG, probe)) ?? 0n) * 20n;
    const route = encodeAbiParameters([{ type: "tuple", components: [{ name: "venue", type: "uint8" }, { name: "pool", type: "address" }, { name: "data", type: "bytes" }] }], [c.route]);
    let price = await at();
    if (price === 0n) continue;
    pools++;
    // each sale is sized from what the last one moved, so a thin pool is not pushed far past the line
    let amount = parseEther("0.02");
    for (let i = 0; i < 40 && price > target; i++) {
      await send(k.whale, router, encodeFunctionData({ abi: HelmRouterAbi, functionName: "swap", args: [NATIVE, USDG, amount, 0n, route] }), amount);
      sold += amount;
      const next = await at();
      const moved = Number(((price - next) * 1_000_000n) / price);
      const left = Number(((next - target) * 1_000_000n) / next);
      price = next;
      const scale = moved <= 0 ? 4 : Math.max(0.25, Math.min(4, (left / moved) * 0.8));
      amount = (amount * BigInt(Math.round(scale * 1000))) / 1000n;
      if (amount < parseEther("0.005")) amount = parseEther("0.005");
    }
  }
  const s1 = await sellPrice();
  const p1 = await buyPrice();
  const moved = (a: bigint, b: bigint) => Number(((a - b) * 10_000n) / a) / 100;
  check("big sales from a funded fork wallet move the real pools", s1 <= target && p1 < p0 && moved(p0, p1) < 14, `sold ${Number(sold / 10n ** 15n) / 1000} ETH into ${pools} pools; selling pays ${moved(s0, s1)}% less, buying costs ${moved(p0, p1)}% less`);
  await pass(40);
  await act("resume", "dip");
  await waitFor("the dip run", async () => (await runs()).some((r) => r.kind === "dip" && r.status === "done"));
  const dip = (await runs()).find((r) => r.kind === "dip")!;
  check("buy the dip triggers on the drop", dip.status === "done" && (await runs()).filter((r) => r.kind === "dip").length === 1, dip.reason);

  // ---------------- 4. a stop loss sells ----------------
  await pass(40);
  await set("exit", { rules: [{ token: "ETH", takeProfitPct: null, stopLossPct: 3 }] });
  await waitFor("the stop loss run", async () => (await runs()).some((r) => r.kind === "exit" && r.status !== "pending"));
  const exit = (await runs()).find((r) => r.kind === "exit")!;
  const ethLeft = await read<bigint>(account, HelmAccountAbi, "ethBalance");
  check("the stop loss sells the position to USDG against its average cost", exit.status === "done" && /stop loss/.test(exit.reason) && exit.tokenOut === "USDG" && ethLeft === 0n, exit.reason);
  await act("pause", "exit");
  await act("pause", "dip");

  // ---------------- a rebalance, back to the mix ----------------
  await pass(40);
  // a share of the mix that makes a buy of about 100 USDG, inside the key's 150 USDG a trade
  const total = Number((await read<bigint>(account, HelmAccountAbi, "value")) / USD);
  const share = Math.max(2, Math.min(50, Math.round(10_000 / total)));
  await set("rebalance", { targets: [{ token: "ETH", pct: share }], driftPct: 1 });
  await waitFor("the rebalance run", async () => (await runs()).some((r) => r.kind === "rebalance" && r.status !== "pending"));
  const reb = (await runs()).find((r) => r.kind === "rebalance")!;
  check("a rebalance buys back to the target mix", reb.status === "done" && reb.tokenOut === "ETH", reb.reason);
  await act("delete", "rebalance");

  // ---------------- 5. over a limit: queued for the owner ----------------
  await pass(40);
  h = await nextHour();
  await set("dca", { token: "ETH", amountUsdg: "400", interval: "daily", hour: h.hour });
  // every trade so far is in the engine's own record before the count is taken
  const doneRuns = (await runs()).filter((r) => r.status === "done").length;
  await waitFor("the engine to read every trade", () => tradesBy(apKey) === doneRuns);
  const before = tradesBy(apKey);
  await jumpTo(h.at + 5);
  await waitFor("the queued run", async () => (await runs()).some((r) => r.kind === "dca" && r.status === "queued"));
  const queued = (await runs()).find((r) => r.status === "queued")!;
  await waitFor("the engine to read the queue", () => db.prepare("SELECT 1 FROM queue WHERE account = ? AND id = ?").get(account, queued.queueId));
  const q = await read<{ status: number; agent: string }>(account, HelmAccountAbi, "queued", [BigInt(queued.queueId!)]);
  check("a run over the Autopilot key's own limit is queued for the owner, not run", queued.queueStatus === "waiting" && Number(q.status) === 1 && q.agent.toLowerCase() === apKey && tradesBy(apKey) === before, "400 USDG against a 150 USDG limit, queue id " + queued.queueId);
  await turns(3);
  check("and it is asked once, not again every turn", (await runs()).filter((r) => r.status === "queued").length === 1);

  // ---------------- 6. a frozen account is refused ----------------
  await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "freeze" }));
  h = await nextHour();
  await set("dca", { token: "ETH", amountUsdg: "50", interval: "daily", hour: h.hour });
  await jumpTo(h.at + 5);
  await waitFor("the refused run", async () => (await runs()).some((r) => r.rule === "IsFrozen"));
  const frozen = (await runs()).find((r) => r.rule === "IsFrozen")!;
  await turns(2);
  check("a frozen account refuses the run, with the rule, and nothing is sent", frozen.status === "refused" && !frozen.tx && tradesBy(apKey) === before && (await runs()).filter((r) => r.rule === "IsFrozen").length === 1, frozen.detail ?? "");
  await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "unfreeze" }));

  // ---------------- 7. revoking the key stops everything ----------------
  await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "removeAgent", args: [apKey] }));
  h = await nextHour();
  await set("dca", { token: "ETH", amountUsdg: "50", interval: "daily", hour: h.hour });
  await act("resume", "dip");
  await jumpTo(h.at + 5);
  await waitFor("Autopilot to see the revoked key", async () => !(await view()).enabled);
  await turns(3);
  const end = await view();
  const stopped = (await runs()).find((r) => r.kind === "system");
  let refusedOnChain = false;
  try {
    await pub.simulateContract({ address: account, abi: HelmAccountAbi, functionName: "trade", args: [{ tokenIn: USDG, tokenOut: NATIVE, amountIn: USD, minOut: 1n, route: { venue: 1, pool: NATIVE, data: "0x" }, reason: ("0x" + "0".repeat(64)) as Hex, deadline: BigInt((await chainNow()) + 600) }], account: apKey });
  } catch (e) {
    refusedOnChain = /NotAgent/.test(String((e as Error).message));
  }
  check("revoking the key stops everything: Autopilot turns itself off and says why", !end.enabled && end.note === "revoked" && end.keyState === "revoked" && stopped?.rule === "NotAgent" && tradesBy(apKey) === before, stopped?.detail ?? "");
  check("and the chain itself refuses the revoked key (NotAgent)", refusedOnChain);

  };
  if (!STAGE) await rehearse();

  // ---------------- for the site: an account ready for Autopilot ----------------
  let control: ReturnType<typeof createServer> | null = null;
  if (KEEP) control = await stage({ rpc, fund, openAccount, swapAs, jumpTo, chainNow });

  writeFileSync(join(OUT_DIR, "autopilot-report.json"), JSON.stringify({ at: new Date().toISOString(), factory, checks }, null, 2));
  const failed = checks.filter((c) => !c.ok);
  console.log("\n" + (checks.length - failed.length) + " of " + checks.length + " checks passed" + (failed.length ? "; failed: " + failed.map((f) => f.name).join("; ") : ""));
  if (KEEP) {
    console.log("\nkept running: fork " + RPC + ", engine " + ENGINE + ", control http://127.0.0.1:" + CONTROL_PORT + ". Ctrl-C stops everything.");
    await new Promise(() => {});
  }
  control?.close();
  app.stop();
  server.close();
  db.close();
  stopAll();
  await sleep(1500);
  cleanAnvil();
  process.exit(failed.length ? 1 : 0);
}

/** With --keep or --stage: accounts for the site to show, owned by one of anvil's own test accounts (anvil signs
 *  messages and transactions for it, so a page on this machine can act as that owner and no key is held here), each
 *  holding USDG and with no Autopilot yet. A small control address on this machine opens a fresh one and moves the
 *  fork's clock, so a DCA's hour can be reached while someone watches. */
async function stage(x: { rpc: (m: string, p?: unknown[]) => Promise<unknown>; fund: (a: string, eth: string) => Promise<unknown>; openAccount: (who: Hex, salt: string, rules: Rules, ethIn: string) => Promise<{ account: `0x${string}`; usdg: bigint }>; swapAs: (who: Hex, tokenIn: string, tokenOut: string, amountIn: bigint) => Promise<unknown>; jumpTo: (t: number) => Promise<void>; chainNow: () => Promise<number> }) {
  const owner = ((await x.rpc("eth_accounts")) as Hex[])[3]!;
  await x.rpc("anvil_setCode", [owner, "0x"]);
  await x.fund(owner, "200");
  const rules: Rules = { ...PRESETS.normal, maxSlippageBps: 300, startMinute: 0, endMinute: 0, weekdays: 0x7f, minGapSeconds: 20, fastTrades: 30 };
  let n = 0;
  const fresh = async () => {
    const { account } = await x.openAccount(owner, (0xb0 + n++).toString(16), rules, "1.2");
    writeFileSync(join(OUT_DIR, "autopilot-stage.json"), JSON.stringify({ account, owner: owner.toLowerCase() }, null, 2));
    console.log("stage account " + account + ", owner " + owner.toLowerCase());
    return { account, owner: owner.toLowerCase() };
  };
  await fresh();
  // the NVDA pool, read once now, so the first trade someone watches is not the one that fetches it
  await x.swapAs(owner, NATIVE, USDG, parseEther("0.05"));
  await quoteAll(createPublicClient({ chain: robinhoodChain, transport: http(RPC, { timeout: 900_000 }) }) as PublicClient, USDG, "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", 50n * USD).catch(() => []);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("content-type", "application/json");
    try {
      if (url.pathname === "/now") return res.end(JSON.stringify({ now: await x.chainNow() }));
      if (url.pathname === "/fresh") return res.end(JSON.stringify(await fresh()));
      if (url.pathname === "/next-hour") {
        // to five seconds past the next full hour
        const t = (Math.floor((await x.chainNow()) / 3600) + 1) * 3600 + 5;
        await x.jumpTo(t);
        return res.end(JSON.stringify({ now: t }));
      }
      if (url.pathname === "/pass") {
        const s = Math.max(1, Math.min(7200, Number(url.searchParams.get("s") || 30)));
        await x.rpc("evm_increaseTime", ["0x" + s.toString(16)]);
        await x.rpc("anvil_mine", ["0x1"]);
        return res.end(JSON.stringify({ now: await x.chainNow() }));
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "not found" }));
    } catch (e) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: String((e as Error).message).slice(0, 200) }));
    }
  });
  server.listen(CONTROL_PORT, "127.0.0.1");
  return server;
}

function cleanAnvil() {
  try {
    execFileSync("pgrep", ["-f", "anvil"], { stdio: "pipe" });
    return;
  } catch {}
  const dir = join(homedir(), ".foundry", "anvil", "tmp");
  if (existsSync(dir)) for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true });
}

main().catch(async (e) => {
  console.error(e);
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, "autopilot-report.json"), JSON.stringify({ at: new Date().toISOString(), error: String(e), checks }, null, 2));
  stopAll();
  await sleep(1500);
  cleanAnvil();
  process.exit(1);
});
