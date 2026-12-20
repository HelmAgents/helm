// SQLite store. Exact amounts are TEXT (read back as BigInt): wei does not fit a JS number or a 64-bit column.
// Addresses are stored lowercased.
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS block_times (block INTEGER PRIMARY KEY, time INTEGER NOT NULL);

-- accounts made by the factory, and what the engine last read of each
CREATE TABLE IF NOT EXISTS accounts (
  address TEXT PRIMARY KEY, owner TEXT NOT NULL, preset INTEGER NOT NULL, created_block INTEGER NOT NULL,
  created_at INTEGER NOT NULL, tx TEXT NOT NULL, guardian TEXT, frozen INTEGER NOT NULL DEFAULT 0,
  frozen_reason INTEGER NOT NULL DEFAULT 0, rules TEXT, value_usd TEXT, read_at INTEGER
);
CREATE INDEX IF NOT EXISTS accounts_owner ON accounts(owner);

CREATE TABLE IF NOT EXISTS agents (
  account TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, config TEXT NOT NULL, active INTEGER NOT NULL,
  added_block INTEGER NOT NULL, added_at INTEGER NOT NULL, removed_at INTEGER,
  PRIMARY KEY (account, key)
);

-- every event an account emitted, decoded, in order
CREATE TABLE IF NOT EXISTS events (
  account TEXT NOT NULL, block INTEGER NOT NULL, log_index INTEGER NOT NULL, time INTEGER NOT NULL, name TEXT NOT NULL,
  args TEXT NOT NULL, tx TEXT NOT NULL,
  PRIMARY KEY (block, log_index)
);
CREATE INDEX IF NOT EXISTS events_account ON events(account, block);

CREATE TABLE IF NOT EXISTS trades (
  account TEXT NOT NULL, block INTEGER NOT NULL, log_index INTEGER NOT NULL, time INTEGER NOT NULL, tx TEXT NOT NULL,
  agent TEXT NOT NULL, token_in TEXT NOT NULL, token_out TEXT NOT NULL, amount_in TEXT NOT NULL, amount_out TEXT NOT NULL,
  usd TEXT NOT NULL, venue INTEGER NOT NULL, pool TEXT NOT NULL, reason_hash TEXT NOT NULL, approved_id INTEGER,
  eth_price TEXT,
  PRIMARY KEY (block, log_index)
);
CREATE INDEX IF NOT EXISTS trades_account ON trades(account, block);
CREATE INDEX IF NOT EXISTS trades_agent ON trades(agent, block);

CREATE TABLE IF NOT EXISTS queue (
  account TEXT NOT NULL, id INTEGER NOT NULL, agent TEXT NOT NULL, token_in TEXT NOT NULL, token_out TEXT NOT NULL,
  amount_in TEXT NOT NULL, min_out TEXT NOT NULL, usd TEXT NOT NULL, reason_hash TEXT NOT NULL, created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, status TEXT NOT NULL, tx TEXT NOT NULL, done_tx TEXT, pushed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account, id)
);

CREATE TABLE IF NOT EXISTS freezes (
  account TEXT NOT NULL, block INTEGER NOT NULL, log_index INTEGER NOT NULL, time INTEGER NOT NULL, by TEXT NOT NULL,
  reason INTEGER NOT NULL, tx TEXT NOT NULL, unfrozen_at INTEGER,
  PRIMARY KEY (block, log_index)
);

-- reasons agents gave, kept only when the text hashes to the reason the trade carries on chain
CREATE TABLE IF NOT EXISTS reasons (
  tx TEXT PRIMARY KEY, account TEXT NOT NULL, agent TEXT NOT NULL, reason TEXT NOT NULL, hash TEXT NOT NULL,
  signature TEXT NOT NULL, verified INTEGER NOT NULL, received_at INTEGER NOT NULL
);

-- prices: the latest of each token, and one row per token and hour for performance
CREATE TABLE IF NOT EXISTS prices (token TEXT PRIMARY KEY, symbol TEXT NOT NULL, price TEXT NOT NULL, decimals INTEGER NOT NULL, updated_at INTEGER NOT NULL, source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS price_hours (token TEXT NOT NULL, hour INTEGER NOT NULL, price TEXT NOT NULL, PRIMARY KEY (token, hour));

-- web push subscriptions to approval requests, per account
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY, account TEXT NOT NULL, owner TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  created_at INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS push_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, account TEXT NOT NULL, queue_id INTEGER NOT NULL, sent INTEGER NOT NULL, failed INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS keeper_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, job TEXT NOT NULL, outcome TEXT NOT NULL, detail TEXT NOT NULL, tx TEXT
);
CREATE TABLE IF NOT EXISTS token_events (
  block INTEGER NOT NULL, log_index INTEGER NOT NULL, time INTEGER NOT NULL, kind TEXT NOT NULL,
  eth TEXT, tokens TEXT, tx TEXT NOT NULL, PRIMARY KEY (block, log_index)
);

-- the status page's record: per part and hour, minutes on time, slow and failing
CREATE TABLE IF NOT EXISTS track_parts (
  hour INTEGER NOT NULL, part TEXT NOT NULL, ok INTEGER NOT NULL, slow INTEGER NOT NULL, err INTEGER NOT NULL,
  PRIMARY KEY (hour, part)
);
`;

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(SCHEMA);
  return db;
}

export function getMeta(db: DB, key: string): string | null {
  const r = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

export function setMeta(db: DB, key: string, value: string): void {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

/** JSON with bigints as decimal strings. */
export const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
