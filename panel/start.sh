#!/usr/bin/env bash
# Start the panel server (if not running) and open it in the browser.
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${CLAUDE_PANEL_PORT:-4777}"
if ! curl -fs "http://127.0.0.1:$PORT/api/state" -o /dev/null; then
  (cd "$DIR" && setsid nohup node server.mjs >"/tmp/claude-panel-$USER.log" 2>&1 &)
  for _ in 1 2 3 4 5 6 7 8 9 10; do curl -fs "http://127.0.0.1:$PORT/api/state" -o /dev/null && break; sleep 0.3; done
fi
xdg-open "http://127.0.0.1:$PORT" >/dev/null 2>&1 &
