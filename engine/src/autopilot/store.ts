// Autopilot's tables. One key per account (sealed, see crypto.ts), one strategy of each kind per account, and one row
// per run. A run row is written BEFORE its trade is sent, as `pending`, under a slot that is unique for the account
// and the kind: the same slot can never be written twice, so a restart in the middle cannot buy twice.
import type { AutopilotKind, AutopilotParams } from "@helmprotocol/sdk";
import type { DB } from "../db.js";

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS autopilot (
  account TEXT PRIMARY KEY, address TEXT NOT NULL, sealed TEXT NOT NULL, enabled INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, note TEXT
);
CREATE TABLE IF NOT EXISTS autopilot_strategies (
  account TEXT NOT NULL, kind TEXT NOT NULL, params TEXT NOT NULL, enabled INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, watch TEXT, next_run_at INTEGER,
  PRIMARY KEY (account, kind)
);
CREATE TABLE IF NOT EXISTS autopilot_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, kind TEXT NOT NULL, slot TEXT NOT NULL,
  token TEXT, at INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL, reason_hash TEXT NOT NULL,
  token_in TEXT, token_out TEXT, amount_in TEXT, amount_out TEXT, tx TEXT, queue_id INTEGER,
  rule TEXT, detail TEXT, seen INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
  UNIQUE (account, kind, slot)
);
CREATE INDEX IF NOT EXISTS autopilot_runs_account ON autopilot_runs(account, id);
CREATE INDEX IF NOT EXISTS autopilot_runs_hash ON autopilot_runs(reason_hash);
-- signed changes already taken, kept until they expire, so none can be sent twice
CREATE TABLE IF NOT EXISTS autopilot_used (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
`;

export type RunStatus = "pending" | "done" | "queued" | "refused";

export interface KeyRow {
  account: string;
  address: string;
  sealed: string;
  enabled: number;
  created_at: number;
  updated_at: number;
  note: string | null;
}

export interface StrategyRow {
  account: string;
  kind: AutopilotKind;
  params: AutopilotParams;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  watch: string | null;
  nextRunAt: number | null;
}

export interface RunRow {
  id: number;
  account: string;
  kind: AutopilotKind | "system";
  slot: string;
  token: string | null;
  at: number;
  status: RunStatus;
  reason: string;
  reasonHash: string;
  tokenIn: string | null;
  tokenOut: string | null;
  amountIn: string | null;
  amountOut: string | null;
  tx: string | null;
  queueId: number | null;
  rule: string | null;
  detail: string | null;
  seen: number;
  updatedAt: number;
}

const RUN_COLS = "id, account, kind, slot, token, at, status, reason, reason_hash AS reasonHash, token_in AS tokenIn, token_out AS tokenOut, amount_in AS amountIn, amount_out AS amountOut, tx, queue_id AS queueId, rule, detail, seen, updated_at AS updatedAt";

export class Store {
  constructor(readonly db: DB) {
    db.exec(SCHEMA);
  }

  key(account: string): KeyRow | null {
    return (this.db.prepare("SELECT * FROM autopilot WHERE account = ?").get(account) as KeyRow | undefined) ?? null;
  }

  /** Keeps the first key ever made for an account: a second call never replaces it. */
  putKey(account: string, address: string, sealed: string, now: number): KeyRow {
    this.db.prepare("INSERT OR IGNORE INTO autopilot (account, address, sealed, enabled, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)").run(account, address.toLowerCase(), sealed, now, now);
    return this.key(account)!;
  }

  setEnabled(account: string, on: boolean, now: number, note: string | null = null): void {
    this.db.prepare("UPDATE autopilot SET enabled = ?, updated_at = ?, note = ? WHERE account = ?").run(on ? 1 : 0, now, note, account);
  }

  enabledAccounts(): KeyRow[] {
    return this.db.prepare("SELECT * FROM autopilot WHERE enabled = 1 ORDER BY account").all() as KeyRow[];
  }

  private strat(r: Record<string, any>): StrategyRow {
    return { account: r.account, kind: r.kind, params: JSON.parse(r.params), enabled: !!r.enabled, createdAt: r.created_at, updatedAt: r.updated_at, watch: r.watch ?? null, nextRunAt: r.next_run_at ?? null };
  }

  strategies(account: string): StrategyRow[] {
    return (this.db.prepare("SELECT * FROM autopilot_strategies WHERE account = ? ORDER BY kind").all(account) as Record<string, any>[]).map((r) => this.strat(r));
  }

  strategy(account: string, kind: AutopilotKind): StrategyRow | null {
    const r = this.db.prepare("SELECT * FROM autopilot_strategies WHERE account = ? AND kind = ?").get(account, kind) as Record<string, any> | undefined;
    return r ? this.strat(r) : null;
  }

  /** Creates or replaces the strategy of this kind. A change counts from now: nothing that was due before it runs. */
  setStrategy(account: string, kind: AutopilotKind, params: AutopilotParams, now: number): void {
    this.db
      .prepare("INSERT INTO autopilot_strategies (account, kind, params, enabled, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(account, kind) DO UPDATE SET params = excluded.params, enabled = 1, updated_at = excluded.updated_at, watch = NULL, next_run_at = NULL")
      .run(account, kind, JSON.stringify(params), now, now);
  }

  pauseStrategy(account: string, kind: AutopilotKind, enabled: boolean, now: number): boolean {
    return this.db.prepare("UPDATE autopilot_strategies SET enabled = ?, updated_at = ?, watch = NULL, next_run_at = NULL WHERE account = ? AND kind = ?").run(enabled ? 1 : 0, now, account, kind).changes > 0;
  }

  deleteStrategy(account: string, kind: AutopilotKind): boolean {
    return this.db.prepare("DELETE FROM autopilot_strategies WHERE account = ? AND kind = ?").run(account, kind).changes > 0;
  }

  watch(account: string, kind: AutopilotKind, watch: string, nextRunAt: number | null): void {
    this.db.prepare("UPDATE autopilot_strategies SET watch = ?, next_run_at = ? WHERE account = ? AND kind = ?").run(watch, nextRunAt, account, kind);
  }

  // ---------------------------------------------------------------- runs

  /** Writes a run under its slot. Null when that slot was already written (the run is not started again). */
  begin(r: { account: string; kind: RunRow["kind"]; slot: string; token: string | null; at: number; status: RunStatus; reason: string; reasonHash: string; tokenIn?: string; tokenOut?: string; amountIn?: string; rule?: string; detail?: string }): number | null {
    const x = this.db
      .prepare("INSERT OR IGNORE INTO autopilot_runs (account, kind, slot, token, at, status, reason, reason_hash, token_in, token_out, amount_in, rule, detail, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(r.account, r.kind, r.slot, r.token, r.at, r.status, r.reason, r.reasonHash.toLowerCase(), r.tokenIn ?? null, r.tokenOut ?? null, r.amountIn ?? null, r.rule ?? null, r.detail ?? null, r.at);
    return x.changes ? Number(x.lastInsertRowid) : null;
  }

  finish(id: number, now: number, r: { status: RunStatus; tx?: string | null; queueId?: number | null; amountOut?: string | null; rule?: string | null; detail?: string | null }): void {
    this.db.prepare("UPDATE autopilot_runs SET status = ?, tx = COALESCE(?, tx), queue_id = COALESCE(?, queue_id), amount_out = COALESCE(?, amount_out), rule = ?, detail = ?, updated_at = ? WHERE id = ?").run(r.status, r.tx ?? null, r.queueId ?? null, r.amountOut ?? null, r.rule ?? null, r.detail ?? null, now, id);
  }

  /** The same refusal again: the row is kept as one and counts how often it was seen. */
  again(id: number, now: number): void {
    this.db.prepare("UPDATE autopilot_runs SET seen = seen + 1, updated_at = ? WHERE id = ?").run(now, id);
  }

  hasSlot(account: string, kind: string, slot: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM autopilot_runs WHERE account = ? AND kind = ? AND slot = ?").get(account, kind, slot);
  }

  pending(account?: string): RunRow[] {
    return (account ? this.db.prepare(`SELECT ${RUN_COLS} FROM autopilot_runs WHERE status = 'pending' AND account = ? ORDER BY id`).all(account) : this.db.prepare(`SELECT ${RUN_COLS} FROM autopilot_runs WHERE status = 'pending' ORDER BY id`).all()) as RunRow[];
  }

  /** The newest run of a kind (and token, when given). */
  last(account: string, kind: string, token?: string | null): RunRow | null {
    const r = token ? this.db.prepare(`SELECT ${RUN_COLS} FROM autopilot_runs WHERE account = ? AND kind = ? AND token = ? ORDER BY id DESC LIMIT 1`).get(account, kind, token) : this.db.prepare(`SELECT ${RUN_COLS} FROM autopilot_runs WHERE account = ? AND kind = ? ORDER BY id DESC LIMIT 1`).get(account, kind);
    return (r as RunRow | undefined) ?? null;
  }

  runs(account: string, limit = 50): RunRow[] {
    return this.db.prepare(`SELECT ${RUN_COLS} FROM autopilot_runs WHERE account = ? ORDER BY id DESC LIMIT ?`).all(account, limit) as RunRow[];
  }

  // ---------------------------------------------------------------- signed changes

  /** True the first time a digest is seen; false when it was used before. */
  use(digest: string, expires: number, now: number): boolean {
    this.db.prepare("DELETE FROM autopilot_used WHERE expires < ?").run(now - 60);
    return this.db.prepare("INSERT OR IGNORE INTO autopilot_used (digest, expires) VALUES (?, ?)").run(digest.toLowerCase(), expires).changes > 0;
  }

  counts() {
    const one = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    return { accounts: one("SELECT COUNT(*) AS n FROM autopilot WHERE enabled = 1"), strategies: one("SELECT COUNT(*) AS n FROM autopilot_strategies s JOIN autopilot a ON a.account = s.account WHERE s.enabled = 1 AND a.enabled = 1"), runs: one("SELECT COUNT(*) AS n FROM autopilot_runs WHERE status IN ('done', 'queued')") };
  }
}
