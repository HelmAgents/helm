// Engine settings, all from the environment. Contract addresses come one by one (HELM_FACTORY, ...) or from an address
// file written by the deploy script (HELM_ADDRESSES_FILE=contracts/broadcast/local.env).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ENGINE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
  return out;
}

const isAddr = (s: string | undefined): s is string => !!s && /^0x[0-9a-fA-F]{40}$/.test(s);

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const file = env.HELM_ADDRESSES_FILE && existsSync(env.HELM_ADDRESSES_FILE) ? parseEnvFile(readFileSync(env.HELM_ADDRESSES_FILE, "utf8")) : {};
  const pick = (k: string) => {
    const v = env[k] || file[k];
    return isAddr(v) ? (v.toLowerCase() as `0x${string}`) : null;
  };
  return {
    contracts: {
      factory: pick("HELM_FACTORY"),
      registry: pick("HELM_REGISTRY"),
      router: pick("HELM_ROUTER"),
      token: pick("HELM_TOKEN"),
      splitter: pick("HELM_SPLITTER"),
      burnPot: pick("HELM_BURN_POT"),
    },
    startBlock: BigInt(env.HELM_START_BLOCK || file.HELM_START_BLOCK || "0"),
    dbPath: env.HELM_DB_PATH || join(ENGINE_DIR, "data", "helm.sqlite"),
    port: Number(env.PORT || 8890),
    host: env.HELM_HOST || "0.0.0.0",
    pollMs: Math.max(1000, Number(env.HELM_POLL_MS || 4000)),
    /** blocks per log query; the public node answers 100,000 reliably */
    logSpan: BigInt(env.HELM_LOG_SPAN || "100000"),
    keeperKey: env.HELM_KEEPER_KEY || "",
    keeperAccount: env.HELM_KEEPER_ACCOUNT || "",
    keeperSend: env.HELM_KEEPER_SEND === "1",
    /** Autopilot (src/autopilot): the secret its keys are sealed with, whether this host may trade with them, and how
     *  often it looks at the strategies */
    autopilotSecret: env.HELM_AUTOPILOT_SECRET || "",
    autopilotSend: env.HELM_AUTOPILOT_SEND === "1",
    autopilotMs: Math.max(2000, Number(env.HELM_AUTOPILOT_MS || 30_000)),
    alertWebhook: env.HELM_ALERT_WEBHOOK || "",
    /** where a tapped approval push opens (the site's approvals inbox) */
    siteUrl: (env.HELM_SITE_URL || "https://helmprotocol.fun").replace(/\/+$/, ""),
    vapidSubject: env.HELM_VAPID_SUBJECT || "https://helmprotocol.fun",
    version: env.HELM_VERSION || "dev",
  };
}

export type Config = ReturnType<typeof loadConfig>;
