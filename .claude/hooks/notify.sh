#!/usr/bin/env bash
# Desktop notification for Claude Code Notification events.
# Reads the hook JSON from stdin; shows project folder + message.
input=$(cat)
type=$(jq -r '.notification_type // .matcher // "notification"' <<<"$input" 2>/dev/null)
msg=$(jq -r '.message // empty' <<<"$input" 2>/dev/null)
proj=$(basename "${CLAUDE_PROJECT_DIR:-$PWD}")
case "$type" in
  permission_prompt|elicitation_dialog|agent_needs_input) urgency=critical; title="❓ $proj necesita respuesta" ;;
  agent_completed) urgency=normal; title="✅ $proj terminó" ;;
  *) urgency=normal; title="💤 $proj esperando" ;;
esac
notify-send -a "Claude Code" -u "$urgency" "$title" "${msg:-$type}" 2>/dev/null || true
# Debug log, to verify which fields arrive:
echo "$(date '+%F %T') $input" >> /tmp/claude-notify-$USER.log
exit 0
