// A stand-in engine for the smoke tests: real answers captured from the rehearsal's engine (test/fixtures/engine.json),
// served on the routes the site reads. `fresh` is an engine with no deployment and nothing read yet.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const fx = JSON.parse(readFileSync(new URL("./fixtures/engine.json", import.meta.url), "utf8"));

// Autopilot's answers in the engine's own shape (engine/src/autopilot/index.ts), for the captured account
const AP = "/api/accounts/" + fx.account + "/autopilot";
const KEY = "0x4a7d1e0b6c3f5a2988d0c1b2e3f4a5b6c7d8e9f0";
export const autopilot = {
  [AP]: {
    account: fx.account, available: true, trading: true, enabled: true, note: null, key: KEY, keyState: "not-added", gasWei: "2000000000000000", at: 1766400000,
    strategies: [
      { kind: "dca", enabled: true, params: { token: "NVDA", amountUsdg: "50", interval: "weekly", weekday: 0, hour: 14 }, watch: "Buys 50 USDG of NVDA every Monday at 14h UTC.", nextRunAt: 1766412000, updatedAt: 1766300000 },
      { kind: "exit", enabled: false, params: { rules: [{ token: "NVDA", takeProfitPct: 20, stopLossPct: 10 }] }, watch: "NVDA is +3.2% against its average cost. Sells at +20% or -10%.", nextRunAt: null, updatedAt: 1766300000 },
    ],
  },
  [AP + "/runs"]: {
    now: 1766400000,
    runs: [
      { id: 3, kind: "dca", token: "NVDA", at: 1766390000, status: "queued", queueStatus: "waiting", reason: "Autopilot DCA, weekly 400 USDG into NVDA. Run of 22 Dec 14h00 UTC.", rule: "QUEUE", detail: "Over a limit", tokenIn: "USDG", tokenOut: "NVDA", amountIn: "400000000", amountOut: null, tx: "0x" + "3".repeat(64), queueId: 2, seen: 1 },
      { id: 2, kind: "dip", token: "ETH", at: 1766380000, status: "refused", queueStatus: null, reason: "Autopilot buy the dip, ETH is 8.4% under its 7 day high, buying 20 USDG. Run of 22 Dec 11h13 UTC.", rule: "IsFrozen", detail: "The account is frozen. No trades until the owner unfreezes it.", tokenIn: "USDG", tokenOut: "ETH", amountIn: "20000000", amountOut: null, tx: null, queueId: null, seen: 2 },
      { id: 1, kind: "dca", token: "NVDA", at: 1766370000, status: "done", queueStatus: null, reason: "Autopilot DCA, weekly 50 USDG into NVDA. Run of 15 Dec 14h00 UTC.", rule: null, detail: null, tokenIn: "USDG", tokenOut: "NVDA", amountIn: "50000000", amountOut: "270000000000000000", tx: "0x" + "1".repeat(64), queueId: null, seen: 1 },
    ],
  },
};

export function startStub(port, { fresh = false } = {}) {
  const empty = {
    "/api/deployment": { deployed: false, factory: null, registry: null, router: null, token: null, splitter: null, burnPot: null, startBlock: "0" },
    "/api/feed": { trades: [] },
    "/api/compare": { makers: [], agents: [] },
    "/api/token": { deployed: false, splitter: null, burnPot: null, token: null, keeper: [] },
    "/api/status": { ...fx["/api/status"], deployed: false, counts: { accounts: 0, agents: 0, trades: 0, trades24h: 0, volume24hUsd: "0", waiting: 0, approved: 0, frozen: 0, reasons: 0, pushDevices: 0 } },
  };
  const s = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (code, body) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/healthz") return send(200, { ok: true });
    if (req.method === "POST" && url.pathname === "/api/practice/check") return send(200, fx["practice:normal"]);
    const body = (fresh && empty[url.pathname]) || fx[url.pathname] || (!fresh && autopilot[url.pathname]);
    if (!body) return send(404, { error: "not found" });
    send(200, body);
  });
  s.listen(port, "127.0.0.1");
  return s;
}
