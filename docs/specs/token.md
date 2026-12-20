# $HELM

$HELM launches on the Pons launchpad on Robinhood Chain, paired with ETH, with a trading fee paid to the token's
creator fee recipient. That recipient is the Helm splitter. Fees buy back $HELM and burn it.

Nothing here is deployed until the owner says so. Nothing depends on anyone seeding money: the splitter and the pot run
on the token's own fees.

## Contracts

**HelmSplitter.** Receives the token's fees in ETH (claimed from the launchpad's fee escrow by `sweep()`, which anyone
may call) and divides every amount between the payee wallet and the burn pot, by shares fixed at deployment. The payee
can hand its part to another address in two steps (propose, then the new address accepts). Nobody can change the
shares or the pot. A destination that refuses ETH is kept as pending and paid by `retry()`. $HELM that lands in the
splitter goes to the pot.

**HelmBurnPot.** Holds ETH that can do one thing: buy $HELM and burn it with the token's own `burn()`, so the total
supply falls by exactly what was burned (checked on every burn; nothing goes to a dead address).

- `setToken(token)`: the setter wallet, once. The launch is read back from the launchpad and must be exact: fees paid
  to this pot's splitter, ETH pair, the expected fee rate, buyback off. The wallet that launched it is not checked, so
  the launch can come from any wallet.
- `burn(minOut)`: anyone, at most every 30 minutes. One burn spends at most 1% of the market's ETH depth; below
  0.001 ETH it waits, but never more than 24 hours after the last burn that spent ETH. It buys on the launch curve while
  the token trades there and in its v4 pool after it graduates.
- No owner, no withdrawal.

## Keeper

The engine's burn keeper calls `sweep()` and `burn()` when they would do something. It is read only (it simulates and
reports) unless a keeper key is set on the server and sending is switched on there. It never sends from a developer
machine; on a local fork it sends to the fork only.

## Settings that stay private

The launchpad factory address and the two shares live in `config/local.json`, which git ignores. The deploy script and
the fork rehearsal read it. The shares are never written in any public file, page or post.

## Words

Pages say "fees buy back $HELM and burn it". Never a split, a percentage, "value accrual" or any promise.
