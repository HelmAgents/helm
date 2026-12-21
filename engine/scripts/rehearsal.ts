// The whole of Helm on a local copy of Robinhood Chain, with NOTHING seeded by anyone running Helm.
//
//   cd engine && npx tsx scripts/rehearsal.ts            run every check, then stop everything and clean up
//   cd engine && npx tsx scripts/rehearsal.ts --keep     the same, then keep the fork, the engine and a showcase
//                                                       account running for the site (Ctrl-C stops all of it)
//
// The fork reads the real chain through scripts/readonly-proxy.mjs, which refuses anything but reads. Every
// transaction goes to the local anvil only, from keys made for this run (never a real wallet's) or from addresses
// impersonated on the fork. The script refuses any node but 127.0.0.1.
//
// Part A, an account: a fresh wallet with nothing but its own ETH creates an account and deposits; connects an agent
// key; the agent trades through real forked pools via the SDK, the MCP server and the Python package, each trade with a
// reason the engine verifies; a trade over the limit is queued, pushed to the owner's phone, approved and run; a fake
// stock token is refused; the auto freeze triggers; the emergency withdraw returns everything to the owner.
// Part B, the token: the burn pot and the splitter are deployed by the setter, a different wallet launches the token
// on the real launchpad with its fees paid to the splitter, the setter binds the pot, trading pays the fee, and the
// engine's keeper sweeps and burns: the total supply falls.
import { spawn, execFileSync, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, parseEther, type PublicClient, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HelmAccountAbi, HelmFactoryAbi, HelmBurnPotAbi, HelmClient, ERC20_ABI, robinhoodChain, labelToBytes32, PRESETS, KNOWN_TOKENS } from "@helmprotocol/sdk";
import { createServer as createMcp } from "../../packages/mcp/src/server.js";
import { ENGINE_DIR, loadConfig, parseEnvFile } from "../src/config.js";
import { openDb } from "../src/db.js";
import { App } from "../src/app.js";
import { serve } from "../src/api.js";

const ROOT = join(ENGINE_DIR, "..");
const FOUNDRY = join(homedir(), ".foundry", "bin");
const CONTRACTS = join(ROOT, "contracts");
const OUT_DIR = join(ROOT, ".rehearsal");
const PROXY_PORT = Number(process.env.REHEARSAL_PROXY_PORT || 8603);
const ANVIL_PORT = Number(process.env.REHEARSAL_ANVIL_PORT || 8646);
const ENGINE_PORT = Number(process.env.REHEARSAL_ENGINE_PORT || 8891);
const RPC = "http://127.0.0.1:" + ANVIL_PORT;
const ENGINE = "http://127.0.0.1:" + ENGINE_PORT;
const KEEP = process.argv.includes("--keep");

const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168" as const;
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73" as const;
const NVDA = "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec" as const;
const PONS = "0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e" as const;
const NATIVE = "0x0000000000000000000000000000000000000000" as const;

const LAUNCH_ABI = parseAbi([
  "struct Socials { string twitter; string telegram; string discord; string website; string farcaster; }",
  "struct TokenParams { string name; string symbol; string logo; string description; Socials socials; address creatorFeeRecipient; uint16 creatorTaxBps; bool buybackEnabled; bytes32 expectedEconomics; bytes32 salt; }",
  "function launchToken(TokenParams params, uint256 launchConfigId, address pairToken, address[] exempt) payable returns (address token, address curve)",
  "function launchFee() view returns (uint256)",
  "function createGraduatedPool(address token) returns (uint256)",
  "event TokenLaunched(address indexed token, address indexed curve, address indexed deployer)",
]);
const CURVE_ABI = parseAbi(["function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) payable returns (uint256)"]);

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
process.on("SIGINT", () => {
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
  for (const p of [PROXY_PORT, ANVIL_PORT, ENGINE_PORT]) if (!portFree(p)) throw new Error("port " + p + " is taken; stop what runs there first");
  mkdirSync(OUT_DIR, { recursive: true });

  // 1. the read-only go-between, and anvil forking through it
  procs.push(spawn("nice", ["-n", "10", "node", join(ROOT, "scripts", "readonly-proxy.mjs"), String(PROXY_PORT)], { stdio: "ignore" }));
  await sleep(700);
  procs.push(spawn("nice", ["-n", "10", join(FOUNDRY, "anvil"), "--fork-url", "http://127.0.0.1:" + PROXY_PORT, "--chain-id", "4663", "--port", String(ANVIL_PORT), "--silent"], { stdio: "ignore" }));
  const pub = createPublicClient({ chain: robinhoodChain, transport: http(RPC, { timeout: 600_000 }) }) as PublicClient;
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

  // keys made for this run only; addresses are cleared of any code the real chain may hold for them
  const key = () => generatePrivateKey();
  const k = { owner: key(), agent: key(), agent2: key(), agent3: key(), guardian: key(), deployer: key(), setter: key(), payee: key(), launcher: key(), trader: key(), keeper: key(), owner2: key(), claude: key(), chatgpt: key() };
  const acct = Object.fromEntries(Object.entries(k).map(([n, v]) => [n, privateKeyToAccount(v)])) as Record<keyof typeof k, ReturnType<typeof privateKeyToAccount>>;
  for (const a of Object.values(acct)) await rpc("anvil_setCode", [a.address, "0x"]);
  const fund = (a: string, eth: string) => rpc("anvil_setBalance", [a, "0x" + parseEther(eth).toString(16)]);
  // the owner brings their own money; everyone else only gas, the way a real launch looks
  await fund(acct.owner.address, "5");
  await fund(acct.owner2.address, "5");
  for (const n of ["deployer", "setter", "launcher", "trader"] as const) await fund(acct[n].address, "50");
  await fund(acct.keeper.address, "1");
  const wallet = (pk: Hex) => createWalletClient({ chain: robinhoodChain, transport: http(RPC, { timeout: 600_000 }), account: privateKeyToAccount(pk) });
  const send = async (pk: Hex, to: `0x${string}`, data: Hex, value = 0n) => {
    const hash = await wallet(pk).sendTransaction({ to, data, value, chain: robinhoodChain, gas: 8_000_000n } as never);
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 600_000, pollingInterval: 1000 });
    if (r.status !== "success") throw new Error("reverted: " + hash);
    return r;
  };
  const read = <T>(address: `0x${string}`, abi: unknown, functionName: string, args: unknown[] = []) => pub.readContract({ address, abi: abi as never, functionName, args } as never) as Promise<T>;

  // 2. the account system, deployed by the real deploy script (an impersonated fresh deployer; no key on the command line)
  mkdirSync(join(CONTRACTS, "broadcast"), { recursive: true });
  const envFile = join(CONTRACTS, "broadcast", "rehearsal.env");
  if (existsSync(envFile)) rmSync(envFile);
  const forge = (args: string[], sender: string, env: Record<string, string>) => {
    execFileSync("nice", ["-n", "10", join(FOUNDRY, "forge"), "script", ...args, "--rpc-url", RPC, "--unlocked", "--sender", sender, "--broadcast", "--slow", "--threads", "3"], { cwd: CONTRACTS, env: { ...process.env, ...env }, stdio: "pipe", maxBuffer: 64 << 20 });
  };
  await rpc("anvil_impersonateAccount", [acct.deployer.address]);
  const startBlock = await pub.getBlockNumber();
  forge(["script/Deploy.s.sol:Deploy"], acct.deployer.address, { OUT: "rehearsal" });
  const addr = parseEnvFile(readFileSync(envFile, "utf8"));
  const factory = addr.HELM_FACTORY!.toLowerCase() as `0x${string}`;
  check("the account system deployed by the deploy script", !!factory && (await pub.getCode({ address: factory }))!.length > 2, "factory " + factory);

  // 3. the engine, on the fork, with a push sender that records what a phone would receive
  const dbPath = join(OUT_DIR, "engine.sqlite");
  for (const f of [dbPath, dbPath + "-wal", dbPath + "-shm"]) if (existsSync(f)) rmSync(f);
  const pushes: string[] = [];
  const env = { HELM_RPC_URL: RPC, HELM_RPC_ONLY: "1", HELM_RPC_SPACING_MS: "2", HELM_FACTORY: factory, HELM_START_BLOCK: startBlock.toString(), HELM_DB_PATH: dbPath, HELM_KEEPER_KEY: k.keeper, HELM_POLL_MS: "1500", HELM_SITE_URL: "http://127.0.0.1:3600" };
  Object.assign(process.env, env);
  const cfg = loadConfig(process.env);
  const db = openDb(dbPath);
  const engineClient = createPublicClient({ chain: robinhoodChain, transport: http(RPC, { timeout: 600_000 }), batch: { multicall: { wait: 16 } } }) as PublicClient;
  const app = new App(db, engineClient, cfg, { urls: [RPC], pushSender: async (_s, payload) => (pushes.push(payload), { statusCode: 201 }) });
  const server = serve(app, ENGINE_PORT, "127.0.0.1");
  app.run();
  const waitFor = async (what: string, f: () => boolean | Promise<boolean>, ms = 120_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await f()) return true;
      await sleep(700);
    }
    throw new Error("timed out waiting for " + what);
  };

  // ---------------- Part A ----------------
  // 4. a fresh wallet creates an account with the Normal preset and its first deposit, in one transaction
  const salt = ("0x" + "11".repeat(32)) as Hex;
  const predicted = (await read<string>(factory, HelmFactoryAbi, "predict", [acct.owner.address, salt])).toLowerCase() as `0x${string}`;
  await send(k.owner, factory, encodeFunctionData({ abi: HelmFactoryAbi, functionName: "createWithPreset", args: [1, salt, acct.guardian.address, NATIVE, 0n] }), parseEther("1"));
  const account = predicted;
  check("a fresh wallet creates its account and deposits 1 ETH in one transaction", (await pub.getBalance({ address: account })) === parseEther("1"), account);
  check("the account belongs to that wallet", ((await read<string>(account, HelmAccountAbi, "owner")) as string).toLowerCase() === acct.owner.address.toLowerCase());

  // 5. the owner connects an agent key (made the way the agents page makes it) and sends it gas in the same call
  const cfgAgent = (label: string) => ({ perTradeUsd: 250_000_000n, perDayUsd: 1_000_000_000n, perWeekUsd: 4_000_000_000n, expiresAt: 0n, allTokens: true, label: labelToBytes32(label) });
  await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "addAgent", args: [acct.agent.address, cfgAgent("Claude"), []] }), parseEther("0.002"));
  await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "addAgent", args: [acct.agent2.address, cfgAgent("ChatGPT"), []] }), parseEther("0.002"));
  check("two agent keys connected, each with its gas", (await pub.getBalance({ address: acct.agent.address })) === parseEther("0.002"));
  await waitFor("the engine to index the account", () => !!db.prepare("SELECT 1 FROM agents WHERE account = ? AND key = ?").get(account, acct.agent.address.toLowerCase()));
  check("the engine read the account and its agents from the chain", true);

  // 6. the agent trades through a real forked pool via the SDK, with a reason
  const sdk = new HelmClient({ account, agentKey: k.agent, rpcUrl: RPC, engineUrl: ENGINE, receiptTimeoutMs: 900_000 });
  const t1 = await sdk.trade({ tokenIn: "ETH", tokenOut: "USDG", amount: "0.05", reason: "Taking some ETH risk off the table before the weekend. Small size." });
  check("SDK: the agent swaps ETH for USDG on a real pool", t1.status === "done", JSON.stringify(t1, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 200));
  if (t1.status === "done") {
    check("SDK: the agent's reason was accepted by the engine", t1.reasonSaved);
    await waitFor("the trade in the engine", () => !!db.prepare("SELECT 1 FROM reasons WHERE tx = ? AND verified = 1").get(t1.tx.toLowerCase()));
    check("the engine verified the reason against the hash on chain", true);
  }

  // 7. the second agent trades through the MCP server
  const mcp = createMcp({ account, agentKey: k.agent2, rpcUrl: RPC, engineUrl: ENGINE });
  const [ca, cb] = InMemoryTransport.createLinkedPair();
  await mcp.connect(cb);
  const mc = new Client({ name: "rehearsal", version: "1" });
  await mc.connect(ca);
  await rpc("evm_increaseTime", ["0x3d"]);
  await rpc("anvil_mine", ["0x1"]);
  const quote = JSON.parse(((await mc.callTool({ name: "helm_quote", arguments: { tokenIn: "USDG", tokenOut: "ETH", amount: "20" } })).content as { text: string }[])[0]!.text);
  check("MCP: helm_quote prices USDG to ETH on the real pools", !!quote.best, quote.best?.route ?? JSON.stringify(quote).slice(0, 160));
  const mswap = JSON.parse(((await mc.callTool({ name: "helm_swap", arguments: { tokenIn: "USDG", tokenOut: "ETH", amount: "20", reason: "Rebalancing back toward the ETH target weight." } })).content as { text: string }[])[0]!.text);
  check("MCP: helm_swap trades inside the rules", mswap.status === "done", JSON.stringify(mswap).slice(0, 160));

  // 8. the Python package, when its environment is installed
  const py = join(ROOT, "packages", "python", ".venv", "bin", "python");
  if (existsSync(py)) {
    await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "addAgent", args: [acct.agent3.address, cfgAgent("Own bot"), []] }), parseEther("0.002"));
    await rpc("evm_increaseTime", ["0x3d"]);
    await rpc("anvil_mine", ["0x1"]);
    // asynchronously: the engine answering the Python client runs in this same process
    const { stdout: out } = await promisify(execFile)(py, ["-c", "import json,sys; sys.path.insert(0, sys.argv[1]); from helm_agent import Helm; h = Helm(sys.argv[2], sys.argv[3], engine_url=sys.argv[4], rpc_url=sys.argv[5]); print(json.dumps(h.trade('ETH', 'USDG', '0.01', 'Grid step: selling a sliver into strength.'), default=str))", join(ROOT, "packages", "python"), account, k.agent3, ENGINE, RPC], { encoding: "utf8", timeout: 600_000 });
    const pr = JSON.parse(out.trim().split("\n").pop()!);
    check("Python: helm-agent trades inside the rules", pr.status === "done", JSON.stringify(pr).slice(0, 160));
  }

  // 9. over the limit: queued on chain, pushed to the owner's phone, approved, run
  const sub = { endpoint: "https://push.example.invalid/rehearsal-device-0001", keys: { p256dh: "BNcR", auth: "tBHI" } };
  const message = "Helm approvals on this device\naccount " + account + "\ndevice " + sub.endpoint.slice(-24);
  await app.push.subscribe({ account, subscription: sub, signature: await acct.owner.signMessage({ message }) });
  await rpc("evm_increaseTime", ["0x3d"]);
  await rpc("anvil_mine", ["0x1"]);
  const big = await sdk.trade({ tokenIn: "ETH", tokenOut: "USDG", amount: "0.3", reason: "Strong conviction: cutting most of the ETH ahead of the macro print." });
  check("a trade over the per trade limit is queued, not run", big.status === "queued", big.status);
  await waitFor("the approval push", () => pushes.length > 0);
  check("the owner's phone got the approval push", pushes.length === 1, JSON.parse(pushes[0]!).body);
  const qid = big.status === "queued" ? big.queueId : 1n;
  const q2 = await sdk.quote({ tokenIn: "ETH", tokenOut: "USDG", amount: "0.3" });
  const before = await read<bigint>(USDG, ERC20_ABI, "balanceOf", [account]);
  await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "approveQueued", args: [qid, (q2.best!.out * 995n) / 1000n] }));
  const after = await read<bigint>(USDG, ERC20_ABI, "balanceOf", [account]);
  check("the owner approves and the queued trade runs", after > before, "+" + (after - before).toString() + " USDG units");

  // 10. a fake stock token is refused, by the contract and before gas by the SDK
  const mockArt = JSON.parse(readFileSync(join(CONTRACTS, "out", "Mocks.sol", "MockToken.json"), "utf8")) as { bytecode: { object: Hex } };
  const { encodeAbiParameters, getContractAddress } = await import("viem");
  const ctor = encodeAbiParameters([{ type: "string" }, { type: "string" }, { type: "uint8" }], ["Tesla", "TSLA", 18]);
  const nonce = await pub.getTransactionCount({ address: acct.trader.address });
  const dh = await wallet(k.trader).sendTransaction({ data: (mockArt.bytecode.object + ctor.slice(2)) as Hex, chain: robinhoodChain, gas: 3_000_000n } as never);
  await pub.waitForTransactionReceipt({ hash: dh });
  const fake = getContractAddress({ from: acct.trader.address, nonce: BigInt(nonce) });
  let refused = false;
  try {
    await pub.simulateContract({ address: account, abi: HelmAccountAbi, functionName: "setToken", args: [fake, true], account: acct.owner.address });
  } catch (e) {
    refused = /FakeToken/.test(String((e as Error).message));
  }
  check("a token copying TSLA's symbol cannot be listed (FakeToken)", refused, fake);
  const [code] = (await read<readonly [number, bigint]>(account, HelmAccountAbi, "check", [acct.agent.address, { tokenIn: USDG, tokenOut: fake, amountIn: 1_000_000n, minOut: 1n, route: { venue: 0, pool: NATIVE, data: "0x" }, reason: ("0x" + "0".repeat(64)) as Hex, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) }])) as readonly [number, bigint];
  check("and an agent cannot buy it (the account's own check says FakeToken)", Number(code) === 7, "code " + code);

  // 11. the auto freeze: more trades in the window than the rules allow
  const fast = { ...PRESETS.normal, fastTrades: 1, minGapSeconds: 0 };
  await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "setRules", args: [fast] }));
  await rpc("evm_increaseTime", ["0x258"]);
  await rpc("anvil_mine", ["0x1"]);
  await sdk.trade({ tokenIn: "ETH", tokenOut: "USDG", amount: "0.01", reason: "Scaling out in small steps." });
  await sdk.trade({ tokenIn: "ETH", tokenOut: "USDG", amount: "0.01", reason: "Scaling out in small steps, again." });
  const frozen = await read<boolean>(account, HelmAccountAbi, "frozen");
  const why = await read<number>(account, HelmAccountAbi, "frozenReason");
  check("trading too fast freezes the account by itself", frozen && Number(why) === 4, "reason " + why);
  const blocked = await sdk.trade({ tokenIn: "ETH", tokenOut: "USDG", amount: "0.01", reason: "One more." });
  check("a frozen account refuses the agent before any gas is spent", blocked.status === "refused", blocked.status === "refused" ? blocked.code : blocked.status);

  // 12. the emergency withdraw returns everything to the owner, frozen as it is
  const ownerEth = await pub.getBalance({ address: acct.owner.address });
  const held = (await read<string[]>(account, HelmAccountAbi, "held")) as `0x${string}`[];
  await send(k.owner, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "emergencyWithdraw", args: [[USDG, WETH, ...held]] }));
  const left = await Promise.all([pub.getBalance({ address: account }), read<bigint>(USDG, ERC20_ABI, "balanceOf", [account]), read<bigint>(WETH, ERC20_ABI, "balanceOf", [account])]);
  check("the emergency withdraw empties the account into the owner's wallet", left.every((x) => x === 0n) && (await pub.getBalance({ address: acct.owner.address })) > ownerEth, "owner USDG " + (await read<bigint>(USDG, ERC20_ABI, "balanceOf", [acct.owner.address])).toString());

  // ---------------- Part B ----------------
  const local = existsSync(join(ROOT, "config", "local.json"));
  if (!local) check("token rehearsal needs config/local.json", false);
  else {
    await rpc("anvil_impersonateAccount", [acct.setter.address]);
    forge(["script/Token.s.sol:Token", "--sig", "deploy()"], acct.setter.address, { OUT: "rehearsal", PAYEE: acct.payee.address });
    const a2 = parseEnvFile(readFileSync(envFile, "utf8"));
    const pot = a2.HELM_BURN_POT!.toLowerCase() as `0x${string}`;
    const splitter = a2.HELM_SPLITTER!.toLowerCase() as `0x${string}`;
    check("the setter deploys the burn pot and the splitter before the launch", !!pot && !!splitter, "pot " + pot + ", splitter " + splitter);
    // a launch wallet that is neither the setter nor the payee
    const fee = await read<bigint>(PONS, LAUNCH_ABI, "launchFee");
    const params = { name: "Helm", symbol: "HELM", logo: "https://example.invalid/helm.png", description: "rehearsal", socials: { twitter: "", telegram: "", discord: "", website: "", farcaster: "" }, creatorFeeRecipient: splitter, creatorTaxBps: 300, buybackEnabled: false, expectedEconomics: ("0x" + "0".repeat(64)) as Hex, salt: ("0x" + "42".repeat(32)) as Hex };
    const sim = await pub.simulateContract({ address: PONS, abi: LAUNCH_ABI, functionName: "launchToken", args: [params, 0n, NATIVE, []], value: fee, account: acct.launcher.address });
    const [token, curve] = sim.result as readonly [`0x${string}`, `0x${string}`];
    await send(k.launcher, PONS, encodeFunctionData({ abi: LAUNCH_ABI, functionName: "launchToken", args: [params, 0n, NATIVE, []] }), fee);
    await send(k.setter, pot, encodeFunctionData({ abi: HelmBurnPotAbi, functionName: "setToken", args: [token] }));
    check("a different launch wallet launches $HELM and the pot accepts it", ((await read<string>(pot, HelmBurnPotAbi, "token")) as string).toLowerCase() === token.toLowerCase(), token);
    await rpc("evm_increaseTime", ["0x78"]);
    await rpc("anvil_mine", ["0x1"]);
    await send(k.trader, curve, encodeFunctionData({ abi: CURVE_ABI, functionName: "buy", args: [parseEther("3"), 0n, acct.trader.address] }), parseEther("3"));
    // the engine's keeper, sending to the fork only, sweeps and burns
    process.env.HELM_SPLITTER = splitter;
    process.env.HELM_BURN_POT = pot;
    process.env.HELM_TOKEN = token;
    const cfg2 = loadConfig(process.env);
    const app2 = new App(db, engineClient, cfg2, { urls: [RPC] });
    const supply = await read<bigint>(token, ERC20_ABI, "totalSupply");
    const r1 = await app2.keeper.tick();
    check("the keeper sweeps the fees into the splitter and divides them", r1.some((r) => r.job === "sweep" && r.outcome === "sent"), r1.map((r) => r.job + ":" + r.outcome).join(", "));
    await rpc("evm_increaseTime", ["0x" + (31 * 60).toString(16)]);
    await rpc("anvil_mine", ["0x1"]);
    const r2 = await app2.keeper.tick();
    const supply2 = await read<bigint>(token, ERC20_ABI, "totalSupply");
    check("the keeper burns: $HELM's total supply falls", r2.some((r) => r.job === "burn" && r.outcome === "sent") && supply2 < supply, (supply - supply2).toString() + " burned");
    app2.stop();
  }

  // ---------------- for the site: a showcase account ----------------
  if (KEEP) await showcase({ pub, rpc, send, read, k, acct, factory, engine: ENGINE, db });

  writeFileSync(join(OUT_DIR, "report.json"), JSON.stringify({ at: new Date().toISOString(), factory, checks }, null, 2));
  const failed = checks.filter((c) => !c.ok);
  console.log("\n" + (checks.length - failed.length) + " of " + checks.length + " checks passed" + (failed.length ? "; failed: " + failed.map((f) => f.name).join("; ") : ""));
  if (KEEP) {
    console.log("\nkept running: fork " + RPC + ", engine " + ENGINE + ". Ctrl-C stops everything.");
    await new Promise(() => {});
  }
  app.stop();
  server.close();
  db.close();
  stopAll();
  await sleep(1500);
  cleanAnvil();
  process.exit(failed.length ? 1 : 0);
}

/** A second account the way a real owner would run one, for the site to show: two agents, a few days of trades with
 *  reasons, one trade waiting for approval. Only with --keep. */
async function showcase(x: { pub: PublicClient; rpc: (m: string, p?: unknown[]) => Promise<unknown>; send: (pk: Hex, to: `0x${string}`, data: Hex, value?: bigint) => Promise<unknown>; read: <T>(a: `0x${string}`, abi: unknown, f: string, args?: unknown[]) => Promise<T>; k: Record<string, Hex>; acct: Record<string, ReturnType<typeof privateKeyToAccount>>; factory: `0x${string}`; engine: string; db: ReturnType<typeof openDb> }) {
  const salt = ("0x" + "22".repeat(32)) as Hex;
  const rules = { ...PRESETS.normal, maxSlippageBps: 250, startMinute: 0, endMinute: 0, minGapSeconds: 30 };
  const account = ((await x.read<string>(x.factory, HelmFactoryAbi, "predict", [x.acct.owner2!.address, salt])) as string).toLowerCase() as `0x${string}`;
  await x.send(x.k.owner2!, x.factory, encodeFunctionData({ abi: HelmFactoryAbi, functionName: "createAccount", args: [salt, rules, x.acct.guardian!.address, NATIVE, 0n] }), parseEther("2.4"));
  const agentCfg = (label: string, perTrade: bigint, days: number) => ({ perTradeUsd: perTrade, perDayUsd: perTrade * 4n, perWeekUsd: perTrade * 16n, expiresAt: BigInt(Math.floor(Date.now() / 1000) + days * 86_400), allTokens: true, label: labelToBytes32(label) });
  await x.send(x.k.owner2!, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "addAgent", args: [x.acct.claude!.address, agentCfg("Claude", 250_000_000n, 30), []] }), parseEther("0.002"));
  await x.send(x.k.owner2!, account, encodeFunctionData({ abi: HelmAccountAbi, functionName: "addAgent", args: [x.acct.chatgpt!.address, agentCfg("ChatGPT", 200_000_000n, 14), []] }), parseEther("0.002"));
  const claude = new HelmClient({ account, agentKey: x.k.claude!, rpcUrl: RPC, engineUrl: x.engine, receiptTimeoutMs: 900_000 });
  const gpt = new HelmClient({ account, agentKey: x.k.chatgpt!, rpcUrl: RPC, engineUrl: x.engine, receiptTimeoutMs: 900_000 });
  const step = async () => {
    await x.rpc("evm_increaseTime", ["0x" + (47 * 60).toString(16)]);
    await x.rpc("anvil_mine", ["0x1"]);
  };
  // the busiest real pools only (ETH and USDG, NVDA and USDG): a thin pool can take a fork many minutes per swap
  const plan: [HelmClient, string, string, string, string][] = [
    [claude, "ETH", "USDG", "0.12", "Moving part of the ETH into USDG so there is dry powder for stock entries this week."],
    [gpt, "USDG", "NVDA", "120", "NVDA is the core holding. Weekly rebalance back to its target weight."],
    [claude, "USDG", "NVDA", "90", "NVDA pulled back to its 20 day average on light volume. Starting a small position."],
    [gpt, "ETH", "USDG", "0.06", "Delivery numbers beat the estimate elsewhere in the sector. Raising cash for an add after the call."],
    [claude, "NVDA", "USDG", "0.2", "Trimming into strength. The position was above its weight after the bounce."],
    [gpt, "USDG", "ETH", "40", "ETH held its weekly support three times. Small add back toward the target."],
  ];
  for (const [c, a, b, amt, why] of plan) {
    await step();
    try {
      const r = await c.trade({ tokenIn: a, tokenOut: b, amount: amt, reason: why });
      console.log("showcase: " + a + " to " + b + ": " + r.status + (r.status === "refused" ? " (" + r.code + ")" : ""));
    } catch (e) {
      console.log("showcase: " + a + " to " + b + " did not go through: " + String((e as Error).message).slice(0, 120));
    }
  }
  await step();
  try {
    const q = await gpt.trade({ tokenIn: "USDG", tokenOut: "NVDA", amount: "260", reason: "Earnings in two days and the setup is clean. Asking for a bigger size than my limit." });
    console.log("showcase: over the limit, " + q.status);
  } catch (e) {
    console.log("showcase: the queued trade did not go through: " + String((e as Error).message).slice(0, 120));
  }
  writeFileSync(join(OUT_DIR, "showcase.json"), JSON.stringify({ account, owner: x.acct.owner2!.address }, null, 2));
  console.log("showcase account " + account);
}

function cleanAnvil() {
  // every fork run leaves its state here; clear it once no anvil is running
  try {
    execFileSync("pgrep", ["-f", "anvil"], { stdio: "pipe" });
    return;
  } catch {}
  const dir = join(homedir(), ".foundry", "anvil", "tmp");
  if (existsSync(dir)) for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true });
}

main().catch(async (e) => {
  console.error(e);
  writeFileSync(join(OUT_DIR, "report.json"), JSON.stringify({ at: new Date().toISOString(), error: String(e), checks }, null, 2));
  stopAll();
  await sleep(1500);
  cleanAnvil();
  process.exit(1);
});
