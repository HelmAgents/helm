// Phase 41: alerts. An alert is a plain sentence with a level, worked out each turn from what the engine already knows.
// Engine alerts (the chain stopped moving, the keeper is short of gas or failing, a part keeps failing) go to the status
// page and, once each, to HELM_ALERT_WEBHOOK when set (any service that takes a JSON POST; never a chat app). Account
// alerts (an automatic freeze, a queued trade about to expire) are listed per account for the app.
import type { DB } from "./db.js";

export interface Alert {
  key: string;
  level: "info" | "warn" | "error";
  message: string;
  since: number;
}

export interface AlertInputs {
  now: number;
  headAgeSeconds: number | null;
  keeperMode: string;
  keeperBalanceWei: bigint | null;
  failing: { job: string; count: number; detail: string }[];
  stageErrors: { stage: string; message: string; seconds: number }[];
  pricesAgeSeconds: number | null;
}

export const LOW_GAS_WEI = 2_000_000_000_000_000n; // 0.002 ETH

export function computeAlerts(x: AlertInputs): Omit<Alert, "since">[] {
  const out: Omit<Alert, "since">[] = [];
  if (x.headAgeSeconds === null || x.headAgeSeconds > 120) out.push({ key: "head", level: "error", message: "The engine has not read a new block for over two minutes." });
  if (x.pricesAgeSeconds !== null && x.pricesAgeSeconds > 600) out.push({ key: "prices", level: "warn", message: "Prices have not been read for over ten minutes." });
  if (x.keeperMode !== "read-only" && x.keeperBalanceWei !== null && x.keeperBalanceWei < LOW_GAS_WEI) out.push({ key: "gas", level: "warn", message: "The keeper wallet has less than 0.002 ETH for gas." });
  for (const f of x.failing) if (f.count >= 3) out.push({ key: `fail:${f.job}`, level: "error", message: `The ${f.job} job failed ${f.count} times in a row: ${f.detail}` });
  for (const s of x.stageErrors) if (s.seconds < 600) out.push({ key: `stage:${s.stage}`, level: "warn", message: `The ${s.stage} part failed: ${s.message}` });
  return out;
}

export class Alerts {
  active = new Map<string, Alert>();

  constructor(private webhook: string) {}

  async update(next: Omit<Alert, "since">[], now: number): Promise<Alert[]> {
    const keys = new Set(next.map((a) => a.key));
    for (const k of [...this.active.keys()]) if (!keys.has(k)) this.active.delete(k);
    const fresh: Alert[] = [];
    for (const a of next) {
      if (!this.active.has(a.key)) {
        const al = { ...a, since: now };
        this.active.set(a.key, al);
        fresh.push(al);
      }
    }
    if (fresh.length && this.webhook) {
      try {
        await fetch(this.webhook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: "helm-engine", alerts: fresh }), signal: AbortSignal.timeout(5000) });
      } catch {
        /* an alert that cannot be posted still shows on the status page */
      }
    }
    return [...this.active.values()];
  }
}

const FREEZE_WHY = ["", "the owner froze it", "the guardian froze it", "it lost more than its loss limit", "its agents traded too fast"];

/** What an owner should know about one account right now. */
export function accountAlerts(db: DB, account: string, now = Math.floor(Date.now() / 1000)): Alert[] {
  const out: Alert[] = [];
  const a = db.prepare("SELECT frozen, frozen_reason FROM accounts WHERE address = ?").get(account) as { frozen: number; frozen_reason: number } | undefined;
  if (a?.frozen) {
    const f = db.prepare("SELECT time FROM freezes WHERE account = ? ORDER BY block DESC LIMIT 1").get(account) as { time: number } | undefined;
    out.push({ key: "frozen", level: a.frozen_reason >= 3 ? "error" : "warn", message: `Frozen: ${FREEZE_WHY[a.frozen_reason] ?? "frozen"}. Agents cannot trade until you unfreeze it. Withdrawals still work.`, since: f?.time ?? now });
  }
  const waiting = db.prepare("SELECT id, expires_at FROM queue WHERE account = ? AND status = 'waiting' AND expires_at > ? ORDER BY expires_at").all(account, now) as { id: number; expires_at: number }[];
  for (const q of waiting) {
    const mins = Math.max(1, Math.round((q.expires_at - now) / 60));
    out.push({ key: `queue:${q.id}`, level: mins <= 10 ? "warn" : "info", message: `Trade ${q.id} is waiting for your approval and expires in ${mins} minute${mins === 1 ? "" : "s"}.`, since: now });
  }
  const expiring = db.prepare("SELECT label, config FROM agents WHERE account = ? AND active = 1").all(account) as { label: string; config: string }[];
  for (const g of expiring) {
    const exp = Number(JSON.parse(g.config).expiresAt ?? 0);
    if (exp > now && exp - now < 3 * 86_400) out.push({ key: `expiry:${g.label}`, level: "info", message: `${g.label}'s key expires in ${Math.ceil((exp - now) / 86_400)} day(s).`, since: now });
  }
  return out;
}
