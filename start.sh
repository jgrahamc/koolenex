#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

# Serve frontend, API and WebSocket on one local port; no Vite server on 5173.
PORT=4000
HOST=127.0.0.1

node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 23 || (major === 23 && minor < 6)) { console.error("Koolenex requires Node.js 23.6 or newer."); process.exit(1); }'
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT is already occupied. Stop the existing service first; nothing was terminated." >&2
  exit 1
fi

ensure_deps() {
  local dir="$1" signature marker
  signature="$(cd "$dir" && cksum package.json package-lock.json | cksum | awk '{print $1 ":" $2}')-$(node -v)"
  marker="$dir/node_modules/.koolenex-deps-signature"
  if [[ ! -f "$marker" ]] || [[ "$(cat "$marker")" != "$signature" ]]; then
    echo "Installing dependencies: $dir"
    (cd "$dir" && npm ci --no-audit --no-fund --ignore-scripts)
    printf '%s\n' "$signature" > "$marker"
  fi
}

ensure_deps "$ROOT_DIR"
ensure_deps "$ROOT_DIR/client"
(cd "$ROOT_DIR/client" && npm run build)

APP_URL="http://$HOST:$PORT/"
echo "Koolenex: $APP_URL (Ctrl+C to stop)"

# Open the default browser only after the backend is actually ready.
# Keep the server in the foreground so Ctrl+C still shuts it down normally.
launcher_pid=$$
(
  for ((attempt=0; attempt<100; attempt++)); do
    kill -0 "$launcher_pid" 2>/dev/null || exit 0
    if curl --silent --fail --max-time 1 "${APP_URL}api/health" >/dev/null 2>&1; then
      open "$APP_URL" || echo "Open $APP_URL manually." >&2
      exit 0
    fi
    sleep 0.2
  done
  echo "Browser not opened: Koolenex did not become ready in time. Open $APP_URL manually once it starts." >&2
) &

# Open the viewer without automatically connecting to a physical KNX bus.
exec env HOST="$HOST" PORT="$PORT" KOOLENEX_AUTO_CONNECT=0 node server/index.ts
