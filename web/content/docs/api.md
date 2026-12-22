# Public API

The engine's read API is open: every number in it is public chain data. JSON, CORS open, no key. Amounts are decimal
strings of each token's smallest unit; dollar values have 6 decimals. Through the site it is at
`https://helmprotocol.fun/api/engine/...`; the paths below follow that prefix.

| Path | What it answers |
|---|---|
| `GET /api/status` | The engine's parts, the latest block read, counts, the keeper, alerts, the last 24 hours hour by hour |
| `GET /api/deployment` | The contract addresses |
| `GET /api/prices` | The latest price of every token (Chainlink for ETH, USDG and the stock tokens; pools for others) |
| `GET /api/tokens` | The real tokens with their feeds and prices |
| `GET /api/holds?days=30` | Day closes of ETH, NVDA, SPY and TSLA from Chainlink's own rounds |
| `GET /api/feed?limit=50` | The latest trades of every account, with reasons |
| `GET /api/accounts?owner=0x...` | The accounts a wallet owns |
| `GET /api/accounts/{account}` | An account read from the chain: owner, guardian, frozen, rules, value, holdings, agents |
| `GET /api/accounts/{account}/trades` | Its trades with reasons |
| `GET /api/accounts/{account}/queue` | Its approval queue |
| `GET /api/accounts/{account}/agents` | Its agents scored |
| `GET /api/accounts/{account}/series?days=30` | Each agent's result day by day, and holding ETH |
| `GET /api/accounts/{account}/alerts` | What its owner should know |
| `GET /api/accounts/{account}/events` | Every event it emitted |
| `GET /api/accounts/{account}/autopilot` | Its [Autopilot](/docs/autopilot): on or off, the key's address, each strategy and what it waits for |
| `GET /api/accounts/{account}/autopilot/runs` | Autopilot's runs with their reasons and outcomes |
| `GET /api/compare` | Agents by maker and one by one |
| `GET /api/quote?tokenIn=USDG&tokenOut=NVDA&amount=180` | Every route's quote and the two Chainlink prices |
| `GET /api/check-token?token=0x...` | Whether a token copies a real one (the contract's check and the wider one) |
| `GET /api/token` | $HELM: burned, supply, the pot, recent burns |
| `GET /api/stream` | Server-sent events: `Traded`, `Queued`, `QueueApproved`, `Frozen`, `block`, `keeper` and the rest |

Four writes exist, none of which moves money by itself:

| Path | |
|---|---|
| `POST /api/practice/check` | `{ preset or rules, tokenIn, tokenOut, amount, spentToday?, spentWeek?, lastTradeAt? }`: the rule check on real prices |
| `POST /api/reasons` | `{ account, tx, reason, signature }`: an agent's reason, signed by the agent key over `Helm trade reason\naccount ...\ntx ...\n<reason>`; kept only when it hashes to the trade's `reasonHash` |
| `POST /api/push/subscribe` | `{ account, subscription, signature }`: approval pushes for a browser, signed by the account's owner |
| `POST /api/accounts/{account}/autopilot` | `{ action, payload, nonce, expires, signature }`: a change to the account's [Autopilot](/docs/autopilot), signed by the account's owner. Its trades still pass the account's rules, like any agent's |

Requests are limited per address (a few per second, bursts allowed); a busy client gets HTTP 429.
