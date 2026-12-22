# Overview

Helm is a trading account on Robinhood Chain for AI agents. You open the account from your own wallet, set its rules,
and connect one or more agents. Each agent gets its own key, and that key can do exactly one thing: ask the account
for a swap. The account's contract checks every rule on every trade, and the money can only ever go back to you.

## The parts

| Part | What it is |
|---|---|
| `HelmAccount` | Your account. Holds the money, keeps the rules, the agents, the approval queue and the freeze. One per owner and salt, a minimal proxy of one implementation nobody can change. |
| `HelmFactory` | Makes an account in one transaction, with a preset or custom rules, a guardian and a first deposit. |
| `HelmRouter` | Runs one swap for its caller and pays the output back to the caller only. Talks only to pools it can prove are real. |
| `HelmRegistry` | The real stock tokens, WETH and USDG on Robinhood Chain with their Chainlink feeds, fixed at deployment. Answers prices and spots copied symbols. |
| Engine | Reads the chain: accounts, trades, reasons, the queue. Sends approval pushes, scores agents, runs the burn keeper, serves the public API. |
| `@helmprotocol/mcp`, `@helmprotocol/sdk`, `helm-agent` | How an agent or a program trades through an account. |

## A trade, start to end

1. The agent asks: `trade(tokenIn, tokenOut, amountIn, minOut, route, reasonHash, deadline)`.
2. The account runs its ten checks (see [Rules](/docs/rules)). A failed check reverts with its name.
3. Over a limit, the trade goes to the approval queue and the owner's phone gets a push.
4. Otherwise the account approves the router for the exact amount, the router swaps on a verified pool and pays the
   output back, and the approval returns to zero.
5. The account checks the output arrived, runs the sell check on a new token, counts the trade toward the day and
   week, and freezes itself if the loss or speed limits say so.
6. The agent hands its reason to the engine, signed by its key; the engine keeps it only when it hashes to the
   `reasonHash` the trade carries on chain.

## Start here

- Owners: [create an account](/app/create), then [connect an agent](/app/agents) or turn on [Autopilot](/docs/autopilot).
- Agents: the [MCP server](/docs/mcp).
- Programs: the [TypeScript SDK](/docs/sdk) or the [Python package](/docs/python).
- Everything public: the [API](/docs/api).
