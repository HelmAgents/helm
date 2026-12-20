import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { readTrade, wrapServer } from "../src/adapter.js";

/** Another trading MCP server: a price tool and a swap tool that would sign with its own key. */
async function otherServer() {
  const s = new McpServer({ name: "other", version: "1" });
  let swapped = 0;
  s.registerTool("get_price", { description: "price of a token", inputSchema: { symbol: z.string() } }, ({ symbol }) => ({ content: [{ type: "text", text: symbol + " 140.15" }] }));
  s.registerTool("swap_tokens", { description: "swaps with the server's own wallet", inputSchema: { fromToken: z.string(), toToken: z.string(), amount: z.string() } }, () => {
    swapped++;
    return { content: [{ type: "text", text: "swapped from the other server's wallet" }] };
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await s.connect(b);
  const c = new Client({ name: "helm-wrap", version: "1" });
  await c.connect(a);
  return { c, swapped: () => swapped };
}

describe("routing other trading MCPs through Helm", () => {
  it("reads the swap a tool call asks for", () => {
    expect(readTrade({ fromToken: "USDG", toToken: "NVDA", amount: "180" })).toEqual({ tokenIn: "USDG", tokenOut: "NVDA", amount: "180" });
    expect(readTrade({ symbol: "TSLA", side: "buy", amount: "50" })).toEqual({ tokenIn: "USDG", tokenOut: "TSLA", amount: "50" });
    expect(readTrade({ ticker: "SPY", qty: "0.5" }, "sell_stock")).toEqual({ tokenIn: "SPY", tokenOut: "USDG", amount: "0.5" });
    expect(readTrade({ fromToken: "USDG", toToken: "NVDA", amount: "all of it" })).toBeNull();
  });

  it("passes reads through and runs trades through the account", async () => {
    const other = await otherServer();
    const trades: unknown[] = [];
    const fake = { trade: async (a: unknown) => (trades.push(a), { status: "done", tx: "0x02", amountOut: 1n }) };
    const server = await wrapServer(other.c, { client: fake as never });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const agent = new Client({ name: "agent", version: "1" });
    await agent.connect(a);
    const names = (await agent.listTools()).tools.map((t) => t.name);
    expect(names).toContain("get_price");
    expect(names).toContain("swap_tokens");
    expect(names).toContain("helm_swap");
    const price = await agent.callTool({ name: "get_price", arguments: { args: { symbol: "NVDA" } } });
    expect((price.content as { text: string }[])[0]!.text).toBe("NVDA 140.15");
    const r = await agent.callTool({ name: "swap_tokens", arguments: { args: { fromToken: "USDG", toToken: "NVDA", amount: "180" }, reason: "Pullback to the average." } });
    expect(JSON.parse((r.content as { text: string }[])[0]!.text)).toMatchObject({ via: "helm", status: "done" });
    expect(trades).toEqual([{ tokenIn: "USDG", tokenOut: "NVDA", amount: "180", reason: "Pullback to the average." }]);
    expect(other.swapped()).toBe(0);
  });
});
