// Phase 39: approval requests to the owner's phone, by web push (the browser's own standard with VAPID keys; no app,
// no chat service). The owner turns it on from the approvals page: the browser makes a push subscription and the owner's
// wallet signs one message saying which account it is for. When the reader sees a Queued event, every browser
// subscribed to that account gets "Approval needed" with the trade in one sentence; tapping it opens the inbox.
import webpush from "web-push";
import { recoverMessageAddress } from "viem";
import { formatUnits } from "@helmprotocol/sdk";
import { getMeta, setMeta, type DB } from "./db.js";
import type { PriceReader } from "./prices.js";

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export type Sender = (sub: Subscription, payload: string, ttl: number) => Promise<{ statusCode: number }>;

export function subscribeMessage(account: string, endpoint: string): string {
  return `Helm approvals on this device\naccount ${account.toLowerCase()}\ndevice ${endpoint.slice(-24)}`;
}

export class Push {
  readonly publicKey: string;
  private send: Sender;

  constructor(
    private db: DB,
    private prices: PriceReader,
    private siteUrl: string,
    subject: string,
    env: NodeJS.ProcessEnv = process.env,
    sender?: Sender,
  ) {
    let pub = env.HELM_VAPID_PUBLIC || getMeta(db, "vapid_public");
    let priv = env.HELM_VAPID_PRIVATE || getMeta(db, "vapid_private");
    if (!pub || !priv) {
      const k = webpush.generateVAPIDKeys();
      pub = k.publicKey;
      priv = k.privateKey;
      setMeta(db, "vapid_public", pub);
      setMeta(db, "vapid_private", priv);
    }
    this.publicKey = pub;
    const details = { subject: subject.startsWith("http") || subject.startsWith("mailto:") ? subject : `https://${subject}`, publicKey: pub, privateKey: priv };
    this.send = sender ?? ((sub, payload, ttl) => webpush.sendNotification(sub, payload, { TTL: ttl, vapidDetails: details, timeout: 10_000 }) as Promise<{ statusCode: number }>);
  }

  async subscribe(body: unknown, now = Math.floor(Date.now() / 1000)) {
    const b = body as { account?: string; subscription?: Subscription; signature?: string };
    if (!b?.account || !/^0x[0-9a-fA-F]{40}$/.test(b.account)) throw new Error("account must be an address");
    const s = b.subscription;
    if (!s || typeof s.endpoint !== "string" || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) throw new Error("not a push subscription");
    if (typeof b.signature !== "string" || !/^0x[0-9a-fA-F]+$/.test(b.signature)) throw new Error("signature missing");
    const account = b.account.toLowerCase();
    const row = this.db.prepare("SELECT owner FROM accounts WHERE address = ?").get(account) as { owner: string } | undefined;
    if (!row) throw new Error("no such account");
    const signer = (await recoverMessageAddress({ message: subscribeMessage(account, s.endpoint), signature: b.signature as `0x${string}` })).toLowerCase();
    if (signer !== row.owner) throw new Error("only the account's owner can turn on its approval pushes");
    this.db
      .prepare("INSERT OR REPLACE INTO push_subs (endpoint, account, owner, p256dh, auth, created_at, failures) VALUES (?, ?, ?, ?, ?, ?, 0)")
      .run(s.endpoint, account, signer, s.keys.p256dh, s.keys.auth, now);
    return { ok: true };
  }

  unsubscribe(endpoint: string) {
    this.db.prepare("DELETE FROM push_subs WHERE endpoint = ?").run(endpoint);
    return { ok: true };
  }

  count(account?: string): number {
    const r = (account ? this.db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE account = ?").get(account) : this.db.prepare("SELECT COUNT(*) AS n FROM push_subs").get()) as { n: number };
    return r.n;
  }

  /** The sentence a person reads on the lock screen. */
  sentence(q: { agentLabel: string | null; tokenIn: string; tokenOut: string; amountIn: bigint; usd: bigint }): string {
    const who = q.agentLabel || "An agent";
    const amt = formatUnits(q.amountIn, this.prices.decimals(q.tokenIn) ?? 18, 4);
    const usd = formatUnits(q.usd, 6, 0);
    const sin = this.prices.symbol(q.tokenIn);
    const sout = this.prices.symbol(q.tokenOut);
    // into the dollar token it is a sale; anything else is a buy
    if (sout === "USDG") return `${who} wants to sell ${amt} ${sin} for USDG (about $${usd}), above your limit.`;
    return `${who} wants to buy ${sout} with ${amt} ${sin} (about $${usd}), above your limit.`;
  }

  /** Sends one push per subscribed browser for a queued trade that has not been pushed yet. */
  async notify(account: string, id: number, now = Math.floor(Date.now() / 1000)): Promise<{ sent: number; failed: number }> {
    const q = this.db
      .prepare("SELECT q.*, a.label FROM queue q LEFT JOIN agents a ON a.account = q.account AND a.key = q.agent WHERE q.account = ? AND q.id = ?")
      .get(account, id) as Record<string, any> | undefined;
    if (!q || q.pushed || q.status !== "waiting" || q.expires_at <= now) return { sent: 0, failed: 0 };
    this.db.prepare("UPDATE queue SET pushed = 1 WHERE account = ? AND id = ?").run(account, id);
    const subs = this.db.prepare("SELECT * FROM push_subs WHERE account = ?").all(account) as Record<string, any>[];
    const body = this.sentence({ agentLabel: q.label, tokenIn: q.token_in, tokenOut: q.token_out, amountIn: BigInt(q.amount_in), usd: BigInt(q.usd) });
    const payload = JSON.stringify({ title: "Approval needed", body, url: `${this.siteUrl}/app/approvals?account=${account}&id=${id}`, tag: `${account}:${id}`, expiresAt: q.expires_at });
    let sent = 0;
    let failed = 0;
    for (const s of subs) {
      try {
        await this.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, Math.max(60, q.expires_at - now));
        sent++;
      } catch (e) {
        failed++;
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) this.unsubscribe(s.endpoint);
        else this.db.prepare("UPDATE push_subs SET failures = failures + 1 WHERE endpoint = ?").run(s.endpoint);
      }
    }
    this.db.prepare("INSERT INTO push_log (at, account, queue_id, sent, failed) VALUES (?, ?, ?, ?, ?)").run(now, account, id, sent, failed);
    return { sent, failed };
  }
}
