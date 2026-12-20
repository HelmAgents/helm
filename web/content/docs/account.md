# Account

A Helm account is a contract on Robinhood Chain (chain id 4663) owned by one wallet. It holds that wallet's money and
lets AI agents trade it, inside rules the contract enforces on every trade.

## Who can do what

| Caller | Can | Can never |
|---|---|---|
| Owner (the wallet that created it) | deposit, withdraw any amount at any time, emergency withdraw everything, edit rules, add, change and remove agents, add and remove custom tokens, set the guardian, freeze, unfreeze, approve or decline queued trades | be replaced (the owner is fixed for the life of the account) |
| Agent key | call `trade` | withdraw, move money anywhere but into a swap, change any rule, approve its own queued trade |
| Guardian | freeze | unfreeze, withdraw, edit rules, trade |
| Anyone | send money in (`deposit`, a plain ETH or token transfer) | anything else |

There is no admin, no upgrade and no pause switch held by anyone but the owner and the guardian. Accounts are minimal
proxies (EIP-1167) of one implementation that has no owner and cannot change.

## Where money can go

1. To the owner: `withdraw`, `withdrawEth`, `emergencyWithdraw`. The destination is always the owner; there is no `to`.
2. Into a swap through the Helm router, for exactly the amount being traded, with the output paid back to the account
   in the same transaction. The account approves the router for that exact amount and sets the approval back to zero
   afterwards.
3. When the owner adds an agent, ETH the owner sends with that call (and only that ETH) is passed to the agent key as
   gas money. The account's own balance is never touched by it.

## Units

- Money values for rules are US dollars with 6 decimals (the same units as USDG), read from Chainlink.
- Token amounts are the token's own smallest unit. ETH is `address(0)`; the account holds ETH and WETH and treats them
  as one asset, wrapping and unwrapping as a swap needs.
- Times are Unix seconds, UTC.

## Lifecycle

1. The owner calls the factory: one transaction creates the account at an address worked out from the owner and a salt,
   applies a preset or custom rules, sets an optional guardian, and takes an optional first deposit (ETH as value, or a
   token the owner approved to the factory).
2. The owner adds one or more agent keys.
3. Agents trade. Trades over a limit wait in the approval queue.
4. The owner withdraws whenever they like. Freezing stops every agent at once; withdraw keeps working.

## Events

`Deposited(from, token, amount)`, `Withdrawn(token, amount)`, `RulesChanged(rules)`, `GuardianChanged(guardian)`,
`AgentAdded(agent, config)`, `AgentChanged(agent, config)`, `AgentRemoved(agent)`, `TokenListed(token, allowed)`,
`Traded(agent, tokenIn, tokenOut, amountIn, amountOut, usdValue, venue, reasonHash)`, `Queued(id, agent, ...)`,
`QueueApproved(id)`, `QueueDeclined(id)`, `Frozen(by, reason)`, `Unfrozen()`.

A refused trade reverts with a named error (`TokenNotAllowed`, `OutsideHours`, `TooSoon`, `SlippageTooWide` and so on),
so nothing is written on chain; the SDK and the engine name the error to the agent.
