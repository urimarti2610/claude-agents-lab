# claude-agents-lab

Sandbox to try Claude Code's agent view + notifications before touching global config.

Config lives only in `.claude/settings.json` (project scope):
- `preferredNotifChannel: terminal_bell`: bell when Claude waits.
- `Notification` hook: desktop notification via `.claude/hooks/notify.sh` (log in `/tmp/claude-notify-$USER.log`).
- `worktree.bgIsolation: none`: background sessions work on the current branch, no `.claude/worktrees/`.

## Try it
1. `claude agents --cwd ~/dev/claude-agents-lab`: panel.
2. In another tab: `cd ~/dev/claude-agents-lab && git switch -c test-1 && claude --bg "add a fizzbuzz.py and commit it"`.
3. Ask something that needs permission, check the desktop notification.
4. `bin/cc`: recent projects menu.
