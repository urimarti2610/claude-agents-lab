#!/usr/bin/env bash
# Start the panel server (if not running) and open it in the browser.
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${CLAUDE_PANEL_PORT:-4777}"
if ! curl -fs "http://127.0.0.1:$PORT/api/state" -o /dev/null; then
  setsid nohup python3 "$DIR/server.py" >/tmp/claude-panel-$USER.log 2>&1 &
  sleep 0.7
fi
xdg-open "http://127.0.0.1:$PORT" >/dev/null 2>&1 &
