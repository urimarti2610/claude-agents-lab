# Contributing

Thanks for wanting to help. This repo is mostly the Claude panel (`panel/`): a local web page to run and talk to
Claude Code tasks per project. Read `PRODUCT.md` first: it says who it is for and what it must and must not do.

## Run it

Requirements: Node 18+, pnpm, `claude` in `PATH`, `python3` (console), optional `gh` (GitHub tab) and a Jira API token
(Jira tab).

```sh
panel/start.sh                     # installs deps if missing, starts the server, opens the browser
# or, to see the server log in your terminal:
cd panel && pnpm install && node server.mjs
```

- `index.html` changes: reload the page.
- `server.mjs` changes: restart the server (`kill $(lsof -ti tcp:4777 -sTCP:LISTEN)`, then start it again).
- Point it at a test folder instead of your real projects with `CLAUDE_PANEL_DEV=/path/to/folder` (or pick one in the page),
  and at another
  port with `CLAUDE_PANEL_PORT`.
- When the page opens, the panel pulls `main` and restarts itself if this folder is on `main` (see [docs/panel.md](docs/panel.md)). Working on a
  branch skips it; set `CLAUDE_PANEL_NO_UPDATE=1` to turn it off entirely.

## Where things are

| File | What it does |
| --- | --- |
| `panel/server.mjs` | HTTP server on 127.0.0.1: tasks (Claude Agent SDK), git, GitHub (`gh`), Jira, console, sessions. |
| `panel/quality.mjs` | Quality standards: reads `.claude/quality.json` and your own, which apply to the files a task changed, runs their commands (no shell), takes the screenshots (`playwright-core` driving the installed Chrome), compares them with Figma frames or repo PNGs (`pixelmatch`, `pngjs`), the report posted on the PR and what Claude is told when one fails. |
| `panel/qa.mjs` | "Probar (QA)" in the Jira tab: reads an issue, its comments and its linked PRs (Jira REST, dev-status API, `gh`) and writes them as Markdown files for a QA task, plus the short first message Claude gets. |
| `panel/usage.mjs` | Reads Claude Code's history (`~/.claude/projects`) and splits the estimated cost by folder, MCP, skill, question and context (`/api/spend`). |
| `panel/jira.mjs` | Jira REST requests and their short cache, issue creation and the project overview (blockers, epics, QA); tested in `jira.test.mjs` with a fake fetch. |
| `panel/index.html` | The whole page: markup, CSS and JS in one file, no build step. |
| `panel/ptybridge.py` | Pseudo-terminal for the console (Python's `pty`, so no native Node module). |
| `panel/start.sh`, `panel/app.sh` | Start the server and open the page; `app.sh` opens it in its own Chrome window (the fallback when there is no native one). |
| `panel/desktop.py` | Linux native app: a GTK 4 + WebKitGTK window that starts the server if needed (`make start-linux` uses it when available). |
| `panel/desktop-mac.swift`, `panel/Info.plist.in` | macOS native app: an AppKit + WKWebView window that starts the server if needed, built by `make start-mac` with the Command Line Tools (CI compiles it on every change, `.github/workflows/mac-app.yml`). |
| `panel/manifest.webmanifest`, `panel/icon*` | Lets the browser install the panel as an app. |

## Rules the code keeps

- **Local only.** The server listens on 127.0.0.1 and checks the `Host` header, and the `Origin` and JSON body of
  every POST. Don't widen any of that.
- **No external requests from the page and no external assets.** One self-contained `index.html` under a strict CSP.
  Icons are inlined (Octicons, MIT).
- **No shell strings.** Run programs with `execFile`/`spawn` and an argument array; validate anything that ends up in
  an argument (see the `*_RE` patterns in `server.mjs`).
- **Secrets stay on the machine.** Tokens are never sent to the page or to Claude; the Jira config is written with mode 600.
- **Spanish and English.** Wrap every text the person sees in `L("…")` with the Spanish text as the key, and add its
  English to the `EN` map of the same file (`index.html` or `server.mjs`). Use `{name}` placeholders:
  `L("Hay {n} tareas", { n })`. Text meant only for Claude (deny reasons, the title prompt) is not translated.
- **Light and dark**, following the OS setting; GitHub-like look (Primer colours, Octicons).

## Before you open a PR

```sh
cd panel && pnpm check             # server.mjs and the page script parse
```

There is no automated test suite yet. Try your change in the running panel, in Spanish and in English
(Preferences → Language), in light and dark mode, and in a narrow window (under 1180 px the right panel becomes a
drawer). Say in the PR how you tried it, and add a screenshot for visible changes.

## Commits and PRs

- One topic per PR; keep unrelated clean-ups out.
- [Conventional Commits](https://www.conventionalcommits.org/): `feat(panel): …`, `fix(panel): …`, `chore(panel): …`.
- Bugs and ideas: open an issue with what you did, what you expected and what happened (and the server log:
  `$TMPDIR/claude-panel-$USER.log`).
- Security problems: don't open a public issue. Use **Security → Report a vulnerability** on the GitHub repo.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
