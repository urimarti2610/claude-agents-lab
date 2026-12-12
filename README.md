# claude-agents-lab

A local web panel to run many Claude Code agents across the projects on your computer, and to drive the work around
them, GitHub and Jira, from the same place.

![A task: Claude's work, a diff, test output and a summary table, with context and token use on the right](docs/screenshots/chat.png)

## Three blocks

```mermaid
flowchart LR
  J["<b>3 · Jira</b><br/>pick · create · assign"] -- "Give to Claude" --> A["<b>1 · Agents</b><br/>one per folder,<br/>own branch each"]
  A -- "push + PR" --> G["<b>2 · GitHub</b><br/>PRs · Actions · Security"]
  G -- "Let Claude fix it" --> A
  G -- "Merge → issue Done" --> J
```

| | Block | What you get | Docs |
| --- | --- | --- | --- |
| 1 | **Many agents, one per folder of your PC** | Every folder in `~/dev` is a project. Run several Claude Code agents per project, each in its own git worktree and branch so they never touch each other's files. Live status (working / needs you / ready), permission and question cards, permission mode per task, context and plan usage, git and a console per task, sessions brought in from the terminal and back. | [docs/agents.md](docs/agents.md) |
| 2 | **GitHub** | Open PRs with checks, reviews and why they can't be merged; merge, update, close, one or many at once. Actions runs, re-run failed. Dependabot alerts with background notifications. Anything that needs thinking (fix this PR, review these, combine the Dependabot PRs, fix this vulnerability) becomes a new agent. | [docs/github.md](docs/github.md) |
| 3 | **Jira** | Link each folder to its Jira project. List mine / all / current sprint, create issues, assign, move status. *Give to Claude* starts an agent on its own branch that ends in a PR; merging that PR moves the issue to Done. | [docs/jira.md](docs/jira.md) |

## Panel (`panel/`)
Local web page (127.0.0.1 only). See `PRODUCT.md` for who it is for and its constraints.

| New task | Dark theme | Focus mode |
|---|---|---|
| ![New task dialog: project, worktree, branch, permission mode](docs/screenshots/new-task.png) | ![The same task in dark mode](docs/screenshots/chat-dark.png) | ![Both side panels closed](docs/screenshots/focus.png) |

<sub>Screenshots use a demo folder with made-up projects.</sub>

Requirements: Node 18+, pnpm, `claude` in `PATH`, `python3` (terminal view), optional `gh`.

```sh
panel/start.sh   # installs deps if missing, starts the server if not running, opens the browser
```
- URL: http://127.0.0.1:4777 (change with `CLAUDE_PANEL_PORT`).
- Projects folder: `~/dev` (change with `CLAUDE_PANEL_DEV`).
- Language: Spanish or English, in Preferences (gear icon). Defaults to the browser language.
- Updates itself: when the page opens, if this folder is on `main`, with no local changes or commits, and `origin/main` has something new, it pulls it (fast-forward only), reinstalls dependencies if the lockfile changed and restarts the server, showing "Actualizando Claude Panel…" meanwhile. Also restarts when the folder moved without it (a pull by hand), and restarts a server too old to update itself. It also updates as soon as the server starts (at login). If tasks are working it downloads the new version anyway and restarts by itself when the last one finishes; a bar says so, with a "Reiniciar ahora" button. On another branch it only says why it did not update. Turn it off with `CLAUDE_PANEL_NO_UPDATE=1`.
- Archiving a task deletes its files: its separate copy (git worktree) and the files attached in it. A copy with uncommitted or untracked changes is left alone (the toast says so), one an open task still uses (a fork) is not touched, and the branch stays, so no commit is lost. Reopening a task makes its copy again from its branch; its attachments don't come back. At start the server does the same for tasks archived before, and New task → Archivadas → "Borrar copias" retries the copies left behind.
- Files and images: paste them (Ctrl+V), drop them on the message box or pick them with the clip (up to 30 MB each). They are saved in `~/.local/share/claude-panel/uploads/`, never in the repo, and Claude may read that folder without asking. PNG, JPEG, GIF and WebP up to 5 MB reach Claude as images; every file also goes with its path.
- Data: `~/.local/share/claude-panel/`. Log: `$TMPDIR/claude-panel-$USER.log`.
- Stop: `kill $(lsof -ti tcp:4777 -sTCP:LISTEN)`.
- Dependabot (GitHub → Security, only in repos of your GitHub account with a root `pnpm-lock.yaml`): installs the setup kept in a templates repo (`templates/dependabot`; `urimarti2610/platform` by default, change it with `CLAUDE_PANEL_DEPENDABOT_TEMPLATES=owner/repo`): repo settings now, the two files in a PR on `chore/dependabot-platform`. Hidden when the templates repo can't be read.
- Install as an app: in Chrome/Edge, the install icon in the address bar (or ⋮ → Cast, save and share → Install page as app). The server must be running for the app to load.
- Install as a desktop app that starts the server if it isn't running and opens the panel in its own Chrome window (the one Preferences → Stop closes): `make start-mac` (creates `~/Applications/Claude Panel.app`) or `make start-linux` (a `claude-panel` systemd user service, enabled at login, and a menu entry; with GTK 4, libadwaita and WebKitGTK 6 installed — Fedora `gtk4 libadwaita webkitgtk6.0 python3-gobject` — the entry opens `panel/desktop.py`, a native window with no browser, whose links to other sites open in your browser). Both open it when done; re-run after moving the repo. Not available on Windows: the terminal needs a Unix pty.
- macOS, start the server at login: a LaunchAgent in `~/Library/LaunchAgents/claude-panel.plist` (below; replace `/path/to/claude-agents-lab`, `/Users/you` and `$TMPDIR` with absolute paths), then `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/claude-panel.plist`. It restarts the server after a crash but not after the stop command above; start it again with `launchctl kickstart gui/$(id -u)/claude-panel`, remove it with `launchctl bootout gui/$(id -u)/claude-panel` and delete the file. launchd doesn't read your shell profile: `PATH` must reach `node`, `claude` and `gh`, and other variables (`CLAUDE_PANEL_*`) go in `EnvironmentVariables`.
  <details><summary>claude-panel.plist</summary>

  ```xml
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0">
  <dict>
    <key>Label</key><string>claude-panel</string>
    <key>ProgramArguments</key>
    <array><string>/usr/bin/env</string><string>node</string><string>server.mjs</string></array>
    <key>WorkingDirectory</key><string>/path/to/claude-agents-lab/panel</string>
    <key>EnvironmentVariables</key>
    <dict>
      <key>PATH</key><string>/Users/you/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
      <key>SHELL</key><string>/bin/zsh</string>
    </dict>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
    <key>ThrottleInterval</key><integer>10</integer>
    <key>StandardOutPath</key><string>$TMPDIR/claude-panel-$USER.log</string>
    <key>StandardErrorPath</key><string>$TMPDIR/claude-panel-$USER.log</string>
  </dict>
  </plist>
  ```
  </details>

## Claude Code config sandbox
The repo is also a sandbox to try Claude Code's agent view and notifications before touching global config.
Config lives only in `.claude/settings.json` (project scope):
- `preferredNotifChannel: terminal_bell`: bell when Claude waits.
- `Notification` hook: desktop notification via `.claude/hooks/notify.sh` (log in `/tmp/claude-notify-$USER.log`).
- `worktree.bgIsolation: none`: background sessions work on the current branch, no `.claude/worktrees/`.

### Try it
1. `claude agents --cwd ~/dev/claude-agents-lab`: Claude Code's own agent view.
2. In another tab: `cd ~/dev/claude-agents-lab && git switch -c test-1 && claude --bg "add a fizzbuzz.py and commit it"`.
3. Ask something that needs permission, check the desktop notification.
4. `bin/cc`: recent projects menu.

## Contributing
Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to run the panel, the rules the code keeps and what to check before a PR.

## License
[MIT](LICENSE). The panel inlines [Octicons](https://primer.style/octicons) (© GitHub, Inc., MIT License) and serves [xterm.js](https://xtermjs.org) (MIT) from its dependencies.
