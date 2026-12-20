#!/usr/bin/env bash
# Runs Helm on this machine. Ctrl-C stops everything it started.
#
#   scripts/dev.sh          the engine reading Robinhood Chain (read only: no deployment yet, so prices, quotes, practice
#                           and the 30 day history; the keeper simulates only) and the site
#   scripts/dev.sh fork     the full rehearsal on a local fork (every check, nothing seeded), then kept running with a
#                           showcase account, its engine on the fork, and the site reading it
#
# Ports: site 3600, engine 8890 (8891 on the fork), anvil 8646, read-only proxy 8603.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.foundry/bin:$PATH"
MODE=${1:-mainnet}
LOGS="$ROOT/.local-run"; mkdir -p "$LOGS"
pids=()
stop() { for p in "${pids[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null || true; done; }
trap stop EXIT INT TERM
up() { for _ in $(seq 1 600); do curl -s -o /dev/null "$1" && return 0; sleep 1; done; echo "$1 did not answer"; exit 1; }

(cd "$ROOT" && npm run build -w packages/sdk > "$LOGS/sdk.log" 2>&1)
if [ "$MODE" = fork ]; then
  echo "1/2  the rehearsal on a local fork, kept running (engine on 8891); this reads the real chain and takes a few minutes"
  (cd "$ROOT/engine" && nice -n 10 npx tsx scripts/rehearsal.ts --keep) > "$LOGS/rehearsal.log" 2>&1 & pids+=($!)
  for _ in $(seq 1 1800); do grep -q "kept running" "$LOGS/rehearsal.log" 2>/dev/null && break; sleep 1; done
  grep -E "^(ok|FAIL) |checks passed|showcase account" "$LOGS/rehearsal.log" || true
  ENGINE=http://127.0.0.1:8891; RPC=http://127.0.0.1:8646
else
  echo "1/2  the engine, reading Robinhood Chain (read only)"
  (cd "$ROOT/engine" && HELM_HOST=127.0.0.1 PORT=8890 nice -n 10 npx tsx src/main.ts) > "$LOGS/engine.log" 2>&1 & pids+=($!)
  up http://127.0.0.1:8890/healthz
  ENGINE=http://127.0.0.1:8890; RPC=https://rpc.mainnet.chain.robinhood.com
fi
echo "2/2  the site (a production build)"
(cd "$ROOT/web" && ENGINE_URL=$ENGINE RPC_URL=$RPC NEXT_TELEMETRY_DISABLED=1 BUILD_CPUS=2 nice -n 10 npx next build > "$LOGS/web-build.log" 2>&1)
(cd "$ROOT/web" && ENGINE_URL=$ENGINE RPC_URL=$RPC NEXT_TELEMETRY_DISABLED=1 nice -n 10 npx next start -H 127.0.0.1 -p 3600) > "$LOGS/web.log" 2>&1 & pids+=($!)
up http://127.0.0.1:3600/own-risk
echo "ready: site http://127.0.0.1:3600, engine $ENGINE/api/status, logs in $LOGS"
wait
