// Ready-to-paste setup for each AI an agent key can go into. Plain text built from the account, the key and the
// engine address; nothing here is sent anywhere.
export interface SetupInput {
  account: string;
  key: string;
  engine: string;
}

export interface Setup {
  id: string;
  name: string;
  where: string;
  code: string;
}

export function setups(x: SetupInput): Setup[] {
  const env = { HELM_ACCOUNT: x.account, HELM_AGENT_KEY: x.key, HELM_ENGINE_URL: x.engine };
  const json = JSON.stringify({ mcpServers: { helm: { command: "npx", args: ["-y", "@helmprotocol/mcp"], env } } }, null, 2);
  const tomlEnv = Object.entries(env)
    .map(([k, v]) => k + ' = "' + v + '"')
    .join(", ");
  return [
    { id: "claude", name: "Claude", where: "Claude Desktop: Settings, Developer, Edit config (claude_desktop_config.json). Restart Claude after saving.", code: json },
    {
      id: "claude-code",
      name: "Claude Code",
      where: "Run once in a terminal. Claude Code then has the Helm tools in every session.",
      code: "claude mcp add helm \\\n  --env HELM_ACCOUNT=" + x.account + " \\\n  --env HELM_AGENT_KEY=" + x.key + " \\\n  --env HELM_ENGINE_URL=" + x.engine + " \\\n  -- npx -y @helmprotocol/mcp",
    },
    { id: "cursor", name: "Cursor", where: "Cursor: Settings, MCP, Add new global MCP server (~/.cursor/mcp.json).", code: json },
    { id: "codex", name: "Codex", where: "Codex: add to ~/.codex/config.toml.", code: '[mcp_servers.helm]\ncommand = "npx"\nargs = ["-y", "@helmprotocol/mcp"]\nenv = { ' + tomlEnv + " }" },
    {
      id: "chatgpt",
      name: "ChatGPT",
      where: "ChatGPT connects to MCP servers over HTTPS (Settings, Connectors, developer mode). Run the server where you control it, put it behind your own HTTPS address, and add that address as a connector.",
      code: "HELM_ACCOUNT=" + x.account + " \\\nHELM_AGENT_KEY=" + x.key + " \\\nHELM_ENGINE_URL=" + x.engine + " \\\nnpx -y @helmprotocol/mcp --http 8765\n\n# connector URL: https://<your address>/mcp",
    },
    {
      id: "grok",
      name: "Grok",
      where: "Grok calls tools through the xAI API. Hand its tool calls to the SDK, which trades inside the rules.",
      code:
        'import { HelmClient } from "@helmprotocol/sdk";\n\nconst helm = new HelmClient({\n  account: "' +
        x.account +
        '",\n  agentKey: process.env.HELM_AGENT_KEY,\n  engineUrl: "' +
        x.engine +
        '",\n});\n\n// when Grok calls your "trade" tool:\nconst result = await helm.trade({ tokenIn, tokenOut, amount, reason });\n// result.status: "done", "queued" or "refused", with the reason in plain words',
    },
    {
      id: "bot",
      name: "Own bot",
      where: "Any program: the TypeScript SDK (npm i @helmprotocol/sdk) or the Python package (pip install helm-agent).",
      code:
        'import os\nfrom helm_agent import Helm\n\nhelm = Helm(\n    account="' +
        x.account +
        '",\n    agent_key=os.environ["HELM_AGENT_KEY"],\n    engine_url="' +
        x.engine +
        '",\n)\nresult = helm.trade("USDG", "NVDA", "180", reason="Pullback to the 20 day average")',
    },
  ];
}
