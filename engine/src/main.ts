// Starts the engine and its API on the configured node.
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { makeClient, rpcUrls } from "./chain/client.js";
import { App } from "./app.js";
import { serve } from "./api.js";

const cfg = loadConfig();
const db = openDb(cfg.dbPath);
const client = makeClient();
const app = new App(db, client, cfg);
const server = serve(app, cfg.port, cfg.host);
console.log(`helm engine ${cfg.version} on ${cfg.host}:${cfg.port}, ${rpcUrls().length} node(s), ${cfg.contracts.factory ? "following the factory" : "no deployment set: prices, quotes and practice only"}`);
app.run();
const stop = () => {
  app.stop();
  server.close();
  db.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
