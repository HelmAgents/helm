// The Helm MCP server: an AI agent trades through a Helm account with these tools, and the account's contract enforces
// the owner's rules on every trade. The agent key it holds can only ask the account for a swap; it can never withdraw,
// change a rule or approve its own trade. Every swap carries a reason, stored with the trade.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HelmClient, CODES, formatUnits, type Rules } from "@helmprotocol/sdk";

export interface ServerOptions {
  account?: string;
  agentKey?: string;
  engineUrl?: string;
  rpcUrl?: string;
  /** an already built client (tests) */
  client?: Pick<HelmClient, "quote" | "trade" | "rules" | "budget" | "status" | "history" | "account">;
  fetch?: typeof fetch;
}

export const VERSION = "0.1.0";
export const DEFAULT_ENGINE = "https://helmprotocol.fun/api/engine";

const big = (_k: string, x: unknown) => (typeof x === "bigint" ? x.toString() : x);
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, big, 2) }] });
const fail = (m: string) => ({ content: [{ type: "text" as const, text: m }], isError: true });
const token = z.string().min(1).max(64).describe('a token: "ETH", "USDG", a stock symbol like "NVDA", or a token address');
const amount = z.string().regex(/^\d+(\.\d+)?$/).describe('the amount to spend, in the token\'s own units, as decimal text like "180" or "0.05"');
const usd = (v: bigint) => "$" + formatUnits(v, 6, 2);

export function rulesText(r: Rules) {
  const hh = (m: number) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].filter((_d, i) => (r.weekdays >> i) & 1);
  return {
    perTrade: usd(r.perTradeUsd),
    perDay: usd(r.perDayUsd),
    perWeek: usd(r.perWeekUsd),
    slippageCap: r.maxSlippageBps / 100 + "%",
    activeHoursUtc: r.startMinute === r.endMinute ? "all day" : hh(r.startMinute) + " to " + hh(r.endMinute),
    days: days.length === 7 ? "every day" : days.join(", "),
    secondsBetweenTrades: r.minGapSeconds,
    freezesOnLossOf: r.lossFreezeBps ? r.lossFreezeBps / 100 + "% in " + r.lossWindowSeconds / 3600 + " h" : "off",
    freezesWhenFasterThan: r.fastTrades ? r.fastTrades + " trades in " + r.fastWindowSeconds / 60 + " min" : "off",
    overALimit: r.approvalTtlSeconds ? "waits up to " + r.approvalTtlSeconds / 3600 + " h for the owner's approval" : "refused",
    stockTokens: r.allowStocks,
    launchpadTokens: r.allowPons,
  };
}

/** The Helm client the tools use, made on first use from the options or the environment. */
export function lazyClient(o: ServerOptions = {}) {
  const engineUrl = (o.engineUrl ?? process.env.HELM_ENGINE_URL ?? DEFAULT_ENGINE).replace(/\/+$/, "");
  const account = o.account ?? process.env.HELM_ACCOUNT;
  const agentKey = o.agentKey ?? process.env.HELM_AGENT_KEY;
  let helm = o.client ?? null;
  return {
    engineUrl,
    get: () => {
      if (helm) return helm;
      if (!account || !/^0x[0-9a-fA-F]{40}$/.test(account)) throw new Error("Set HELM_ACCOUNT to the Helm account this agent trades for.");
      helm = new HelmClient({ account: account as `0x${string}`, agentKey: agentKey && /^0x[0-9a-fA-F]{64}$/.test(agentKey) ? (agentKey as `0x${string}`) : undefined, engineUrl, rpcUrl: o.rpcUrl ?? process.env.HELM_RPC_URL });
      return helm;
    },
  };
}

export function createServer(o: ServerOptions = {}): McpServer {
  const lazy = lazyClient(o);
  const engineUrl = lazy.engineUrl;
  const doFetch = o.fetch ?? fetch;
  const client = lazy.get;
  const server = new McpServer({ name: "helm", version: VERSION }, { instructions: "You trade through a Helm account on Robinhood Chain. The account's contract enforces the owner's rules on every trade: limits per trade, day and week, a token list, a slippage cap, active hours. Check helm_budget and helm_quote before helm_swap, and give every swap a short, honest reason; the owner reads it. A trade over a limit waits for the owner's approval. You can never withdraw or change the rules." });
  const run = async (f: () => Promise<unknown>) => {
    try {
      return text(await f());
    } catch (e) {
      return fail((e as Error).message);
    }
  };

  server.registerTool(
    "helm_quote",
    { title: "Quote a swap", description: "Prices a swap on every route the account can use (Uniswap v2, v3, v4, the Pons launch curve), with the fair price from Chainlink, the minimum output inside the slippage cap, and what the account would say to the trade right now (runs, waits for approval, or refused and why). Nothing is sent.", inputSchema: { tokenIn: token, tokenOut: token, amount } },
    ({ tokenIn, tokenOut, amount }) =>
      run(async () => {
        const q = await client().quote({ tokenIn, tokenOut, amount });
        return {
          sell: amount + " " + q.tokenIn.symbol,
          buy: q.tokenOut.symbol,
          best: q.best ? { route: q.best.label, out: formatUnits(q.best.out, q.tokenOut.decimals, 8) + " " + q.tokenOut.symbol } : null,
          routes: q.routes.map((r) => ({ route: r.label, out: r.out === null ? null : formatUnits(r.out, q.tokenOut.decimals, 8) })),
          fairOut: q.fairOut === null ? null : formatUnits(q.fairOut, q.tokenOut.decimals, 8),
          minOut: q.minOut === null ? null : formatUnits(q.minOut, q.tokenOut.decimals, 8),
          dollarValue: usd(q.usd),
          account: q.check.text,
        };
      }),
  );

  server.registerTool(
    "helm_swap",
    { title: "Swap inside the rules", description: "Asks the account to swap, with your reason. The account checks every rule first. Comes back done (with the transaction), queued (over a limit: waiting for the owner's approval) or refused (with the rule that stopped it, before any gas is spent).", inputSchema: { tokenIn: token, tokenOut: token, amount, reason: z.string().min(3).max(500).describe("why you are making this trade, in a sentence or two; stored with the trade and shown to the owner") } },
    ({ tokenIn, tokenOut, amount, reason }) =>
      run(async () => {
        const r = await client().trade({ tokenIn, tokenOut, amount, reason });
        if (r.status === "done") return { status: "done", tx: r.tx, route: r.route, received: r.amountOut.toString(), reasonSaved: r.reasonSaved };
        if (r.status === "queued") return { status: "queued", tx: r.tx, queueId: r.queueId.toString(), note: r.text };
        return { status: "refused", rule: r.code, why: r.text };
      }),
  );

  server.registerTool("helm_rules", { title: "The rules", description: "The rules the account enforces on every trade.", inputSchema: {} }, () => run(async () => rulesText(await client().rules())));

  server.registerTool(
    "helm_budget",
    { title: "What is left", description: "Your own limit per trade and what is left of your day and week budgets (the lower of your limits and the account's), your expiry, and how soon you may trade again.", inputSchema: {} },
    () =>
      run(async () => {
        const b = await client().budget();
        const now = Math.floor(Date.now() / 1000);
        return {
          active: b.active,
          expires: b.expiresAt ? new Date(b.expiresAt * 1000).toISOString() : "never",
          perTrade: usd(b.perTradeUsd),
          leftToday: usd(b.dayLeftUsd < 0n ? 0n : b.dayLeftUsd),
          leftThisWeek: usd(b.weekLeftUsd < 0n ? 0n : b.weekLeftUsd),
          nextTradeInSeconds: Math.max(0, b.lastTradeAt + b.minGapSeconds - now),
        };
      }),
  );

  server.registerTool(
    "helm_status",
    { title: "Account status", description: "Whether the account is open or frozen (and why), its value, and what it holds.", inputSchema: {} },
    () =>
      run(async () => {
        const s = await client().status();
        return {
          frozen: s.frozen,
          frozenBecause: s.frozenReason || null,
          value: usd(s.valueUsd),
          eth: formatUnits(s.eth, 18, 6),
          holdings: s.balances.map((b) => ({ token: b.token.symbol, amount: formatUnits(b.balance, b.token.decimals, 6) })),
        };
      }),
  );

  server.registerTool(
    "helm_history",
    { title: "Trade history", description: "The account's latest trades with the reasons given.", inputSchema: { limit: z.number().int().min(1).max(100).optional() } },
    ({ limit }) =>
      run(async () => {
        const { trades } = await client().history(limit ?? 20);
        return trades.map((t) => ({ when: new Date(t.time * 1000).toISOString(), agent: t.agentLabel, sold: formatUnits(BigInt(t.amountIn), t.decimalsIn, 6) + " " + t.symbolIn, bought: formatUnits(BigInt(t.amountOut), t.decimalsOut, 6) + " " + t.symbolOut, value: usd(BigInt(t.usd)), reason: t.reason, tx: t.tx }));
      }),
  );

  server.registerTool(
    "helm_practice",
    { title: "Practice a swap", description: "The same swap on play money: real prices and pools, the full rule check line by line against a preset (careful, normal, degen). Nothing is sent and no account is needed.", inputSchema: { tokenIn: token, tokenOut: token, amount, preset: z.enum(["careful", "normal", "degen"]).optional() } },
    ({ tokenIn, tokenOut, amount, preset }) =>
      run(async () => {
        const r = await doFetch(engineUrl + "/api/practice/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tokenIn, tokenOut, amount, preset: preset ?? "normal" }) });
        const j = (await r.json()) as { error?: string; code: number; usd: string; out: string | null; route: string | null; tokenOut: { symbol: string; decimals: number }; lines: { rule: string; pass: boolean; detail: string }[] };
        if (!r.ok) throw new Error(j.error || "practice check failed");
        return {
          verdict: CODES[j.code as keyof typeof CODES]?.text ?? "stopped",
          dollarValue: usd(BigInt(j.usd)),
          wouldGet: j.out ? formatUnits(BigInt(j.out), j.tokenOut.decimals, 6) + " " + j.tokenOut.symbol + " through " + j.route : null,
          rules: j.lines.map((l) => (l.pass ? "pass: " : "FAIL: ") + l.rule + " (" + l.detail + ")"),
        };
      }),
  );

  return server;
}
