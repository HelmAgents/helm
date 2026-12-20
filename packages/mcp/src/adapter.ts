// Phase 57: other Robinhood Chain trading MCP servers, routed through a Helm account. helm-mcp starts the other server
// itself (`helm-mcp --wrap -- <its command>`), passes its read tools through unchanged, and takes over every tool that
// would trade: the call is read for the two tokens and the amount, and runs as a Helm swap with a reason, so the
// account's rules apply and the other server never touches a key or the money. The Helm tools come along too.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { z } from "zod";
import { createServer, lazyClient, type ServerOptions } from "./server.js";

/** Tool names that move money. */
export const TRADING = /(swap|trade|buy|sell|order|exchange|execute)/i;

const IN_KEYS = ["tokenIn", "token_in", "fromToken", "from_token", "sellToken", "sell_token", "inputToken", "input_token", "from", "sell", "inputMint", "src"];
const OUT_KEYS = ["tokenOut", "token_out", "toToken", "to_token", "buyToken", "buy_token", "outputToken", "output_token", "to", "buy", "outputMint", "dst"];
const AMOUNT_KEYS = ["amount", "amountIn", "amount_in", "sellAmount", "sell_amount", "inputAmount", "quantity", "qty", "size"];

const pick = (a: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) if (a[k] !== undefined && a[k] !== null && String(a[k]).trim() !== "") return String(a[k]).trim();
  return null;
};

/** The swap a trading tool call asks for, read from its arguments by the names such tools use. */
export function readTrade(args: Record<string, unknown>, toolName = ""): { tokenIn: string; tokenOut: string; amount: string } | null {
  let tokenIn = pick(args, IN_KEYS);
  let tokenOut = pick(args, OUT_KEYS);
  const amount = pick(args, AMOUNT_KEYS);
  // a "buy NVDA with 100 USDG" shaped tool: { symbol, side, amount, quote }
  const symbol = pick(args, ["symbol", "ticker", "token", "asset"]);
  const side = (pick(args, ["side", "direction", "action"]) ?? (/buy/i.test(toolName) ? "buy" : /sell/i.test(toolName) ? "sell" : "")).toLowerCase();
  const quote = pick(args, ["quote", "quoteToken", "currency", "with"]) ?? "USDG";
  if ((!tokenIn || !tokenOut) && symbol && side) {
    tokenIn = side === "buy" ? quote : symbol;
    tokenOut = side === "buy" ? symbol : quote;
  }
  if (!tokenIn || !tokenOut || !amount || !/^\d+(\.\d+)?$/.test(amount)) return null;
  return { tokenIn, tokenOut, amount };
}

export async function wrapServer(child: Pick<Client, "listTools" | "callTool">, o: ServerOptions = {}): Promise<McpServer> {
  const server = createServer(o);
  const helm = lazyClient(o);
  const { tools } = await child.listTools();
  for (const t of tools) {
    if (t.name.startsWith("helm_")) continue;
    if (TRADING.test(t.name)) {
      server.registerTool(
        t.name,
        {
          title: (t.title ?? t.name) + " (through Helm)",
          description: (t.description ?? "") + " Runs through your Helm account: the account's rules apply, and a reason is required.",
          inputSchema: { args: z.record(z.string(), z.unknown()).describe("the tool's own arguments (the two tokens and the amount)"), reason: z.string().min(3).max(500).describe("why you are making this trade") },
        },
        async ({ args, reason }) => {
          const trade = readTrade(args as Record<string, unknown>, t.name);
          if (!trade) return { content: [{ type: "text" as const, text: "Helm could not read the two tokens and the amount from these arguments. Use helm_swap with tokenIn, tokenOut and amount." }], isError: true };
          try {
            const r = (await helm.get().trade({ ...trade, reason })) as unknown as Record<string, unknown>;
            return { content: [{ type: "text" as const, text: JSON.stringify({ via: "helm", ...r }, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2) }] };
          } catch (e) {
            return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true };
          }
        },
      );
    } else {
      server.registerTool(t.name, { title: t.title ?? t.name, description: t.description ?? "", inputSchema: { args: z.record(z.string(), z.unknown()).optional() } }, async ({ args }) => {
        const r = await child.callTool({ name: t.name, arguments: (args ?? {}) as Record<string, unknown> });
        return r as never;
      });
    }
  }
  return server;
}
