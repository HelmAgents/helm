# @helmprotocol/mcp

An MCP server that lets an AI agent trade through a [Helm](https://helmprotocol.fun) account on Robinhood Chain. The
account's contract enforces the owner's rules on every trade (limits per trade, day and week, a token list, a slippage
cap, active hours, the approval queue, the freeze), and the agent's key can only ask it for a swap. It can never
withdraw, change a rule or approve its own trade.

```bash
npx -y @helmprotocol/mcp
```

## Settings

| Variable | |
|---|---|
| `HELM_ACCOUNT` | The Helm account the agent trades for |
| `HELM_AGENT_KEY` | The agent key the owner made for this agent on the agents page (a private key used for nothing else) |
| `HELM_ENGINE_URL` | The Helm engine (default `https://helmprotocol.fun/api/engine`) |
| `HELM_RPC_URL` | A Robinhood Chain node (default the public one) |

## Tools

| Tool | |
|---|---|
| `helm_quote` | Prices a swap on every route, the fair price from Chainlink, the minimum output inside the cap, and what the account would say |
| `helm_swap` | Swaps inside the rules with a reason: done, queued for the owner, or refused with the rule that stopped it |
| `helm_rules` | The rules the account enforces |
| `helm_budget` | What is left of the agent's budgets today and this week |
| `helm_status` | Open or frozen, value, holdings |
| `helm_history` | The latest trades with their reasons |
| `helm_practice` | The same swap on play money, every rule line shown |

## Clients

Claude Desktop, Cursor (`~/.cursor/mcp.json`):

```json
{ "mcpServers": { "helm": { "command": "npx", "args": ["-y", "@helmprotocol/mcp"], "env": { "HELM_ACCOUNT": "0x...", "HELM_AGENT_KEY": "0x..." } } } }
```

Claude Code: `claude mcp add helm --env HELM_ACCOUNT=0x... --env HELM_AGENT_KEY=0x... -- npx -y @helmprotocol/mcp`

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.helm]
command = "npx"
args = ["-y", "@helmprotocol/mcp"]
env = { HELM_ACCOUNT = "0x...", HELM_AGENT_KEY = "0x..." }
```

Clients that connect over the network: `npx -y @helmprotocol/mcp --http 8765` serves the Streamable HTTP transport at
`http://127.0.0.1:8765/mcp`; put your own HTTPS address in front of it.

## Another trading MCP, through Helm

```bash
npx -y @helmprotocol/mcp --wrap -- npx -y <another-robinhood-chain-trading-mcp>
```

@helmprotocol/mcp starts the other server itself, passes its read tools through unchanged, and takes over every tool that would
trade: the call's two tokens and amount are read from its arguments and run as a Helm swap with a reason, so the
account's rules apply and the other server never signs anything. The Helm tools come along.

The site's agents page fills all of this in for you. Use at your own risk: trading can lose money, and nothing here is
advice.
