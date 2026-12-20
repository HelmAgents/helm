// The homepage's live counters: four plain counts of what the Helm contracts have done, read from the events the
// engine has indexed. Every one of them can be checked on the explorer; nothing here is estimated or seeded.
import type { DB } from "./db.js";

export interface PublicStats {
  /** accounts the factory has made */
  accounts: number;
  /** agent keys ever given to an AI, across all accounts */
  agents: number;
  /** trades that ran inside the rules */
  trades: number;
  /** their value in USD, in the same units as each trade's usdValue */
  volumeUsd: string;
}

export function publicStats(db: DB): PublicStats {
  const n = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n);
  const volume = (db.prepare("SELECT usd FROM trades").all() as { usd: string }[]).reduce((x, r) => x + BigInt(r.usd), 0n);
  return {
    accounts: n("SELECT COUNT(*) AS n FROM accounts"),
    agents: n("SELECT COUNT(*) AS n FROM agents"),
    trades: n("SELECT COUNT(*) AS n FROM trades"),
    volumeUsd: volume.toString(),
  };
}
