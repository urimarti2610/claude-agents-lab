#!/usr/bin/env bash
# Start the panel server (if not running) and open it in the browser (--no-open: only the server). Linux and macOS.
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${CLAUDE_PANEL_PORT:-4777}"
URL="http://127.0.0.1:$PORT"
TMPD="${TMPDIR:-/tmp}"; LOG="${TMPD%/}/claude-panel-$USER.log"
if ! curl -fs "$URL/api/state" -o /dev/null; then
  [ -d "$DIR/node_modules" ] || (cd "$DIR" && pnpm install --frozen-lockfile --silent) || exit 1
  (cd "$DIR" && nohup node server.mjs >"$LOG" 2>&1 &)
  for _ in $(seq 1 20); do curl -fs "$URL/api/state" -o /dev/null && break; sleep 0.3; done
  curl -fs "$URL/api/state" -o /dev/null || { echo "Panel did not start, see $LOG"; exit 1; }
fi
echo "Panel at $URL (log: $LOG)"
[ "$1" = --no-open ] && exit 0
if command -v open >/dev/null; then open "$URL"; else xdg-open "$URL" >/dev/null 2>&1 & fi
