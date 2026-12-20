# Safety

What keeps the money safe when the agent is wrong, careless or hostile.

## 1. Money only ever goes back to the owner

- The account has exactly three ways for an asset to leave: a withdrawal (to the owner, no other destination exists), a
  swap through the Helm router, and the owner's own gas money passed on to an agent key in the call that adds it.
- A swap: the account approves the router for the exact input (or sends exactly that much ETH), calls it, and resets
  the approval to zero. The router pays the output to its caller only, and the account checks its own balance went up
  by at least the minimum output and that no more than the input left.
- The router only talks to pools it can prove are real: a Uniswap v2 pair the v2 factory returns for the two tokens, a
  Uniswap v3 pool the v3 factory returns for its tokens and fee, a v4 pool on the real PoolManager with no hook or an
  allowed hook (the Pons launchpad's hook), a Pons launch curve the Pons factory names for the token, or an allowed
  aggregator whose calldata names the router or the account as the receiver (checked by decoding it).
- No arbitrary calls: an agent chooses among those venues and fills in their parameters; it never supplies a target
  address that is called with the account's approval.

## 2. Fake stock tokens are refused

The registry holds every real Robinhood stock token with its Chainlink feed, plus WETH and USDG. A token whose symbol
folds (case, spacing, punctuation, `rh` prefix and `x`, `rh`, `on`, `token`, `stock` suffixes dropped) to a known
symbol but lives at another address is fake: it cannot be listed as a custom token and cannot be traded (`FakeToken`).
The engine and the SDK run a wider check too (look-alike letters from other alphabets, copied names) and warn before a
trade is even sent.

## 3. Honeypots are refused

- On chain: after buying a token that is not a known stock or quote token, the account tries to sell everything it
  just bought back through the same venue, inside a call that always reverts, so nothing is kept from the attempt. If
  the sell fails, or returns less than `(100% - maxSellLossBps)` of what was paid, the whole buy reverts
  (`SellCheckFailed`).
- In the SDK and the engine: the same round trip is simulated with `eth_call` before the trade is sent, so an agent is
  told why before it spends gas.

## 4. Prices

Chainlink USD feeds on Robinhood Chain. A feed counts when its answer is above zero and it updated within its allowed
age (stock feeds 4 days, so a weekend does not stop trading; ETH and USDG 1 day). Stocks with a 24/7 feed use whichever
of the two updated last. A stale or broken feed makes the token unpriced, never priced wrong.

## 5. Emergency withdraw

`emergencyWithdraw(tokens)` sends all ETH and every listed token's full balance to the owner. It reads no price, calls
no router, works while frozen, and skips a token whose transfer fails instead of stopping.

## 6. Reentrancy

Every state changing entry point takes one lock, and so does the router. The router accepts a pool's callback only from
the one pool it is calling at that moment (kept in transient storage).
