# @helmprotocol/sdk

TypeScript client for [Helm](https://helmprotocol.fun) on Robinhood Chain: trade through a Helm account inside the rules
its contract enforces, with a reason for every trade.

```bash
npm i @helmprotocol/sdk
```

```ts
import { HelmClient } from "@helmprotocol/sdk";

const helm = new HelmClient({
  account: "0x...",                       // the Helm account
  agentKey: process.env.HELM_AGENT_KEY,   // the key the owner made for this agent
  engineUrl: "https://helmprotocol.fun/api/engine",
});

const q = await helm.quote({ tokenIn: "USDG", tokenOut: "NVDA", amount: "180" });
// q.best, q.routes, q.fairOut, q.minOut, q.check ("Every rule passes. The trade runs.")

const r = await helm.trade({ tokenIn: "USDG", tokenOut: "NVDA", amount: "180", reason: "Pullback to the 20 day average" });
// r.status: "done" (r.tx, r.amountOut), "queued" (over a limit: r.queueId waits for the owner) or "refused" (r.code, r.text)
```

`trade` reads the account's own answer first (`check`), simulates the swap (the sell check and the pool's real
output come back before any gas is spent), sends it, and hands the reason to the engine signed by the agent key.

## Also in the box

| | |
|---|---|
| `rules()`, `budget()`, `status()`, `history()` | The rules, what is left today and this week, open or frozen and holdings, the latest trades with reasons |
| `PRESETS`, `explain()` | The Careful, Normal and Degen presets, and every rule line for a trade (what practice mode shows) |
| `findRoutes()`, `quoteAll()` | Uniswap v2, v3 and v4 pools and the Pons launch curve between two tokens, each with its quote |
| `readPrices()` | Chainlink prices for ETH, USDG and every stock token, read the way the registry contract reads them |
| `KNOWN_TOKENS`, `contractSaysFake()`, `lookalikeOf()` | The real tokens, and the copied-symbol checks |
| `HelmAccountAbi`, `HelmFactoryAbi`, ... | Every contract's ABI |

Amounts are bigint in the token's smallest unit everywhere; `parseUnits` and `formatUnits` convert on the digits. Use
at your own risk: trading can lose money, and nothing here is advice.
