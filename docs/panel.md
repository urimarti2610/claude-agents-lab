# Panel reference

Everything about running and configuring the panel: setup, folders, updates, quality standards, installing it as an app.
For what it does and a quick start, see the [README](../README.md).

[← Back to the README](../README.md) · [Agents](agents.md) · [GitHub](github.md) · [Jira](jira.md)

Requirements: Node 18+, pnpm, `claude` in `PATH`, `python3` (terminal view), optional `gh`.

```sh
panel/start.sh   # installs deps if missing, starts the server if not running, opens the browser
```

- URL: http://127.0.0.1:4777 (change with `CLAUDE_PANEL_PORT`).
- Projects folder: any folder of your PC, `~/dev` by default. Pick it in the setup wizard shown on first run, from New task → "Cambiar carpeta" or in Preferences; it is saved in `~/.config/claude-panel/config.json`. `CLAUDE_PANEL_DEV` fixes it and hides the choice.
- Setup wizard (first run, and again from Preferences): projects folder, GitHub (`gh` installed and signed in) and Jira (optional).
- Language: Spanish or English, in Preferences (gear icon). Defaults to the browser language.
- Mascot: a little Claude on the top bar's bottom edge shows the most urgent state of all tasks: it runs while tasks work (faster with more), hops with "!" when one needs you (click opens it), flips with ✓ when one finishes and sleeps when nothing is going on. Preferences → Mascot turns it off; it is hidden when the system asks for reduced motion.
- Notifications: the round bell in the bottom-right corner keeps the latest ones (in this browser, up to 60): warnings and errors that were toasts, tasks that finished or need you ("Abrir"), and spend alerts. Once an hour the panel reads the last 7 days of Claude Code's history (the same numbers as Consumo) and warns when an MCP connector costs money just by being connected while barely used, or when its answers take a big share of the spend; "Ver consumo" opens the breakdown. The same alert comes back only when that cost doubles, or a week later. The counter turns yellow or red when something unread is a warning or an error.

  ![Notifications](screenshots/notifications.png)
- Updates itself: when the page opens, if this folder is on `main`, with no local changes or commits, and `origin/main` has something new, it pulls it (fast-forward only), reinstalls dependencies if the lockfile changed and restarts the server, showing "Actualizando Claude Panel…" meanwhile. Also restarts when the folder moved without it (a pull by hand), and restarts a server too old to update itself. It also updates as soon as the server starts (at login). If tasks are working it downloads the new version anyway and restarts by itself when the last one finishes; a bar says so, with a "Reiniciar ahora" button. On another branch it only says why it did not update. Turn it off with `CLAUDE_PANEL_NO_UPDATE=1`.
- Archiving a task deletes its files: its separate copy (git worktree) and the files attached in it. A copy with uncommitted or untracked changes is left alone (the toast says so), one an open task still uses (a fork) is not touched, and the branch stays, so no commit is lost. Reopening a task makes its copy again from its branch; its attachments don't come back. At start the server does the same for tasks archived before, and New task → Archivadas → "Borrar copias" retries the copies left behind.
- Files and images: paste them (Ctrl+V), drop them on the message box or pick them with the clip (up to 30 MB each). They are saved in `~/.local/share/claude-panel/uploads/`, never in the repo, and Claude may read that folder without asking. PNG, JPEG, GIF and WebP up to 5 MB reach Claude as images; every file also goes with its path.
- Where the credits go (chart icon in the top bar): reads Claude Code's own history on this machine (`~/.claude/projects/`, terminal sessions included) and estimates, at API prices, what went to each folder, model, MCP connector (its replies and just being connected), skill, tool, agent launched by Claude, the context and the most expensive questions, for the last 7, 30 or 90 days, with tips to spend less. Nothing leaves the machine; the first read takes a few seconds and is then cached in `usage-cache.json`.
- Quality standards (Detalles → Calidad, or ⋯ → Estándares de calidad): checks a task must pass before Claude may call it done. A command (exit code 0 = met, run by the panel in the task's folder, no shell) screenshots, or something a person confirms (QA, visual review); optionally only when certain files change (globs). Screenshots: the panel opens the app (a local address only: localhost, 127.0.0.1, *.localhost, *.test) in the Chrome already installed (through `playwright-core`; `CLAUDE_PANEL_CHROME` points to another one) at each page and width, light and optionally dark, and fails on a page that doesn't load, JavaScript errors or horizontal scroll; with a start command it serves the app itself when the address doesn't answer, and stops it afterwards. The images are kept in `evidence/` in the data folder (each standard's last check and the one before, deleted when the task is archived), shown as thumbnails in Detalles with a viewer that compares against the previous check, and Claude gets their paths to look at what it broke. Design comparison: each frame is a page at a width (light or dark) next to its design, a Figma frame link (with `node-id`) or a PNG in the repo (1x or 2x); the panel exports the Figma frame at that width, screenshots the page, compares them pixel by pixel (`pixelmatch`) and fails above the allowed share of differing pixels (3 % by default, 0 = pixel perfect), on JavaScript errors, or when the AI reviewer (on by default, `CLAUDE_PANEL_REVIEW_MODEL`, `sonnet` by default, a few cents per frame) sees clear differences. The design, the page and a diff image are kept as evidence, with a viewer side by side, as an overlay with a slider, or as the diff, and Claude gets the three paths. Figma needs a personal access token with file read access, entered in the dialog and kept only in `~/.config/claude-panel/figma.json` (mode 600; never sent to the page nor to Claude); without it the standard shows "Falta configurarlo" and doesn't block. Attach to the PR (Detalles → Calidad): posts the results on the PR of the task's branch as one comment (found again by a hidden marker and edited, never duplicated), with the screenshots and design comparisons as thumbnails. The images are uploaded through `gh` and GitHub's git data API to a `claude-panel-evidence` branch of the repo (so the task's folder and branch are not touched; the comment links them by commit, so they don't break; you can delete that branch any time, which breaks old comments' images, and the GitHub pane doesn't propose it for cleanup). Once attached, the comment follows every later check until "Dejar de actualizarlo"; it says which commit was checked, whether there were uncommitted changes and whether the PR is at another commit. When Claude ends a turn that changed files, a `Stop` hook runs them: a failing blocking command sends Claude back to fix it, up to 3 times per message, or until it changes nothing and explains why. The repo's standards live in `.claude/quality.json` (commit it so the whole team shares them; the panel runs a repo's commands only once you trust that exact file); your own apply to every project and live in `quality.json` in the data folder. With none yet, the dialog proposes some from the repo (package.json scripts, Cargo, Go, pytest, Makefile, screenshots when there is a UI and a dev script, CODEOWNERS) and can ask Claude (`CLAUDE_PANEL_PROPOSE_MODEL`, `sonnet` by default) for ones tailored to the repo's docs, CI, team size and what you tell it about your team. Edits made through Bash are not seen as changes.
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
