#!/usr/bin/env bash
# Open the panel as a desktop app: make sure the server runs, then open it in its own Chrome window.
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${CLAUDE_PANEL_PORT:-4777}"
URL="http://127.0.0.1:$PORT"
PROFILE="$HOME/.local/share/claude-panel/chrome"
if [ "$(uname)" = Darwin ]; then
  "$DIR/start.sh" --no-open || exit 1
  # -W: wait until this Chrome (the panel's own profile) quits (Cmd+Q), then ask about the server.
  open -W -na "Google Chrome" --args --app="$URL" \
    --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check
  # Opened again while already open (Chrome handed it to the running one), or the panel was
  # already stopped from Preferences: nothing to ask.
  pgrep -f -- "--user-data-dir=$PROFILE" >/dev/null && exit 0
  curl -fs "$URL/api/state" -o /dev/null || exit 0
  if defaults read -g AppleLocale 2>/dev/null | grep -q '^es'; then
    MSG="Has cerrado Claude Panel. ¿Paras también el servidor? Si lo dejas encendido, las tareas siguen trabajando y te avisa si alguna te necesita."
    KEEP="Dejarlo encendido"; STOP="Parar el servidor"
  else
    MSG="You closed Claude Panel. Stop the server too? If you leave it on, tasks keep working and you get a notice when one needs you."
    KEEP="Leave it on"; STOP="Stop the server"
  fi
  ANSWER="$(osascript -e "button returned of (display dialog \"$MSG\" buttons {\"$STOP\", \"$KEEP\"} default button \"$KEEP\" with title \"Claude Panel\")" 2>/dev/null)"
  if [ "$ANSWER" = "$STOP" ]; then
    curl -fs -X POST -H "Content-Type: application/json" -H "Origin: $URL" -d '{"force":true}' "$URL/api/stop" -o /dev/null
  fi
  exit 0
fi
if ! curl -fs "$URL/api/state" -o /dev/null; then
  systemctl --user start claude-panel.service
  for _ in $(seq 1 20); do curl -fs "$URL/api/state" -o /dev/null && break; sleep 0.3; done
fi
exec google-chrome --app="$URL" --class=ClaudePanel \
  --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check
