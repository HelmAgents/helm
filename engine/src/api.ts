// The engine's API: plain node:http, JSON, CORS open (every number here is public chain data). Reads answer from the
// database and memory, account summaries from the chain with a short cache. The writes: an agent's reason, a browser
// turning approval pushes on or off, and an owner's signed change to their account's Autopilot. None of them moves
// money by itself; Autopilot trades only inside the account's on-chain rules, like any agent.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { PublicClient } from "viem";
import { HelmAccountAbi, ERC20_ABI, KNOWN_TOKENS, NATIVE, WETH, USDG, bytes32ToLabel, explain, quoteAll, readPrices, priceFor, PRESETS, type Rules, type PresetName, lookalikeOf, contractSaysFake, parseUnits } from "@helmprotocol/sdk";
import { json } from "./db.js";
import type { App } from "./app.js";
import { acceptReason, ReasonError, queueRows, tradeRows } from "./reasons.js";
import { accountAlerts } from "./alerts.js";
import { holdLines } from "./history.js";
import { publicStats } from "./stats.js";
import { AutopilotError } from "./autopilot/index.js";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Handler = (req: IncomingMessage, url: URL, params: string[], body: unknown) => unknown | Promise<unknown>;
interface Route {
  method: "GET" | "POST";
  path: RegExp;
  handler: Handler;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export function address(s: string | null | undefined): string {
  if (!s || !ADDRESS.test(s)) throw new HttpError(400, "not an address");
  return s.toLowerCase();
}
function int(url: URL, name: string, dflt: number, min: number, max: number): number {
  const v = url.searchParams.get(name);
  if (v === null || v === "") return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} must be a whole number from ${min} to ${max}`);
  return n;
}

function resolveToken(t: string): { address: `0x${string}`; symbol: string; decimals: number } | null {
  const s = t.trim();
  if (s.toUpperCase() === "ETH" || s.toLowerCase() === NATIVE) return { address: NATIVE, symbol: "ETH", decimals: 18 };
  const k = KNOWN_TOKENS.find((x) => x.symbol === s.toUpperCase() || x.token === s.toLowerCase());
  return k ? { address: k.token, symbol: k.symbol, decimals: k.decimals } : null;
}

/** A Helm account read from the chain: who owns it, its rules, what it holds and its agents. Cached for 15 seconds. */
export async function readAccount(app: App, client: PublicClient, account: string) {
  const a = account as `0x${string}`;
  const call = (functionName: string, args: unknown[] = []) => ({ address: a, abi: HelmAccountAbi, functionName, args }) as never;
  const r = (await client.multicall({ contracts: [call("owner"), call("guardian"), call("frozen"), call("frozenReason"), call("rules"), call("value"), call("ethBalance"), call("held"), call("agentList"), call("daySpent"), call("dayIndex"), call("weekSpent"), call("weekIndex"), call("queueCount")], allowFailure: true })) as { status: string; result?: any }[];
  if (r[0]!.status !== "success") throw new HttpError(404, "not a Helm account");
  const held = ((r[7]!.result ?? []) as string[]).map((x) => x.toLowerCase());
  const tokens = [...new Set([USDG.token, ...held])].filter((t) => t !== WETH.token);
  const bal = (await client.multicall({ contracts: tokens.map((t) => ({ address: t as `0x${string}`, abi: ERC20_ABI, functionName: "balanceOf", args: [a] })), allowFailure: true })) as { status: string; result?: bigint }[];
  const keys = ((r[8]!.result ?? []) as string[]).map((x) => x.toLowerCase());
  const st = (await client.multicall({ contracts: keys.map((k) => call("agent", [k])), allowFailure: true })) as { status: string; result?: any }[];
  const perf = new Map(app.performance.agents(account).map((s) => [s.agent, s]));
  const balances = [
    { token: NATIVE, symbol: "ETH", decimals: 18, balance: String(r[6]!.result ?? 0n), usd: app.prices.usd(NATIVE, BigInt(r[6]!.result ?? 0n))?.toString() ?? null },
    ...tokens.map((t, i) => {
      const b = (bal[i]!.result ?? 0n) as bigint;
      return { token: t, symbol: app.prices.symbol(t), decimals: app.prices.decimals(t) ?? 18, balance: b.toString(), usd: app.prices.usd(t, b)?.toString() ?? null };
    }),
  ].filter((b) => b.balance !== "0");
  return {
    account,
    owner: String(r[0]!.result).toLowerCase(),
    guardian: /^0x0+$/.test(String(r[1]!.result)) ? null : String(r[1]!.result).toLowerCase(),
    frozen: Boolean(r[2]!.result),
    frozenReason: Number(r[3]!.result ?? 0),
    rules: r[4]!.result,
    valueUsd: String(r[5]!.result ?? 0n),
    balances,
    spent: { day: String(r[9]!.result), dayIndex: String(r[10]!.result), week: String(r[11]!.result), weekIndex: String(r[12]!.result) },
    queueCount: Number(r[13]!.result ?? 0),
    agents: keys.map((k, i) => {
      const s = st[i]!.result;
      return {
        key: k,
        label: s ? bytes32ToLabel(s.cfg.label) : "Agent",
        active: !!s?.active,
        config: s?.cfg ?? null,
        lastTradeAt: Number(s?.lastTradeAt ?? 0),
        daySpent: String(s?.daySpent ?? 0n),
        dayIndex: String(s?.dayIndex ?? 0n),
        weekSpent: String(s?.weekSpent ?? 0n),
        weekIndex: String(s?.weekIndex ?? 0n),
        performance: perf.get(k) ?? null,
      };
    }),
    indexed: !!app.db.prepare("SELECT 1 FROM accounts WHERE address = ?").get(account),
    readAt: Math.floor(Date.now() / 1000),
  };
}

export function routes(app: App): Route[] {
  const cache = new Map<string, { at: number; body: unknown }>();
  const cached = async (key: string, ms: number, fn: () => Promise<unknown>) => {
    const c = cache.get(key);
    if (c && Date.now() - c.at < ms) return c.body;
    const body = await fn();
    cache.set(key, { at: Date.now(), body });
    if (cache.size > 2000) cache.clear();
    return body;
  };
  const c = app.client;
  return [
    { method: "GET", path: /^\/api\/status$/, handler: () => app.status() },
    { method: "GET", path: /^\/api\/deployment$/, handler: () => ({ deployed: !!app.cfg.contracts.factory, ...app.cfg.contracts, startBlock: app.cfg.startBlock.toString() }) },
    { method: "GET", path: /^\/api\/prices$/, handler: () => ({ at: app.prices.last, prices: app.prices.all() }) },
    { method: "GET", path: /^\/api\/tokens$/, handler: () => ({ tokens: KNOWN_TOKENS.map((k) => ({ ...k, price: app.prices.price(k.token)?.toString() ?? null })) }) },
    { method: "GET", path: /^\/api\/feed$/, handler: (_r, url) => ({ trades: tradeRows(app.db, app.prices, { limit: int(url, "limit", 50, 1, 500), before: int(url, "before", 0, 0, 2 ** 40) || undefined }) }) },
    { method: "GET", path: /^\/api\/accounts$/, handler: (_r, url) => ({ accounts: app.db.prepare("SELECT address, owner, preset, created_at AS createdAt, frozen FROM accounts WHERE owner = ? ORDER BY created_block").all(address(url.searchParams.get("owner"))) }) },
    { method: "GET", path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})$/, handler: (_r, _u, [a]) => cached(`acct:${a!.toLowerCase()}`, 15_000, () => readAccount(app, c, address(a))) },
    { method: "GET", path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})\/trades$/, handler: (_r, url, [a]) => ({ trades: tradeRows(app.db, app.prices, { account: address(a), limit: int(url, "limit", 50, 1, 500) }) }) },
    { method: "GET", path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})\/queue$/, handler: (_r, _u, [a]) => ({ queue: queueRows(app.db, app.prices, address(a), app.chainNow()), now: app.chainNow() }) },
    { method: "GET", path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})\/alerts$/, handler: (_r, _u, [a]) => ({ alerts: accountAlerts(app.db, address(a), app.chainNow()) }) },
    { method: "GET", path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})\/agents$/, handler: (_r, _u, [a]) => ({ agents: app.performance.agents(address(a)) }) },
    { method: "GET", path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})\/series$/, handler: (_r, url, [a]) => app.performance.series(address(a), int(url, "days", 30, 1, 365), app.chainNow()) },
    { method: "GET", path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})\/events$/, handler: (_r, url, [a]) => ({ events: app.db.prepare("SELECT block, time, name, args, tx FROM events WHERE account = ? ORDER BY block DESC, log_index DESC LIMIT ?").all(address(a), int(url, "limit", 100, 1, 1000)) }) },
    // Autopilot: reads are public; the one write takes a change signed by the account's owner (src/autopilot/auth.ts)
    { method: "GET", path: /^\/api\/autopilot$/, handler: () => app.autopilot.info() },
    { method: "GET", path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})\/autopilot$/, handler: (_r, _u, [a]) => cached(`ap:${a!.toLowerCase()}`, 2_000, () => app.autopilot.view(address(a))) },
    { method: "GET", path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})\/autopilot\/runs$/, handler: (_r, url, [a]) => ({ runs: app.autopilot.runs(address(a), int(url, "limit", 50, 1, 200), app.chainNow()), now: app.chainNow() }) },
    {
      method: "POST",
      path: /^\/api\/accounts\/(0x[0-9a-fA-F]{40})\/autopilot$/,
      handler: async (_r, _u, [a], body) => {
        try {
          const out = await app.autopilot.write(address(a), body);
          cache.delete(`ap:${a!.toLowerCase()}`);
          return out;
        } catch (e) {
          if (e instanceof AutopilotError) throw new HttpError(e.status, e.message);
          throw e;
        }
      },
    },
    { method: "GET", path: /^\/api\/stats$/, handler: () => cached("stats", 15_000, async () => publicStats(app.db)) },
    { method: "GET", path: /^\/api\/holds$/, handler: (_r, url) => ({ holds: holdLines(app.db, int(url, "days", 30, 1, 90)) }) },
    { method: "GET", path: /^\/api\/compare$/, handler: () => ({ makers: app.performance.makers(), agents: app.performance.agents().slice(0, 50) }) },
    { method: "GET", path: /^\/api\/token$/, handler: () => ({ deployed: !!app.cfg.contracts.burnPot, splitter: app.cfg.contracts.splitter, burnPot: app.cfg.contracts.burnPot, token: app.keeper.lastToken, keeper: app.keeper.recent(20) }) },
    {
      method: "GET",
      path: /^\/api\/quote$/,
      handler: async (_r, url) => {
        const tin = resolveToken(url.searchParams.get("tokenIn") ?? "");
        const tout = resolveToken(url.searchParams.get("tokenOut") ?? "");
        if (!tin || !tout) throw new HttpError(400, "tokenIn and tokenOut: ETH, USDG or a stock symbol");
        const amount = parseUnits(url.searchParams.get("amount") ?? "0", tin.decimals);
        if (amount <= 0n) throw new HttpError(400, "amount must be above zero");
        return cached(`quote:${tin.address}:${tout.address}:${amount}`, 20_000, async () => {
          const [routes, prices] = await Promise.all([quoteAll(c, tin.address, tout.address, amount), readPrices(c)]);
          return { tokenIn: tin, tokenOut: tout, amountIn: amount.toString(), routes: routes.map((x) => ({ label: x.label, venue: x.route.venue, pool: x.route.pool, data: x.route.data, out: x.out?.toString() ?? null })), priceIn: priceFor(prices, tin.address)?.price.toString() ?? null, priceOut: priceFor(prices, tout.address)?.price.toString() ?? null };
        });
      },
    },
    {
      method: "POST",
      path: /^\/api\/practice\/check$/,
      handler: async (_r, _u, _p, body) => practice(app, c, body),
    },
    {
      method: "POST",
      path: /^\/api\/reasons$/,
      handler: async (_r, _u, _p, body) => {
        try {
          return await acceptReason(app.db, c, body);
        } catch (e) {
          if (e instanceof ReasonError) throw new HttpError(e.status, e.message);
          throw e;
        }
      },
    },
    { method: "GET", path: /^\/api\/push\/key$/, handler: () => ({ publicKey: app.push.publicKey }) },
    {
      method: "POST",
      path: /^\/api\/push\/subscribe$/,
      handler: async (_r, _u, _p, body) => {
        try {
          return await app.push.subscribe(body);
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
      },
    },
    { method: "POST", path: /^\/api\/push\/unsubscribe$/, handler: (_r, _u, _p, body) => app.push.unsubscribe(String((body as { endpoint?: string })?.endpoint ?? "")) },
    {
      method: "GET",
      path: /^\/api\/check-token$/,
      handler: async (_r, url) => {
        const t = address(url.searchParams.get("token"));
        const [symbol, name] = await Promise.all([
          c.readContract({ address: t as `0x${string}`, abi: ERC20_ABI, functionName: "symbol" }).catch(() => "") as Promise<string>,
          c.readContract({ address: t as `0x${string}`, abi: ERC20_ABI, functionName: "name" }).catch(() => "") as Promise<string>,
        ]);
        const hit = lookalikeOf({ token: t, symbol, name });
        return { token: t, symbol, name, fakeOnChain: contractSaysFake(t, symbol), lookalike: hit };
      },
    },
  ];
}

/** Practice mode: a trade on real prices and real pools against a rule set, with play balances kept by the visitor. No
 *  wallet, no chain write. Returns what the account contract would say and every rule line. */
async function practice(app: App, c: PublicClient, body: unknown) {
  const b = body as { preset?: PresetName; rules?: Partial<Rules>; tokenIn?: string; tokenOut?: string; amount?: string; spentToday?: string; spentWeek?: string; lastTradeAt?: number; frozen?: boolean; now?: number };
  const tin = resolveToken(b?.tokenIn ?? "");
  let tout = resolveToken(b?.tokenOut ?? "");
  // a symbol that copies a stock token's: practice shows what the contract does with it (refuses it)
  let fake = false;
  if (!tout && typeof b?.tokenOut === "string" && /^[A-Za-z0-9.$ -]{1,16}$/.test(b.tokenOut) && contractSaysFake("0x000000000000000000000000000000000000fa4e", b.tokenOut)) {
    fake = true;
    tout = { address: "0x000000000000000000000000000000000000fa4e", symbol: b.tokenOut, decimals: 18 };
  }
  if (!tin || !tout || tin.address === tout.address) throw new HttpError(400, "pick two different tokens: ETH, USDG or a stock symbol");
  const amount = parseUnits(String(b.amount ?? "0"), tin.decimals);
  if (amount <= 0n) throw new HttpError(400, "amount must be above zero");
  const base = PRESETS[b.preset ?? "normal"] ?? PRESETS.normal;
  const rules: Rules = { ...base, ...(b.rules ?? {}) } as Rules;
  for (const k of ["perTradeUsd", "perDayUsd", "perWeekUsd"] as const) rules[k] = BigInt(rules[k] as unknown as string);
  const [routes, prices] = await Promise.all([fake ? Promise.resolve([]) : quoteAll(c, tin.address, tout.address, amount), readPrices(c)]);
  const best = routes.find((r) => r.out && r.out > 0n) ?? null;
  const pIn = priceFor(prices, tin.address);
  const pOut = fake ? null : priceFor(prices, tout.address);
  const now = b.now ?? Math.floor(Date.now() / 1000);
  const minOut = best?.out ? (best.out * 9_990n) / 10_000n : fake ? 1n : 0n;
  const d = BigInt(Math.floor(now / 86_400));
  const w = (d + 3n) / 7n;
  const r = explain(
    {
      now,
      frozen: !!b.frozen,
      agent: { active: true, cfg: { perTradeUsd: rules.perTradeUsd, perDayUsd: rules.perDayUsd, perWeekUsd: rules.perWeekUsd, expiresAt: 0n, allTokens: true, label: "0x" }, lastTradeAt: Number(b.lastTradeAt ?? 0), daySpent: BigInt(b.spentToday ?? "0"), dayIndex: d, weekSpent: BigInt(b.spentWeek ?? "0"), weekIndex: w },
      account: { daySpent: BigInt(b.spentToday ?? "0"), dayIndex: d, weekSpent: BigInt(b.spentWeek ?? "0"), weekIndex: w },
      rules,
    },
    {
      amountIn: amount,
      minOut,
      deadline: now + 600,
      tokensAllowed: true,
      fake,
      priceIn: pIn ? { price: pIn.price, decimals: tin.decimals } : null,
      priceOut: pOut ? { price: pOut.price, decimals: tout.decimals } : null,
    },
  );
  return {
    tokenIn: tin,
    tokenOut: tout,
    amountIn: amount.toString(),
    out: best?.out?.toString() ?? null,
    route: best?.label ?? null,
    routes: routes.map((x) => ({ label: x.label, out: x.out?.toString() ?? null })),
    priceIn: pIn?.price.toString() ?? null,
    priceOut: pOut?.price.toString() ?? null,
    usd: r.usd.toString(),
    code: r.code,
    lines: r.lines,
    at: now,
  };
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  if (req.method !== "POST") return null;
  const parts: Buffer[] = [];
  let size = 0;
  for await (const ch of req) {
    size += (ch as Buffer).length;
    if (size > 64 * 1024) throw new HttpError(413, "body too large");
    parts.push(ch as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8") || "null");
  } catch {
    throw new HttpError(400, "body is not JSON");
  }
}

/** Phase 59: the public API is open, so each client address gets a bucket: 10 requests a second, bursts of 60. The
 *  site's own server (a private or loopback address) is never limited; the visitor behind it is, by the address the
 *  site passes on. */
export class Limiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    private rate = 10,
    private burst = 60,
  ) {}
  static isPrivate(ip: string): boolean {
    return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|::ffff:127\.|::ffff:10\.|::ffff:192\.168\.|fd|fc)/i.test(ip);
  }
  take(ip: string, now = Date.now()): boolean {
    if (!ip || Limiter.isPrivate(ip)) return true;
    const b = this.buckets.get(ip) ?? { tokens: this.burst, at: now };
    b.tokens = Math.min(this.burst, b.tokens + ((now - b.at) / 1000) * this.rate);
    b.at = now;
    if (b.tokens < 1) {
      this.buckets.set(ip, b);
      return false;
    }
    b.tokens -= 1;
    this.buckets.set(ip, b);
    if (this.buckets.size > 50_000) this.buckets.clear();
    return true;
  }
}

export function clientIp(req: IncomingMessage): string {
  const sock = req.socket.remoteAddress ?? "";
  const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim();
  // only a private hop (the site, a load balancer) may say who it is passing on
  return Limiter.isPrivate(sock) && fwd ? fwd : sock;
}

export function serve(app: App, port: number, host: string) {
  const list = routes(app);
  const limiter = new Limiter();
  const server = createServer(async (req, res: ServerResponse) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("x-content-type-options", "nosniff");
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname.startsWith("/api/") && url.pathname !== "/api/stream" && !limiter.take(clientIp(req))) {
      res.writeHead(429, { "content-type": "application/json", "retry-after": "2" });
      return res.end(json({ error: "too many requests, slow down" }));
    }
    if (url.pathname === "/api" || url.pathname === "/api/") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(json({ name: "helm engine", docs: "https://helmprotocol.fun/docs/api", routes: list.map((r) => r.method + " " + r.path.source.replace(/\\\//g, "/").replace(/^\^|\$$/g, "")) }));
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" });
      return res.end();
    }
    if (url.pathname === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(json({ ok: true, head: Number(app.head) }));
    }
    if (url.pathname === "/api/stream") return app.feed.attach(res);
    for (const r of list) {
      if (r.method !== req.method) continue;
      const m = url.pathname.match(r.path);
      if (!m) continue;
      try {
        const body = await readBody(req);
        const out = await r.handler(req, url, m.slice(1), body);
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(json(out));
      } catch (e) {
        const status = e instanceof HttpError ? e.status : 500;
        if (status === 500) console.error(`[api] ${url.pathname}: ${(e as Error).message}`);
        res.writeHead(status, { "content-type": "application/json" });
        return res.end(json({ error: e instanceof HttpError ? e.message : "internal error" }));
      }
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(json({ error: "not found" }));
  });
  server.listen(port, host);
  return server;
}
