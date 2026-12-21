# Freeze

A frozen account refuses every trade and every queued approval. Deposits, withdrawals and the emergency withdraw keep
working. Only the owner can unfreeze.

## Who and what freezes

| Trigger | How | Reason code |
|---|---|---|
| Owner | `freeze()` | 1 Owner |
| Guardian | `freeze()` | 2 Guardian |
| Loss | after a trade, the account's value is more than `lossFreezeBps` below its value at the start of the loss window | 3 Loss |
| Too fast | a trade is number `fastTrades + 1` or more inside one `fastWindowSeconds` window | 4 Fast |

An automatic freeze happens after the trade that caused it has run (a revert would undo the freeze too). The account
emits `Frozen(by, reason)`; `by` is the account itself for the automatic ones.

## The account's value

`value = sum over held tokens of value(token, balance)`, where a token without a price counts at what was paid for it
(its cost in dollars, lowered in proportion when part of it is sold). ETH counts native and wrapped together. The
account keeps the list of tokens it has held (at most 16; a trade into a 17th is refused with `TooManyTokens`).

A price read that fails counts that token at zero for the loss check, which can only make a freeze more likely, never
less. Withdrawals never read prices.

## The loss window

`lossWindowStart` and `lossBaseline` are kept on chain. Before a trade runs, when the window has passed, the baseline is
set to the value now and the window starts again. A deposit or a withdrawal starts a new window from the value after it
(money moved by the owner is not a trading loss). Unfreezing also starts a new window.

## The guardian

The create form fills in Helm's watch wallet (0x9b14fe410D71A05b43634cdC05EC942acdf33183) as the guardian by default, so a
freeze can come fast if something looks wrong. Like any guardian it can only freeze: it cannot unfreeze, withdraw, change a
rule or trade. The owner can replace it with a wallet of their own or remove it, at creation or any time after.

One address, set by the owner (zero for none). It can call `freeze()` and nothing else. The owner can replace or clear
it at any time. A good guardian is a second wallet of the owner's, kept somewhere else, or a monitoring service.
