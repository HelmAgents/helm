// Captures real answers from a running engine into test/fixtures/engine.json, for the stand-in engine the smoke tests
// serve. Run against the rehearsal's engine (scripts/dev.sh fork): node test/capture-fixtures.mjs http://127.0.0.1:8891 <account>
import { writeFileSync } from "node:fs";

const [base, account] = process.argv.slice(2);
if (!base || !account) throw new Error("usage: capture-fixtures.mjs <engine> <account>");
const get = async (p) => (await fetch(base + p)).json();
const post = async (p, b) => (await fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
const a = account.toLowerCase();
const fx = {
  account: a,
  "/api/deployment": await get("/api/deployment"),
  "/api/status": await get("/api/status"),
  "/api/feed": await get("/api/feed?limit=50"),
  "/api/prices": await get("/api/prices"),
  "/api/holds": await get("/api/holds?days=30"),
  "/api/compare": await get("/api/compare"),
  "/api/token": await get("/api/token"),
  "/api/accounts": await get("/api/accounts?owner=" + (await get("/api/accounts/" + a)).owner),
  ["/api/accounts/" + a]: await get("/api/accounts/" + a),
  ["/api/accounts/" + a + "/trades"]: await get("/api/accounts/" + a + "/trades?limit=100"),
  ["/api/accounts/" + a + "/queue"]: await get("/api/accounts/" + a + "/queue"),
  ["/api/accounts/" + a + "/alerts"]: await get("/api/accounts/" + a + "/alerts"),
  ["/api/accounts/" + a + "/series"]: await get("/api/accounts/" + a + "/series?days=30"),
  "practice:normal": await post("/api/practice/check", { preset: "normal", tokenIn: "USDG", tokenOut: "NVDA", amount: "200" }),
};
writeFileSync(new URL("./fixtures/engine.json", import.meta.url), JSON.stringify(fx, null, 1));
console.log("captured", Object.keys(fx).length, "answers");
