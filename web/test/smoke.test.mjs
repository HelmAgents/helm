// The site against a stand-in engine (real answers captured from the rehearsal): every page answers, the chrome is on
// every page, and no page carries a long dash, an emoji, a sample label, the token's division or another chain. Then
// the same pages against an engine with nothing deployed yet: they still answer, with empty states that say why.
// Builds the site first if there is no build.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startStub } from "./stub-engine.mjs";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");
const fx = JSON.parse(readFileSync(join(WEB, "test", "fixtures", "engine.json"), "utf8"));
const PORTS = { stub: 8981, stub2: 8982, site: 3981, site2: 3982 };
const SITE = "http://127.0.0.1:" + PORTS.site;
const SITE2 = "http://127.0.0.1:" + PORTS.site2;
let stub, stub2, site, site2;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function up(url) {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    await sleep(500);
  }
  throw new Error(url + " did not start");
}
const start = (port, engine) => spawn("npx", ["next", "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: WEB, env: { ...process.env, ENGINE_URL: engine, NEXT_TELEMETRY_DISABLED: "1" }, stdio: "ignore" });

before(async () => {
  if (!existsSync(join(WEB, ".next", "BUILD_ID"))) execFileSync("nice", ["-n", "10", "npx", "next", "build"], { cwd: WEB, env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", BUILD_CPUS: "2" }, stdio: "ignore" });
  stub = startStub(PORTS.stub);
  stub2 = startStub(PORTS.stub2, { fresh: true });
  site = start(PORTS.site, "http://127.0.0.1:" + PORTS.stub);
  site2 = start(PORTS.site2, "http://127.0.0.1:" + PORTS.stub2);
  await up(SITE + "/own-risk");
  await up(SITE2 + "/own-risk");
});

after(() => {
  site?.kill();
  site2?.kill();
  stub?.close();
  stub2?.close();
});

const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const A = "?account=" + fx.account;
const PAGES = ["/", "/how-it-works", "/feed", "/practice", "/compare", "/token", "/status", "/docs", "/docs/rules", "/docs/autopilot", "/docs/mcp", "/docs/sdk", "/docs/python", "/docs/adapters", "/docs/api", "/docs/contracts", "/own-risk", "/terms", "/privacy", "/app", "/app/create", "/app" + A, "/app/agents" + A, "/app/autopilot" + A, "/app/feed" + A, "/app/approvals" + A, "/app/rules" + A, "/app/portfolio" + A];

test("every page answers with the header and footer chrome", async () => {
  for (const base of [SITE, SITE2]) {
    for (const p of PAGES) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, base + p);
      const html = await r.text();
      assert.match(html, /class="logo day" src="\/logo.png"/, p + ": logo");
      assert.match(html, /aria-label="GitHub"/, p + ": GitHub");
      assert.match(html, /aria-label="X"/, p + ": X");
      assert.match(html, />Buy \$HELM</, p + ": buy");
      assert.match(html, /id="theme"/, p + ": theme switch");
      assert.match(html, /href="\/own-risk"/, p + ": own risk link");
      assert.doesNotMatch(html, /class="top"[^>]*sticky/, p + ": header never sticky");
    }
  }
});

test("copy rules hold on every page", async () => {
  for (const base of [SITE, SITE2]) {
    for (const p of PAGES) {
      const t = text(await (await fetch(base + p)).text());
      assert.doesNotMatch(t, /[\u2014\u2013]/, p + ": long or medium dash");
      assert.doesNotMatch(t, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, p + ": emoji");
      assert.doesNotMatch(t, /\b(sample data|demo|placeholder|lorem)\b/i, p + ": sample label");
      assert.doesNotMatch(t, /value accrual/i, p + ": value accrual");
      assert.doesNotMatch(t, /\b80\s*\/\s*20\b|\b80\s?%/, p + ": the division");
      assert.doesNotMatch(t, /\bBase\b|\bSolana\b|\bArbitrum\b/, p + ": another chain");
    }
  }
});

test("the homepage is design A with the hero photo and every chapter", async () => {
  const html = await (await fetch(SITE + "/")).text();
  assert.match(html, /\/img\/hero-day\.jpg/);
  assert.match(html, /\/img\/hero-night\.jpg/);
  for (const id of ["how", "rules", "safety", "feed", "agents", "compare", "practice", "builders", "token"]) assert.match(html, new RegExp('id="' + id + '"'), "chapter " + id);
  assert.match(html, /Put your AI at the wheel/);
  assert.match(html, /class="screens/);
});

test("the account pages show the engine's real data", async () => {
  const a = fx["/api/accounts/" + fx.account];
  const html = text(await (await fetch(SITE + "/app" + A)).text());
  for (const g of a.agents.filter((x) => x.active)) assert.match(html, new RegExp(g.label), "agent " + g.label);
  const feed = text(await (await fetch(SITE + "/app/feed" + A)).text());
  const t = fx["/api/accounts/" + fx.account + "/trades"].trades.find((x) => x.reason);
  if (t) assert.ok(feed.includes(t.reason.slice(0, 30)), "a reason is shown");
});

test("the Autopilot page shows the key's limits, every strategy and each run's outcome", async () => {
  const html = await (await fetch(SITE + "/app/autopilot" + A)).text();
  const t = text(html);
  assert.match(t, /This key can only trade inside your rules, and you can revoke it at any time/);
  for (const name of ["Buy on a schedule", "Keep a mix", "Buy when it drops", "Sell at a gain or a loss"]) assert.ok(t.includes(name), "strategy card " + name);
  assert.equal((html.match(/role="switch"/g) || []).length, 4, "a switch on each of the four cards");
  assert.match(html, /role="switch" aria-checked="true" aria-label="DCA on"/);
  assert.match(html, /role="switch" aria-checked="false" aria-label="Exit rules off"/);
  assert.ok(t.includes("Buys 50 USDG of NVDA every Monday at 14h UTC."), "the next run");
  assert.ok(t.includes("Autopilot DCA, weekly 50 USDG into NVDA."), "a run's reason");
  for (const outcome of ["Done", "Waiting for approval", "Refused"]) assert.ok(t.includes(outcome), "outcome " + outcome);
  assert.ok(t.includes("Rule IsFrozen."), "the rule that refused");
  assert.doesNotMatch(html, /sealed|privateKey/);
  assert.match(html, /href="\/app\/autopilot\?account=/, "the tab in the account's menu");
  // an engine without Autopilot: the page says so and the other pages carry on
  const off = text(await (await fetch(SITE2 + "/app/autopilot" + A)).text());
  assert.match(off, /Autopilot is not running here yet|No Helm account at this address/);
});

test("an owner's signed Autopilot change reaches the engine; nothing else is let through", async () => {
  const r = await fetch(SITE + "/api/engine/accounts/" + fx.account + "/autopilot", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.notEqual(r.status, 404, "the proxy passes it on (the stand-in engine answers)");
  assert.equal((await fetch(SITE + "/api/engine/accounts/" + fx.account + "/autopilot/runs", { method: "POST", body: "{}" })).status, 404);
  assert.equal((await fetch(SITE + "/api/engine/accounts/" + fx.account, { method: "POST", body: "{}" })).status, 404);
  assert.equal((await fetch(SITE + "/api/engine/accounts/nope/autopilot", { method: "POST", body: "{}" })).status, 404);
});

test("an engine with nothing deployed gives empty states that say why", async () => {
  const t = text(await (await fetch(SITE2 + "/feed")).text());
  assert.match(t, /not on chain yet|No trades yet/);
  const tok = text(await (await fetch(SITE2 + "/token")).text());
  assert.match(tok, /deployed before/);
});

test("the engine proxy passes reads, refuses other writes and odd paths", async () => {
  assert.equal((await fetch(SITE + "/api/engine/status")).status, 200);
  assert.equal((await fetch(SITE + "/api/engine/../../etc/passwd")).status === 200, false);
  assert.equal((await fetch(SITE + "/api/engine/accounts", { method: "POST", body: "{}" })).status, 404);
  const rpc = await (await fetch(SITE + "/api/rpc", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: ["0x00"] }) })).json();
  assert.match(rpc.error.message, /reads only/);
});

test("unknown pages give the designed 404", async () => {
  const r = await fetch(SITE + "/nowhere-at-all");
  assert.equal(r.status, 404);
  assert.match(await r.text(), /Nothing here/);
});
