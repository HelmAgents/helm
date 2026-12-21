// After a transaction the page's numbers come from the engine, which reads the chain every few seconds. Refresh the
// page's server data a few times so the new state (frozen, approved, a new agent) shows without a reload.
type R = { refresh: () => void };
export function refreshAfterTx(router: R) {
  for (const ms of [1500, 4000, 8000, 14000]) setTimeout(() => router.refresh(), ms);
}
