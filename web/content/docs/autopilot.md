# Autopilot

Autopilot is a set of built-in strategies that trade inside your Helm account with no AI of their own: buy on a
schedule, keep a mix, buy a drop, sell at a gain or a loss. It adds no contract. Autopilot is one more agent on your
account, and the account checks its trades exactly as it checks any agent's.

## The Autopilot key

When you turn Autopilot on, the engine makes one key for your account and shows you its address. You add that address
as an agent named `Autopilot`, with its own budgets and a little gas, in one transaction from your wallet.

- The key can do one thing: ask your account for a swap. It cannot withdraw, change a rule, add a token or approve its
  own trade.
- Every trade passes the account's ten checks (see [Rules](/docs/rules)) and the key's own per trade, per day and per
  week budgets.
- You revoke it in one transaction on the Autopilot page or the Agents page. Its next call fails with `NotAgent`, and
  Autopilot turns itself off.
- The engine keeps the key encrypted (AES-256-GCM) and never returns it from any request. Only its address is public.

Changing anything in Autopilot takes a message signed by the account's owner. Signing sends nothing and costs no gas.
The message names the chain, the account, the action and the hash of the exact settings, and it expires after a few
minutes. The engine compares the signer with the account's owner on chain and takes each signed message once.

## The strategies

One of each kind per account. Autopilot trades ETH and the stock tokens against USDG.

| Strategy | Settings | When it runs |
|---|---|---|
| DCA | Token, amount in USDG, daily or weekly, weekday and hour in UTC | Once at each set hour |
| Rebalance | Up to three tokens with their share, USDG the rest, a drift in points | When a token is further from its share than the drift |
| Buy the dip | Token, drop in %, lookback in days, amount in USDG, rest in hours | When the token can be bought that far under its high of the lookback |
| Exit rules | Per token: take profit % and stop loss % | When selling the position would return that much over or under its average cost |

Details that matter:

- **DCA** runs once per slot. A slot missed by more than 6 hours (24 for a weekly one) is skipped, not caught up. A
  new or changed strategy starts with the next slot.
- **Rebalance** weighs the mix with Chainlink prices. Sales come first. A buy never spends more USDG than the account
  holds.
- **Buy the dip** takes the high from the engine's hourly Chainlink history and compares it with the price the pool
  really gives for the buy.
- **Exit rules** measure the average cost from the account's own trades: a buy adds its dollars and units, a sale
  takes the same share off both. Tokens that were deposited rather than bought have no average cost and are left
  alone. The rule sells the whole position to USDG.
- A change to a strategy counts from the moment it is saved. Pausing keeps the settings.

## What a run can end as

Every run is written down with its reason. The reason is also written on chain as a hash with the trade, like any
agent's.

| Outcome | Meaning |
|---|---|
| Done | The account ran the swap. The row links to the transaction. |
| Waiting for approval | The trade was over a limit, so it waits in your [approvals](/docs/approvals). Autopilot does not ask again while it waits. |
| Refused | The account or Autopilot said no, with the rule: `IsFrozen`, `OutsideHours`, `SlippageTooWide`, `InsufficientBalance`, `NoGas` and the rest. Nothing moved. |

A run is recorded before its trade is sent, under a slot that can be used once. A restart in the middle cannot buy
twice: an open run is settled from the chain's own record, and nothing else starts for that account until it is.

## Reading it

Reads are public.

```
GET  /api/accounts/{account}/autopilot        on or off, the key's address, each strategy and what it waits for
GET  /api/accounts/{account}/autopilot/runs   the runs, newest first
POST /api/accounts/{account}/autopilot        a change signed by the owner
```

The body of a change: `action` (`enable`, `disable`, `set`, `pause`, `resume`, `delete`), `payload`, `nonce`,
`expires` and `signature`. The SDK in this repository (packages/sdk, in the next npm release) builds the message to sign:

```ts
import { autopilotMessage, autopilotNonce } from "@helmprotocol/sdk";

const change = { account, action: "set", payload: { kind: "dca", params: { token: "NVDA", amountUsdg: "50", interval: "weekly", weekday: 0, hour: 14 } }, nonce: autopilotNonce(), expires: Math.floor(Date.now() / 1000) + 300 };
const signature = await wallet.signMessage({ message: autopilotMessage(change) });
```

## Own risk

Autopilot follows the settings you give it and nothing else. It does not know the news, and a strategy can lose
money. Prices come from Chainlink and from the pools, and both can be wrong or thin. See [Own risk](/own-risk).
