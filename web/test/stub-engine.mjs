// A stand-in engine for the smoke tests: real answers captured from the rehearsal's engine (test/fixtures/engine.json),
// served on the routes the site reads. `fresh` is an engine with no deployment and nothing read yet.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const fx = JSON.parse(readFileSync(new URL("./fixtures/engine.json", import.meta.url), "utf8"));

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
    const body = (fresh && empty[url.pathname]) || fx[url.pathname];
    if (body === undefined) return send(404, { error: "not found" });
    send(200, body);
  });
  s.listen(port, "127.0.0.1");
  return s;
}
