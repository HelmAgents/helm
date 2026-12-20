// The Helm engine's public read API, typed. Every amount comes back as a decimal string of the smallest unit.
export interface TradeRow {
  account: string;
  agent: string;
  agentLabel: string | null;
  tokenIn: string;
  tokenOut: string;
  symbolIn: string;
  symbolOut: string;
  amountIn: string;
  amountOut: string;
  decimalsIn: number;
  decimalsOut: number;
  usd: string;
  venue: number;
  pool: string;
  reason: string | null;
  reasonHash: string;
  tx: string;
  block: number;
  time: number;
  kind: "trade" | "queued" | "approved";
}

export class EngineApi {
  constructor(readonly base: string) {
    this.base = base.replace(/\/+$/, "");
  }

  private async get<T>(path: string): Promise<T> {
    const r = await fetch(`${this.base}${path}`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`engine ${path}: ${r.status}`);
    return (await r.json()) as T;
  }

  async postReason(body: { account: string; tx: string; reason: string; signature: string }) {
    const r = await fetch(`${this.base}/api/reasons`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`engine refused the reason: ${r.status} ${await r.text()}`);
    return r.json();
  }

  trades(account: string, limit = 20) {
    return this.get<{ trades: TradeRow[] }>(`/api/accounts/${account}/trades?limit=${limit}`);
  }
  feed(limit = 50) {
    return this.get<{ trades: TradeRow[] }>(`/api/feed?limit=${limit}`);
  }
  account(account: string) {
    return this.get<Record<string, unknown>>(`/api/accounts/${account}`);
  }
  status() {
    return this.get<Record<string, unknown>>(`/api/status`);
  }
  prices() {
    return this.get<{ at: number; prices: { token: string; symbol: string; price: string; updatedAt: number }[] }>(`/api/prices`);
  }
}
