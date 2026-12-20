# Rules

Every trade an agent asks for is checked by the account contract, in this order. The first check that fails decides
the answer. A check marked **refuse** reverts with the named error; a check marked **queue** sends the trade to the
approval queue (see approvals.md) when the account has approvals on, and refuses it with `OverLimit` when it has not.

| # | Check | Outcome when it fails | Error |
|---|---|---|---|
| 1 | The account is not frozen | refuse | `IsFrozen` |
| 2 | The caller is an active agent whose expiry has not passed | refuse | `NotAgent`, `AgentExpired` |
| 3 | The trade's deadline has not passed | refuse | `Expired` |
| 4 | Both tokens are on the account's list, and on the agent's list when the agent has its own | refuse | `TokenNotAllowed` |
| 5 | Neither token copies a real stock token's symbol from another address | refuse | `FakeToken` |
| 6 | The time is inside the active hours and the weekday is allowed (UTC) | refuse | `OutsideHours` |
| 7 | At least `minGapSeconds` since this agent's last trade | refuse | `TooSoon` |
| 8 | At least one side has a dollar price | refuse | `Unpriced` |
| 9 | The minimum output is inside the slippage cap of the fair price | refuse | `SlippageTooWide` |
| 10 | The dollar value is within the agent's and the account's per trade limit, and keeps both inside their day and week budgets | queue | `OverLimit` |

After a trade runs, the output must reach the account and be at least the minimum (`TooLittleOut`), a buy of a token
that is not a known stock or quote token must pass the sell check (`SellCheckFailed`, safety.md), and the auto freeze
checks run (freeze.md).

## The rule set (per account)

| Field | Meaning |
|---|---|
| `perTradeUsd` | Largest single trade, dollars with 6 decimals |
| `perDayUsd` | Total an account may trade in one UTC day (day = `timestamp / 86400`) |
| `perWeekUsd` | Total in one week, weeks starting Monday 00:00 UTC |
| `maxSlippageBps` | Largest gap between the fair price and the minimum output, in basis points |
| `startMinute`, `endMinute` | Active window in minutes after 00:00 UTC. Equal means all day. A window may wrap midnight (22:00 to 06:00) |
| `weekdays` | Bit 0 Monday to bit 6 Sunday; a trade is allowed on a day whose bit is set |
| `minGapSeconds` | Least time between two trades of the same agent |
| `lossFreezeBps`, `lossWindowSeconds` | Auto freeze on a loss (freeze.md). 0 turns it off |
| `fastTrades`, `fastWindowSeconds` | Auto freeze when more than `fastTrades` trades land inside one window. 0 turns it off |
| `approvalTtlSeconds` | How long a queued trade waits for the owner. 0 means no queue: over limit is refused |
| `maxSellLossBps` | Largest round trip loss the sell check accepts |
| `allowStocks` | Every real Robinhood stock token in the registry may be traded |
| `allowPons` | Any token launched on the Pons launchpad may be traded |

ETH (and WETH) and USDG are always on the list. Custom tokens are added one by one by the owner.

## Per agent

Each agent has `perTradeUsd`, `perDayUsd`, `perWeekUsd`, `expiresAt` (0 = never), a `label`, and either every token of
the account (`allTokens`) or its own subset. An agent's limits apply on top of the account's: a trade must fit both.

## Dollar value of a trade

`usd = value(tokenIn, amountIn)` when the input has a price, otherwise `value(tokenOut, minOut)`. `value` is the token's
Chainlink USD price (8 decimals) times the amount, scaled to 6 decimals. ETH uses the ETH/USD feed; USDG its own feed.

## Fair price and the slippage cap

When both sides have a price: `fairOut = amountIn * priceIn * 10^decOut / (priceOut * 10^decIn)` and the trade needs
`minOut * 10000 >= fairOut * (10000 - maxSlippageBps)`. When only one side has a price the agent's `minOut` must be
above zero and is enforced as given; the dollar limits still apply through the priced side.

## Presets

| | Careful | Normal | Degen |
|---|---|---|---|
| Per trade | 100 | 250 | 2,500 |
| Per day | 300 | 1,000 | 10,000 |
| Per week | 1,000 | 4,000 | 40,000 |
| Slippage cap | 0.5% | 1.0% | 3.0% |
| Hours (UTC) | 13:00 to 21:00, Monday to Friday | 08:00 to 22:00, every day | all day, every day |
| Least gap | 5 minutes | 1 minute | none |
| Freeze on loss | 5% in 24 h | 8% in 24 h | 25% in 24 h |
| Freeze when faster than | 4 trades in 10 min | 6 trades in 10 min | 30 trades in 10 min |
| Approval wait | 6 h | 1 h | 1 h |
| Sell check round trip | 10% | 15% | 30% |
| Stock tokens | yes | yes | yes |
| Pons tokens | no | no | yes |

Custom is any rule set the owner writes. The presets live in the factory (`preset(uint8)`) and in the SDK, and a test
holds both to the same numbers.
