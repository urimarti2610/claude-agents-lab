# claude-agents-lab

Sandbox to try Claude Code's agent view + notifications before touching global config.

Config lives only in `.claude/settings.json` (project scope):
- `preferredNotifChannel: terminal_bell`: bell when Claude waits.
- `Notification` hook: desktop notification via `.claude/hooks/notify.sh` (log in `/tmp/claude-notify-$USER.log`).
- `worktree.bgIsolation: none`: background sessions work on the current branch, no `.claude/worktrees/`.

## Panel (`panel/`)
Local web page (127.0.0.1 only) to run and talk to Claude Code tasks per project in `~/dev`: live status, permission/question cards, permission mode per task, spend, resume in a terminal. See `PRODUCT.md`.

Requirements: Node 18+, pnpm, `claude` in `PATH`, `python3` (terminal view), optional `gh`.

```sh
panel/start.sh   # installs deps if missing, starts the server if not running, opens the browser
```
- URL: http://127.0.0.1:4777 (change with `CLAUDE_PANEL_PORT`).
- Projects folder: `~/dev` (change with `CLAUDE_PANEL_DEV`).
- Language: Spanish or English, in Preferences (gear icon). Defaults to the browser language.
- Data: `~/.local/share/claude-panel/`. Log: `$TMPDIR/claude-panel-$USER.log`.
- Stop: `kill $(lsof -ti tcp:4777 -sTCP:LISTEN)`.
- Install as an app: in Chrome/Edge, the install icon in the address bar (or ⋮ → Cast, save and share → Install page as app). The server must be running for the app to load.
- `panel/app.sh`: Linux only, opens it as a Chrome app window via a `claude-panel` systemd user service.

## Try it
1. `claude agents --cwd ~/dev/claude-agents-lab`: panel.
2. In another tab: `cd ~/dev/claude-agents-lab && git switch -c test-1 && claude --bg "add a fizzbuzz.py and commit it"`.
3. Ask something that needs permission, check the desktop notification.
4. `bin/cc`: recent projects menu.
