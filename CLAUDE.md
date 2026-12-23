# CLAUDE.md

Claude Panel: a local web page (127.0.0.1 only) to run and talk to several Claude Code tasks at once, one per project
folder, with GitHub and Jira next to the chat. Almost all the code is in `panel/` (Node, ES modules, no build step).
Read `PRODUCT.md` (who it is for, constraints) and `CONTRIBUTING.md` (where things are) before larger changes.

## Run

- `panel/start.sh` installs dependencies if missing, starts the server on port 4777 and opens the page.
- To see the log: `cd panel && pnpm install && node server.mjs`.
- `index.html` and `web/` changes: reload the page. `server.mjs`, `server/`, `i18n/` and other `.mjs` changes: restart
  the server (`kill $(lsof -ti tcp:4777 -sTCP:LISTEN)`).
- `CLAUDE_PANEL_DEV=/path` points it at a test folder, `CLAUDE_PANEL_PORT` changes the port and
  `CLAUDE_PANEL_NO_UPDATE=1` turns off the self-update. On `main` with no local changes, the panel pulls `main` and
  restarts itself.
- Server log: `$TMPDIR/claude-panel-$USER.log`.

## Test

- `cd panel && pnpm test` runs everything (`node --test`). `pnpm check` only checks that the page pieces fit together.
- Tests sit next to the code (`*.test.mjs`) or in `panel/server/test/`. `server/testing/serve.mjs` starts a real server
  with a temporary home and fake `claude` and `gh`.
- `.claude/quality.json` adds a check for changes in the page: screenshots at 375 and 1440 px, light and dark, with no
  JS errors, no horizontal scroll and no CSP violations.
- `pnpm run i18n` lists missing texts. `pnpm run i18n find "text"` gives a text's key.
- If a test fails, fix the cause. Don't disable or delete tests.

## Rules

- Local only: the server listens on 127.0.0.1 and checks `Host`, `Origin` and the JSON body of every POST. Don't widen
  any of that. The one exception is the person's own phone over Tailscale (`server/phone.mjs`): off by default, paired
  with a code, never Funnel. A new endpoint that opens something on the computer, runs programs or takes a token goes in
  its `onlyHere` list.
- The page makes no external requests and loads no external assets (strict CSP). Icons are inline Octicons.
- No shell strings: use `execFile`/`spawn` with an argument array, and validate arguments (the `*_RE` patterns in
  `server/`).
- Secrets stay on the machine: tokens never go to the page or to Claude. The Jira config is written with mode 600.
- Every visible text exists in Spanish and English: keys in `i18n/es/` and `i18n/en/`, `L("section.key")` in JS,
  `{{section.key}}` in `web/html`. Text meant only for Claude is not translated.
- Light and dark (following the OS), GitHub-like look (Primer colours, Octicons).
- The JS files in `web/js` make up a single script, so they share their top-level names.
- Branch from a freshly fetched `origin/main` (`git fetch origin` first).
- Don't run a test `server.mjs` from the checkout on `main`: the running panel updates itself, stashes local changes and
  switches back to `main`. Work and test in a git worktree.
- Commits: Conventional Commits (`feat(panel): …`, `fix(panel): …`). Every push to `main` publishes a release, and
  the version bump comes from these prefixes.
- One topic per PR. Say how you tried the change and add a screenshot for visible changes.
- `.github/dependabot.yml` and `.github/workflows/dependabot.yml` are managed from `urimarti2610/platform`: don't edit
  them here.
