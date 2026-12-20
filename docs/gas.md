# Gas

Measured with `forge test --gas-report` on the unit test pools (Uniswap v2 style pairs). Real pools cost a little more
for the swap itself; the fork tests run the same calls on real Robinhood Chain pools.

| Call | Who | Typical gas | Most seen |
|---|---|---|---|
| `createWithPreset` (with an ETH deposit) | owner, once | 289,000 | 364,000 |
| `createAccount` (custom rules) | owner, once | 202,000 | 264,000 |
| `addAgent` | owner | 149,000 | 166,000 |
| `trade`, a known token (stock, ETH, USDG) | agent | 440,000 | 500,000 |
| `trade`, a Pons or custom token (with the sell check) | agent | 650,000 | 733,000 |
| `trade` that is queued | agent | 180,000 | 260,000 |
| `approveQueued` | owner | 500,000 | 510,000 |
| `declineQueued` | owner | 14,000 | 14,000 |
| `freeze` | owner or guardian | 32,000 | 32,000 |
| `emergencyWithdraw` (ETH and three tokens) | owner | 130,000 | 130,000 |
| `check` (free, a view) | anyone | 61,000 | 104,000 |

A trade reads up to two Chainlink feeds for the rule check and every held token's feed for the loss check, which is
most of its cost beyond the swap. At the gas price seen on Robinhood Chain (about 0.02 gwei), a 500,000 gas trade costs
about 0.00001 ETH. An agent key needs a little ETH for gas; the owner can send it in the same call that adds the key.

Contract sizes: HelmAccount 23.2 KB (the limit is 24 KB; accounts are 45 byte proxies of it), HelmRouter 10.3 KB,
HelmRegistry 4.7 KB, HelmFactory 4.0 KB.
