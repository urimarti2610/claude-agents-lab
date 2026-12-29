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

- `index.html` and `web/` changes: reload the page.
- `server.mjs`, `server/`, `i18n/` and the other `.mjs` changes: restart the server (`kill $(lsof -ti tcp:4777 -sTCP:LISTEN)`, then start it again).
- Point it at a test folder instead of your real projects with `CLAUDE_PANEL_DEV=/path/to/folder` (or pick one in the page),
  and at another
  port with `CLAUDE_PANEL_PORT`.
- When the page opens, the panel pulls `main` and restarts itself if this folder is on `main` (see [docs/panel.md](docs/panel.md)). Working on a
  branch skips it; set `CLAUDE_PANEL_NO_UPDATE=1` to turn it off entirely.

## Where things are

| File | What it does |
| --- | --- |
| `panel/server.mjs` | The entry: starts the HTTP server on 127.0.0.1 and the background jobs. |
| `panel/server/` | The server, one module per topic (`chats`, `git-state`, `copies`, `github`, `jira-panel`…). `router.mjs` checks and dispatches each request, `routes/` has the endpoints by area, `jobs.mjs` every timer. Importing a module starts nothing, so each can be tested alone. |
| `panel/server/test/`, `server/testing/` | Server tests and what they share: `serve.mjs` starts a real server with a temporary home and fake `claude` and `gh`; `tmp.mjs` gives a test a temporary folder that deletes itself. |
| `panel/i18n/` | The texts, one folder per language: `page.json` (page), `server.json` (server), `lang.json` (the language itself). |
| `panel/quality.mjs` | Quality standards: reads `.claude/quality.json` and your own, which apply to the files a task changed, runs their commands (no shell), takes the screenshots (`playwright-core` driving the installed Chrome), compares them with Figma frames or repo PNGs (`pixelmatch`, `pngjs`), the report posted on the PR and what Claude is told when one fails. |
| `panel/qa.mjs` | "Probar (QA)" in the Jira tab: reads an issue, its comments and its linked PRs (Jira REST, dev-status API, `gh`) and writes them as Markdown files for a QA task, plus the short first message Claude gets. |
| `panel/usage.mjs` | Reads Claude Code's history (`~/.claude/projects`) and splits the estimated cost by folder, MCP, skill, question and context (`/api/spend`). |
| `panel/jira.mjs` | Jira REST requests and their short cache, issue creation and the project overview (blockers, epics, QA); tested in `jira.test.mjs` with a fake fetch. |
| `panel/index.html` | The map of the page: one `@include` line per piece, in order. No build step: `server/page.mjs` puts them together on each request. |
| `panel/web/html`, `web/css`, `web/js` | The pieces of the page, one per topic. The JS ones are a single script, so they share their top-level names. `node server/page.mjs 5321` (from `panel/`) says which file has line 5321 of the page the browser shows. |
| `panel/ptybridge.py` | Pseudo-terminal for the console (Python's `pty`, so no native Node module). |
| `panel/start.sh`, `panel/app.sh` | Start the server and open the page; `app.sh` opens it in its own Chrome window (the fallback when there is no native one). |
| `panel/desktop.py` | Linux native app: a GTK 4 + WebKitGTK window that starts the server if needed (`make start-linux` uses it when available). |
| `panel/desktop-mac.swift`, `panel/Info.plist.in` | macOS native app: an AppKit + WKWebView window that starts the server if needed, built by `make start-mac` with the Command Line Tools (CI compiles it on every change, `.github/workflows/mac-app.yml`). |
| `panel/manifest.webmanifest`, `panel/icon*` | Lets the browser install the panel as an app. |

## Rules the code keeps

- **Local only.** The server listens on 127.0.0.1 and checks the `Host` header, and the `Origin` and JSON body of
  every POST. Don't widen any of that. The one exception is the person's own phone over Tailscale
  (`server/phone.mjs`): off by default, paired with a code, never Funnel. A new endpoint that opens something on the
  computer, runs programs or takes a token goes in its `onlyHere` list.
- **No external requests from the page and no external assets.** One self-contained page under a strict CSP.
  Icons are inlined (Octicons, MIT).
- **No shell strings.** Run programs with `execFile`/`spawn` and an argument array; validate anything that ends up in
  an argument (see the `*_RE` patterns in `server/`).
- **Secrets stay on the machine.** Tokens are never sent to the page or to Claude; the Jira config is written with mode 600.
- **Spanish and English.** Every text the person sees has a key by section (`left_panel.title`) in
  `i18n/es/` and `i18n/en/`: `L("section.key", { n })` in code, `{{section.key}}` in `web/html`. `pnpm run i18n` lists
  what is missing and `pnpm run i18n find "some text"` gives its key and where it is used. To add a language, copy
  `i18n/en/` to `i18n/fr/` and translate the values; what is missing shows in English. Text meant only for Claude (deny reasons, the title prompt) is not translated.
- **Light and dark**, following the OS setting; GitHub-like look (Primer colours, Octicons).

## Before you open a PR

```sh
cd panel && pnpm test              # everything; `pnpm check` only checks that the pieces fit together
```

Tests sit next to what they test (`*.test.mjs`) or in `server/test/`. Also try your change in the running panel, in Spanish and in English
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
