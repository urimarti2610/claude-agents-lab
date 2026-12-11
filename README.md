# claude-agents-lab

Sandbox to try Claude Code's agent view + notifications before touching global config.

Config lives only in `.claude/settings.json` (project scope):
- `preferredNotifChannel: terminal_bell`: bell when Claude waits.
- `Notification` hook: desktop notification via `.claude/hooks/notify.sh` (log in `/tmp/claude-notify-$USER.log`).
- `worktree.bgIsolation: none`: background sessions work on the current branch, no `.claude/worktrees/`.

## Panel (`panel/`)
Local web page (127.0.0.1 only) to run and talk to Claude Code tasks per project in `~/dev`: live status, permission/question cards, permission mode per task, spend, resume in a terminal. See `PRODUCT.md`.

![A task: Claude's work, a diff, test output and a summary table, with context and token use on the right](docs/screenshots/chat.png)

| GitHub: PRs, checks, merge | Jira: sprint, status, give to Claude |
|---|---|
| ![GitHub tab: PRs with checks, merge when GitHub allows it, update branch, bulk actions](docs/screenshots/github.png) | ![Jira tab: current sprint, status menu on an issue](docs/screenshots/jira.png) |

| New task | Dark theme | Focus mode |
|---|---|---|
| ![New task dialog: project, worktree, branch, permission mode](docs/screenshots/new-task.png) | ![The same task in dark mode](docs/screenshots/chat-dark.png) | ![Both side panels closed](docs/screenshots/focus.png) |

<sub>Screenshots use a demo folder with made-up projects, PRs and Jira issues.</sub>

Requirements: Node 18+, pnpm, `claude` in `PATH`, `python3` (terminal view), optional `gh`.

```sh
panel/start.sh   # installs deps if missing, starts the server if not running, opens the browser
```
- URL: http://127.0.0.1:4777 (change with `CLAUDE_PANEL_PORT`).
- Projects folder: `~/dev` (change with `CLAUDE_PANEL_DEV`).
- Language: Spanish or English, in Preferences (gear icon). Defaults to the browser language.
- Data: `~/.local/share/claude-panel/`. Log: `$TMPDIR/claude-panel-$USER.log`.
- Stop: `kill $(lsof -ti tcp:4777 -sTCP:LISTEN)`.
- Dependabot (GitHub → Security, only in repos of your GitHub account with a root `pnpm-lock.yaml`): installs the setup kept in a templates repo (`templates/dependabot`; `urimarti2610/platform` by default, change it with `CLAUDE_PANEL_DEPENDABOT_TEMPLATES=owner/repo`): repo settings now, the two files in a PR on `chore/dependabot-platform`. Hidden when the templates repo can't be read.
- Install as an app: in Chrome/Edge, the install icon in the address bar (or ⋮ → Cast, save and share → Install page as app). The server must be running for the app to load.
- `panel/app.sh`: Linux only, opens it as a Chrome app window via a `claude-panel` systemd user service.

## Try it
1. `claude agents --cwd ~/dev/claude-agents-lab`: panel.
2. In another tab: `cd ~/dev/claude-agents-lab && git switch -c test-1 && claude --bg "add a fizzbuzz.py and commit it"`.
3. Ask something that needs permission, check the desktop notification.
4. `bin/cc`: recent projects menu.

## Contributing
Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to run the panel, the rules the code keeps and what to check before a PR.

## License
[MIT](LICENSE). The panel inlines [Octicons](https://primer.style/octicons) (© GitHub, Inc., MIT License) and serves [xterm.js](https://xtermjs.org) (MIT) from its dependencies.
