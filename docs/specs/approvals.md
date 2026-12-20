# Approvals

A trade that passes every rule except the dollar limits (check 10 in rules.md) is written to the account's queue
instead of running, when `approvalTtlSeconds` is above zero. The agent's call succeeds and returns the queue id; the
SDK reports `queued` with that id.

## A queued trade

`id` (counting from 1), `agent`, `tokenIn`, `tokenOut`, `amountIn`, `minOut`, the route, `usdValue`, `reasonHash`,
`createdAt`, `expiresAt = createdAt + approvalTtlSeconds`, and `status`: Waiting, Approved, Declined.

Expired is not written: a Waiting entry whose `expiresAt` has passed reads as expired and can no longer be approved.

## Owner actions

- `approveQueued(id, minOut)`: runs the trade now. The owner may raise or lower the minimum output (prices move while a
  trade waits). The value limits do not apply (the owner said yes), but everything else does: not frozen, tokens still
  listed, fake token check, slippage cap against the fair price now, output back to the account, the sell check, and
  the auto freeze checks. The amount counts toward the agent's and the account's day and week totals.
- `declineQueued(id)`: marks it Declined. Nothing moves.

An agent can never approve, and approving needs the owner's wallet (the guardian cannot).

## Telling the owner

The engine reads every `Queued` event and sends a web push to each browser the owner subscribed on the approvals page
(the VAPID standard, no third party app). Tapping it opens the approvals inbox at that entry. The push is a convenience
only: the queue lives on chain and the inbox reads it from there. Nothing is ever sent through a chat app.

## Limits on the queue

At most 32 entries wait at once per account (`QueueFull`); an agent cannot flood the owner. Declined, approved and
expired entries do not count.
