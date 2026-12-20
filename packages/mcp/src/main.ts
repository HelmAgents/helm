#!/usr/bin/env node
// Runs the Helm MCP server. Over stdio by default (Claude, Claude Code, Cursor, Codex start it themselves); with
// `--http <port>` it serves the Streamable HTTP transport at /mcp on 127.0.0.1, for clients that connect over the
// network (put your own HTTPS in front of it). Settings: HELM_ACCOUNT, HELM_AGENT_KEY, HELM_ENGINE_URL, HELM_RPC_URL.
import { createServer as createHttp } from "node:http";
import { randomUUID } from "node:crypto";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createServer } from "./server.js";
import { wrapServer } from "./adapter.js";

const args = process.argv.slice(2);
const at = args.indexOf("--http");
const wrap = args.indexOf("--wrap");

if (wrap >= 0) {
  // helm-mcp --wrap -- <command> [args]: another trading MCP server, its trades routed through the Helm account
  const rest = args.slice(args.indexOf("--", wrap) + 1);
  if (!rest.length) throw new Error("usage: helm-mcp --wrap -- <command> [args]");
  const child = new Client({ name: "helm-wrap", version: "0.1.0" });
  await child.connect(new StdioClientTransport({ command: rest[0]!, args: rest.slice(1), env: process.env as Record<string, string> }));
  await (await wrapServer(child)).connect(new StdioServerTransport());
} else if (at < 0) {
  await createServer().connect(new StdioServerTransport());
} else {
  const port = Number(args[at + 1] || 8765);
  const host = process.env.HELM_MCP_HOST || "127.0.0.1";
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  createHttp(async (req, res) => {
    if (!req.url?.startsWith("/mcp")) {
      res.writeHead(404).end();
      return;
    }
    const id = req.headers["mcp-session-id"] as string | undefined;
    let t = id ? sessions.get(id) : undefined;
    if (!t) {
      t = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), onsessioninitialized: (sid) => void sessions.set(sid, t!) });
      t.onclose = () => {
        if (t!.sessionId) sessions.delete(t!.sessionId);
      };
      await createServer().connect(t);
    }
    await t.handleRequest(req, res);
  }).listen(port, host, () => console.error("helm-mcp on http://" + host + ":" + port + "/mcp"));
}
