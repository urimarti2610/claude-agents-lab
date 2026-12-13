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
| 1 | **Many agents, one per folder of your PC** | Every folder in your projects folder (`~/dev` or the one you pick) is a project. Run several Claude Code agents per project, each in its own git worktree and branch so they never touch each other's files. Live status (working / needs you / ready), permission and question cards, permission mode per task, context and plan usage, git and a console per task, sessions brought in from the terminal and back. | [docs/agents.md](docs/agents.md) |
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
- Projects folder: any folder of your PC, `~/dev` by default. Pick it in the setup wizard shown on first run, from New task → "Cambiar carpeta" or in Preferences; it is saved in `~/.config/claude-panel/config.json`. `CLAUDE_PANEL_DEV` fixes it and hides the choice.
- Setup wizard (first run, and again from Preferences): projects folder, GitHub (`gh` installed and signed in) and Jira (optional).
- Language: Spanish or English, in Preferences (gear icon). Defaults to the browser language.
- Updates itself: when the page opens, if this folder is on `main`, with no local changes or commits, and `origin/main` has something new, it pulls it (fast-forward only), reinstalls dependencies if the lockfile changed and restarts the server, showing "Actualizando Claude Panel…" meanwhile. Also restarts when the folder moved without it (a pull by hand), and restarts a server too old to update itself. It also updates as soon as the server starts (at login). If tasks are working it downloads the new version anyway and restarts by itself when the last one finishes; a bar says so, with a "Reiniciar ahora" button. On another branch it only says why it did not update. Turn it off with `CLAUDE_PANEL_NO_UPDATE=1`.
- Archiving a task deletes its files: its separate copy (git worktree) and the files attached in it. A copy with uncommitted or untracked changes is left alone (the toast says so), one an open task still uses (a fork) is not touched, and the branch stays, so no commit is lost. Reopening a task makes its copy again from its branch; its attachments don't come back. At start the server does the same for tasks archived before, and New task → Archivadas → "Borrar copias" retries the copies left behind.
- Files and images: paste them (Ctrl+V), drop them on the message box or pick them with the clip (up to 30 MB each). They are saved in `~/.local/share/claude-panel/uploads/`, never in the repo, and Claude may read that folder without asking. PNG, JPEG, GIF and WebP up to 5 MB reach Claude as images; every file also goes with its path.
- Where the credits go (chart icon in the top bar): reads Claude Code's own history on this machine (`~/.claude/projects/`, terminal sessions included) and estimates, at API prices, what went to each folder, model, MCP connector (its replies and just being connected), skill, tool, agent launched by Claude, the context and the most expensive questions, for the last 7, 30 or 90 days, with tips to spend less. Nothing leaves the machine; the first read takes a few seconds and is then cached in `usage-cache.json`.
- Quality standards (Detalles → Calidad, or ⋯ → Estándares de calidad): checks a task must pass before Claude may call it done. A command (exit code 0 = met, run by the panel in the task's folder, no shell) screenshots, or something a person confirms (QA, visual review); optionally only when certain files change (globs). Screenshots: the panel opens the app (a local address only: localhost, 127.0.0.1, *.localhost, *.test) in the Chrome already installed (through `playwright-core`; `CLAUDE_PANEL_CHROME` points to another one) at each page and width, light and optionally dark, and fails on a page that doesn't load, JavaScript errors or horizontal scroll; with a start command it serves the app itself when the address doesn't answer, and stops it afterwards. The images are kept in `evidence/` in the data folder (each standard's last check and the one before, deleted when the task is archived), shown as thumbnails in Detalles with a viewer that compares against the previous check, and Claude gets their paths to look at what it broke. When Claude ends a turn that changed files, a `Stop` hook runs them: a failing blocking command sends Claude back to fix it, up to 3 times per message, or until it changes nothing and explains why. The repo's standards live in `.claude/quality.json` (commit it so the whole team shares them; the panel runs a repo's commands only once you trust that exact file); your own apply to every project and live in `quality.json` in the data folder. With none yet, the dialog proposes some from the repo (package.json scripts, Cargo, Go, pytest, Makefile, screenshots when there is a UI and a dev script, CODEOWNERS) and can ask Claude (`CLAUDE_PANEL_PROPOSE_MODEL`, `sonnet` by default) for ones tailored to the repo's docs, CI, team size and what you tell it about your team. Edits made through Bash are not seen as changes.
- Data: `~/.local/share/claude-panel/`. Log: `$TMPDIR/claude-panel-$USER.log`.
- Stop: `kill $(lsof -ti tcp:4777 -sTCP:LISTEN)`.
- Dependabot (GitHub → Security, only in repos of your GitHub account with a `pnpm-lock.yaml` (at the root, or in a folder up to two levels down, like this repo's `panel/`)): installs the setup kept in a templates repo (`templates/dependabot`; `urimarti2610/platform` by default, change it with `CLAUDE_PANEL_DEPENDABOT_TEMPLATES=owner/repo`): repo settings now, the two files in a PR on `chore/dependabot-platform`. Hidden when the templates repo can't be read.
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

## Contributing
Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to run the panel, the rules the code keeps and what to check before a PR.

## License
[MIT](LICENSE). The panel inlines [Octicons](https://primer.style/octicons) (© GitHub, Inc., MIT License) and serves [xterm.js](https://xtermjs.org) (MIT) from its dependencies.
