#!/usr/bin/env bash
# Open the panel as a desktop app: make sure the server runs, then open it in its own Chrome window.
PORT="${CLAUDE_PANEL_PORT:-4777}"
URL="http://127.0.0.1:$PORT"
if ! curl -fs "$URL/api/state" -o /dev/null; then
  systemctl --user start claude-panel.service
  for _ in $(seq 1 20); do curl -fs "$URL/api/state" -o /dev/null && break; sleep 0.3; done
fi
exec google-chrome --app="$URL" --class=ClaudePanel \
  --user-data-dir="$HOME/.local/share/claude-panel/chrome" --no-first-run --no-default-browser-check
