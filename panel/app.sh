#!/usr/bin/env bash
# Open the panel as a desktop app: make sure the server runs, then open it in its own Chrome window.
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${CLAUDE_PANEL_PORT:-4777}"
URL="http://127.0.0.1:$PORT"
PROFILE="$HOME/.local/share/claude-panel/chrome"
if [ "$(uname)" = Darwin ]; then
  "$DIR/start.sh" --no-open || exit 1
  exec open -na "Google Chrome" --args --app="$URL" \
    --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check
fi
if ! curl -fs "$URL/api/state" -o /dev/null; then
  systemctl --user start claude-panel.service
  for _ in $(seq 1 20); do curl -fs "$URL/api/state" -o /dev/null && break; sleep 0.3; done
fi
exec google-chrome --app="$URL" --class=ClaudePanel \
  --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check
