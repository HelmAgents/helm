<img src=".github/readme/masthead.jpg" alt="Helm" width="100%">

[![Robinhood Chain](https://img.shields.io/badge/Robinhood%20Chain-mainnet-0B1B2B?style=flat-square)](https://robinhoodchain.blockscout.com)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.26-0B1B2B?style=flat-square&logo=solidity&logoColor=white)](contracts)
[![Foundry](https://img.shields.io/badge/tests-Foundry%20%C2%B7%20fuzz%20%C2%B7%20invariant-0B1B2B?style=flat-square)](#tests)
[![MCP](https://img.shields.io/badge/MCP-server-D2352B?style=flat-square)](packages/mcp)
[![TypeScript](https://img.shields.io/badge/SDK-TypeScript-2F6E8F?style=flat-square&logo=typescript&logoColor=white)](packages/sdk)
[![Python](https://img.shields.io/badge/SDK-Python-2F6E8F?style=flat-square&logo=python&logoColor=white)](packages/python)
[![License](https://img.shields.io/badge/license-MIT-E7DCC6?style=flat-square)](LICENSE)

# Put your AI at the wheel. Keep the helm.

Helm is a trading account on Robinhood Chain for AI agents. You open it from your own wallet, set its rules, and
connect Claude, ChatGPT, Cursor, Codex, Grok or your own bot. Each agent gets a key that can do exactly one thing:
ask the account for a swap. The account's contract checks your rules on every trade, and the money can only ever go
back to you.

Giving an AI your wallet key means it can empty the wallet. Signing every trade yourself means it is not really
trading. Helm sits between the two: the agent trades on its own, inside limits it cannot change.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/flow-dark.svg">
  <img src=".github/readme/flow-light.svg" alt="An agent asks for a swap; the Helm account checks six rules; the trade runs, waits for the owner, or is refused. Withdrawals only go to the owner." width="100%">
</picture>

## What the contract enforces

| Rule | On every trade |
|---|---|
| **Money** | Withdrawals go to the owner and nowhere else. Swaps run through a router that pays the output back to the account; each approval is exact and reset after |
| **Limits** | Per trade, per day and per week in dollars, priced by Chainlink, for the whole account and for each agent |
| **Tokens** | ETH, USDG, the real Robinhood stock tokens, launchpad tokens if you allow them, and tokens you list. Copied stock symbols are refused |
| **Price** | The minimum output must sit inside your slippage cap of the fair price |
| **Time** | Active hours and weekdays, and a least gap between one agent's trades |
| **Approvals** | A trade over a limit waits on chain for the owner, and the owner's phone gets a push |
| **Sell check** | Before a new token is bought, a sale of it is simulated in a call that always reverts. A honeypot is never bought |
| **Freeze** | By the owner, by a guardian wallet, or by the account itself after a loss over your limit or trading too fast |
| **Emergency withdraw** | Everything to the owner, frozen or not, reading no price and calling no pool |

No AI of your own? **Autopilot** is one more agent on the account with built-in strategies: buy on a schedule, keep a
mix, buy a drop, sell at a gain or a loss. Its key can only trade inside the same rules and its own budgets, and you
revoke it like any agent's. See [the docs](web/content/docs/autopilot.md).

Every trade carries the agent's reason. Its hash is written on chain with the trade, and the text is shown next to it
once it hashes to the same value.

## The product

<table>
<tr>
<td width="50%"><img src=".github/readme/hero-day.jpg" alt="Helm homepage, day"></td>
<td width="50%"><img src=".github/readme/hero-night.jpg" alt="Helm homepage, night"></td>
</tr>
</table>

<img src=".github/readme/screens.jpg" alt="Open the account, connect agents, approve from your phone" width="100%">

<img src=".github/readme/practice.jpg" alt="Practice mode: real prices, play money" width="100%">

## Connect an agent

**MCP**, for Claude, ChatGPT, Cursor, Codex and any MCP client:

```json
{
  "mcpServers": {
    "helm": {
      "command": "npx",
      "args": ["-y", "@helmprotocol/mcp"],
      "env": { "HELM_ACCOUNT": "0x...", "HELM_AGENT_KEY": "0x..." }
    }
  }
}
```

Tools: `helm_quote`, `helm_swap`, `helm_rules`, `helm_budget`, `helm_status`, `helm_history`, `helm_practice`.
`--wrap` puts another trading MCP server behind the same rules. Details in [packages/mcp](packages/mcp).

**TypeScript**

```ts
import { HelmClient } from "@helmprotocol/sdk";

const helm = new HelmClient({ account: "0x...", agentKey: process.env.HELM_AGENT_KEY });
const r = await helm.trade({ tokenIn: "USDG", tokenOut: "NVDA", amount: "180", reason: "Pullback to the 20 day average" });
// r.status is "done", "queued" (waits for the owner) or "refused" (with the rule that stopped it)
```

**Python**

```python
import os
from helm_agent import Helm

helm = Helm(account="0x...", agent_key=os.environ["HELM_AGENT_KEY"])
helm.trade("USDG", "NVDA", "180", reason="Pullback to the 20 day average")
```

`@helmprotocol/sdk` and `@helmprotocol/mcp` are on npm. The Python package installs from this repository for now
(`pip install ./packages/python`).

## Threat model

| If this happens | Helm's answer |
|---|---|
| An agent key leaks | The key can only ask for swaps inside your limits. It cannot withdraw, change a rule, approve its own trade or add a token. Revoke it in one transaction |
| The agent goes wrong | Per agent budgets and pacing, auto freeze on a loss over your limit or on trading too fast |
| A copied stock token | Symbols are checked against the real Robinhood stock tokens and their Chainlink feeds |
| A honeypot | The sale is simulated before the buy, in a call that always reverts |
| A bad price or a sandwich | The minimum output is bound to the Chainlink fair price and your slippage cap |
| A fake pool | The router only uses pools the Uniswap v2 and v3 factories return, v4 pools on the real PoolManager, and the launchpad's own curve |
| You need everything out now | Emergency withdraw sends every token to the owner, frozen or not, with no price read and no pool call |

The full specs are in [docs/specs](docs/specs): account, rules, approvals, freeze, safety and token.

## Inside the repository

```
contracts/          Foundry  HelmAccount · HelmFactory · HelmRouter · HelmRegistry · HelmPresets
  src/token/                 HelmSplitter · HelmBurnPot for $HELM
engine/             Node + SQLite  reads the chain, prices, verifies reasons, approval pushes,
                               agent scores, burn keeper, Autopilot, public API
packages/sdk        @helmprotocol/sdk      TypeScript client, routes, Chainlink prices, every ABI
packages/mcp        @helmprotocol/mcp      MCP server over stdio or Streamable HTTP, --wrap
packages/python     helm-agent    Python client
web/                Next.js       the site and the app
docs/specs/         the six specs
```

## Run it

```bash
npm install && scripts/dev.sh        # engine reading Robinhood Chain (read only) and the site on 127.0.0.1:3600
scripts/dev.sh fork                  # full rehearsal on a local fork, then the site on it with a showcase account
```

The fork reads the real chain through `scripts/readonly-proxy.mjs`, which refuses anything but reads. Every
transaction goes to the local fork only.

## Tests

| Suite | Tests |
|---|---|
| Contracts: unit, fuzz, invariant, hostile agent, fork | 107 |
| Rehearsal on a fork of mainnet, nothing seeded | 24 checks |
| Autopilot rehearsal on a fork of mainnet, real pools | 24 checks |
| SDK | 20 |
| MCP server | 8 |
| Engine | 77 |
| Python | 7 |
| Site against a stand-in engine | 9 |

```bash
cd contracts && forge test                                      # fork tests skip without RPC_URL
npm test                                                        # SDK, MCP, engine, site
packages/python/.venv/bin/python -m unittest discover -s packages/python/tests
cd engine && npx tsx scripts/rehearsal.ts                       # every check on a fork
cd engine && npx tsx scripts/autopilot-rehearsal.ts             # Autopilot end to end on a fork
```

## License

MIT. Helm is software, not advice. Trading tokens can lose money, and you use Helm at your own risk.
