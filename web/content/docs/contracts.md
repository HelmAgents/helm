# Contracts

Five contracts make the account system and two make the token. All of them are in `contracts/src`, built with Foundry,
and none has an owner, an admin or an upgrade path.

| Contract | Holds | Who can change what |
|---|---|---|
| `HelmAccount` | Your money | The owner: rules, agents, guardian, tokens, freeze, withdraw. Agents: nothing but `trade`. Guardian: `freeze` |
| `HelmFactory` | Nothing | Nobody. Makes accounts as minimal proxies of one implementation at addresses fixed by owner and salt |
| `HelmRouter` | Nothing between calls | Nobody. Pays the output to its caller only; talks to pools it proves are real; callbacks only from the pool it is calling |
| `HelmRegistry` | Nothing | Nobody. The real tokens and their Chainlink feeds, fixed at deployment |
| `HelmSplitter` | The token's fees, briefly | The payee can hand its part to another address in two steps |
| `HelmBurnPot` | ETH for burning | The setter sets the token once; anyone can burn, at most every 30 minutes |

## Venues

| Venue | Proof the router asks for |
|---|---|
| Uniswap v2 | The v2 factory returns this pair for the two tokens |
| Uniswap v3 | The v3 factory returns this pool for its two tokens and its fee |
| Uniswap v4 | The real PoolManager, and a pool with no hook or the Pons launchpad's hook |
| Pons launch curve | The Pons factory names this curve for the token, ETH paired, still on the curve |
| KyberSwap, OpenOcean | The aggregator is one of two fixed at deployment, and its calldata names the router as receiver, with the same tokens and amount |

## Tests

Unit tests on stand-in pools, fork tests on the real Robinhood Chain pools and launchpad, invariant tests (no sequence
of agent, guardian or stranger calls moves value anywhere but the account, the owner or a pool; withdraw always
works), and hostile-agent tests (fake pools, curves, hooks and aggregators, calldata paying someone else, reentrant
tokens, manipulated pools, every way around the rules).
