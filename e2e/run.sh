#!/usr/bin/env bash
# End-to-end suites against the production build, with Meta Graph, OpenAI and the
# Cloudflare Access JWKS served by a local mock (e2e/mock-server.cjs). Nothing is
# sent to the real services.
#
# Prerequisites:
#   - `npm run build` has run (uses .next/standalone)
#   - DATABASE_URL points at a THROWAWAY Postgres database with pgvector. It is reset.
#   - `psql` on PATH, or E2E_PG_CONTAINER=<docker container running that Postgres>
#
# Usage:  DATABASE_URL=postgresql://postgres:postgres@localhost:5432/comment_desk_e2e bash e2e/run.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
: "${DATABASE_URL:?Set DATABASE_URL to a throwaway pgvector database}"
case "$DATABASE_URL" in *e2e*|*test*|*localhost*|*127.0.0.1*) ;; *)
  echo "Refusing: DATABASE_URL does not look like a local or test database." >&2; exit 1 ;;
esac

export E2E_WORK_DIR="${E2E_WORK_DIR:-$(mktemp -d)}"
mkdir -p "$E2E_WORK_DIR"
echo "Logs: $E2E_WORK_DIR"
DEMO_PORT="${E2E_DEMO_PORT:-3105}"
LIVE_PORT="${E2E_LIVE_PORT:-3107}"
MOCK_PORT="${E2E_MOCK_PORT:-4599}"

# Standalone server needs its static assets next to it; never ship a local .env inside it.
cp -r .next/static .next/standalone/.next/
rm -f .next/standalone/.env

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=localhost" \
  -keyout "$E2E_WORK_DIR/tls-key.pem" -out "$E2E_WORK_DIR/tls-cert.pem" >/dev/null 2>&1

MOCK_PORT=$MOCK_PORT node e2e/mock-server.cjs > "$E2E_WORK_DIR/mock.log" 2>&1 &
MOCK_PID=$!
trap 'kill $MOCK_PID 2>/dev/null || true' EXIT

common_env() {
  export NODE_ENV=production
  export META_APP_SECRET=audit_app_secret_123
  export META_WEBHOOK_VERIFY_TOKEN=audit_verify_token
  export CRON_SECRET=audit_cron_secret_abcdef
  export TOKEN_ENCRYPTION_KEY=0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0
  export AUTH_INTERNAL_SECRET=e2e_internal_secret_0123456789abcdef0123
  export MOCK_PORT
  export NODE_OPTIONS="--require $ROOT/e2e/redirect-preload.cjs"
}

reset_db() {
  ( unset NODE_ENV NODE_OPTIONS; npx prisma migrate reset --force >/dev/null )
}

# Starts the standalone server in the background of the current (sub)shell and
# kills it when that shell exits. Env must already be exported.
start_app() { # $1 port, $2 log
  ( cd .next/standalone && PORT="$1" HOSTNAME=127.0.0.1 exec node server.js > "$2" 2>&1 ) &
  local app=$!
  trap "kill $app 2>/dev/null || true" EXIT
  for _ in $(seq 1 60); do
    curl -fsS "http://127.0.0.1:$1/api/healthz" >/dev/null 2>&1 && return 0
    kill -0 "$app" 2>/dev/null || break
    sleep 0.5
  done
  echo "App on :$1 did not start; log follows" >&2; cat "$2" >&2; return 1
}

status=0

echo "== Startup check: production without AUTH_INTERNAL_SECRET must refuse to start"
(
  common_env; unset AUTH_INTERNAL_SECRET; export AUTH_PROVIDER=none
  cd .next/standalone
  PORT=3199 HOSTNAME=127.0.0.1 node server.js > "$E2E_WORK_DIR/startup.log" 2>&1 &
  app=$!
  for _ in $(seq 1 40); do kill -0 "$app" 2>/dev/null || break; sleep 0.5; done
  if kill -0 "$app" 2>/dev/null; then kill "$app"; exit 99; fi
  wait "$app"
) && rc=0 || rc=$?
if [ "$rc" -ne 0 ] && [ "$rc" -ne 99 ] && grep -q "AUTH_INTERNAL_SECRET" "$E2E_WORK_DIR/startup.log"; then
  echo "PASS  server exits ($rc) with a clear AUTH_INTERNAL_SECRET error"
else
  echo "FAIL  expected a prompt non-zero exit naming AUTH_INTERNAL_SECRET (rc=$rc)"; cat "$E2E_WORK_DIR/startup.log"; status=1
fi

echo "== Demo suite (AUTH_PROVIDER=none, no Meta/OpenAI keys)"
reset_db
(
  common_env
  export AUTH_PROVIDER=none NONE_USER_EMAIL=dev@localhost ENABLE_SIMULATOR=true
  start_app "$DEMO_PORT" "$E2E_WORK_DIR/app-demo.log"
  node e2e/demo.test.mjs "http://127.0.0.1:$DEMO_PORT"
) || status=1

echo "== Live suite (Cloudflare Access JWT, Graph + OpenAI via mock)"
reset_db
(
  common_env
  export AUTH_PROVIDER=cloudflare-access CF_ACCESS_TEAM_DOMAIN="localhost:$((MOCK_PORT + 1))" CF_ACCESS_AUD=audit-aud
  export NODE_TLS_REJECT_UNAUTHORIZED=0
  export META_SYSTEM_USER_ACCESS_TOKEN=EAAB_audit_live_mode_token
  export OPENAI_API_KEY=sk-audit-0000000000000000000000000000
  export RECONCILE_DELETE_GRACE_MINUTES=0
  start_app "$LIVE_PORT" "$E2E_WORK_DIR/app-live.log"
  node e2e/live.test.mjs "http://127.0.0.1:$LIVE_PORT"
) || status=1

echo
[ "$status" -eq 0 ] && echo "E2E: all suites passed" || echo "E2E: FAILED (logs in $E2E_WORK_DIR)"
exit "$status"
