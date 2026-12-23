# Claude Panel

**All your Claude Code projects on one screen.** A page on your own computer to run several Claude Code agents at once,
with GitHub and Jira in the same place. Free and open source.

[![Claude Panel in 50 seconds](https://img.youtube.com/vi/ZmcA91_SEFU/maxresdefault.jpg)](https://www.youtube.com/watch?v=ZmcA91_SEFU)

<sub>▶ 50-second video · [Read the story](https://urimarti.com/en/blog/claude-panel/) · [Project page](https://urimarti.com/en/projects/claude-panel/)</sub>

## Why

Claude Code is great. Using it on five projects at once is not: a terminal per project, GitHub in one tab, Jira in
another, and the constant question of *which agent is waiting for me?*

Claude Panel puts every agent, and the work around them, in a single page.

![A task: Claude's work, a diff, test output and a summary table, with context and token use on the right](docs/screenshots/chat.png)

## What you get

- **See who needs you.** Every folder in your projects folder is a project, every task a real Claude Code session
  (your own login and settings). The sidebar shows who is *working*, who *needs you* and what is *ready*. Permission
  requests and questions arrive as cards: one click and you are back to what you were doing.
- **No stepping on each other.** Run several agents on the same repo: each gets its own copy (a git worktree) and its own
  branch.
- **GitHub next to the chat.** PRs with their checks and reviews, and why one can't be merged. Merge, update or close one
  or many at once. Actions, Dependabot alerts. Anything that needs thinking ("fix this PR", "fix this vulnerability")
  becomes a new agent.
- **Jira to merge without leaving the page.** Pick an issue, click **Give to Claude**: it works on its own branch and
  ends in a PR. Merge it and the issue moves to Done.
- **Know what it costs.** Context and plan usage per task, and a view of where your credits went, by project, model, tool
  and skill.
- **Done means done.** Quality standards (tests, lint, screenshots of the app, a visual review) a task must pass before Claude may call it done.

```mermaid
flowchart LR
  J["<b>Jira</b><br/>pick · create · assign"] -- "Give to Claude" --> A["<b>Agents</b><br/>one per folder,<br/>own branch each"]
  A -- "push + PR" --> G["<b>GitHub</b><br/>PRs · Actions · Security"]
  G -- "Let Claude fix it" --> A
  G -- "Merge → issue Done" --> J
```

| | | Learn more |
| --- | --- | --- |
| **Agents** | One per folder of your PC, live status, permission modes, git and a console per task, terminal sessions brought in. | [docs/agents.md](docs/agents.md) |
| **GitHub** | PRs, Actions, Dependabot, bulk actions, "Let Claude fix it". | [docs/github.md](docs/github.md) |
| **Jira** | Link a folder to its project, list, create, assign, *Give to Claude*. | [docs/jira.md](docs/jira.md) |

| New task | Dark theme | Focus mode |
|---|---|---|
| ![New task dialog: project, worktree, branch, permission mode](docs/screenshots/new-task.png) | ![The same task in dark mode](docs/screenshots/chat-dark.png) | ![Both side panels closed](docs/screenshots/focus.png) |

<sub>Screenshots use a demo folder with made-up projects.</sub>

## Private by design

Everything runs on your computer (`127.0.0.1` only). It uses your own `claude`, your `gh` session and your Jira token,
which never goes through Claude. Nothing is sent anywhere else. You can
also open it [from your phone](docs/panel.md#from-your-phone), over your own Tailscale network. See [PRODUCT.md](PRODUCT.md) for who it is for and its
constraints.

## Get started

You need Node 18+, [pnpm](https://pnpm.io), the [`claude`](https://claude.com/claude-code) command, and `python3`
(for the terminal view). [`gh`](https://cli.github.com) signed in is optional, for GitHub.

```sh
git clone https://github.com/urimarti2610/claude-agents-lab
cd claude-agents-lab
panel/start.sh
```

That installs what is missing, starts the server and opens <http://127.0.0.1:4777>. A setup wizard on first run asks for
your projects folder (`~/dev` by default), checks GitHub and, optionally, connects Jira. Spanish or English, in
Preferences (it follows your browser).

### As its own app

Prefer an app with its own icon and window to a browser tab? Run this once, from the repo folder:

```sh
make start-mac      # macOS
make start-linux    # Linux
```

| | What you get | For the native window |
| --- | --- | --- |
| **macOS** | `Claude Panel.app` in `~/Applications` (open it from Spotlight or keep it in the Dock). It starts the server if it isn't running. | The Command Line Tools: `xcode-select --install` |
| **Linux** | *Claude Panel* in your apps menu, and the server starts when you log in (a systemd user service). | GTK 4, libadwaita and WebKitGTK 6 (Fedora: `gtk4 libadwaita webkitgtk6.0 python3-gobject`) |

Both open the app when they finish. Without the native window's libraries it opens in a Chrome window of its own. Run the
command again if you move the repo folder. Not available on Windows.

**Rather let your AI do it?** Paste this into Claude Code:

> Install Claude Panel (https://github.com/urimarti2610/claude-agents-lab) on my computer and get it ready to use with my projects. First check what it needs: Node 18 or later, pnpm, the `claude` command in PATH, python3 and, optionally, `gh` signed in. Clone the repo and start it with `panel/start.sh`. My projects live in the folder I tell you (`~/dev` by default; if it is another one, use `CLAUDE_PANEL_DEV`). Offer to install it as its own app: `make start-linux` on Linux (it also starts at login), `make start-mac` on macOS. If I use Jira, explain how to connect it from the Jira tab and how to link each folder to its project. Don't change anything in my projects. When you are done, open http://127.0.0.1:4777 and tell me which projects it found.

### Every day

| I want to… | Do this |
| --- | --- |
| Open it | `panel/start.sh` |
| Open it as its own app | `make start-mac` or `make start-linux` once, then the *Claude Panel* icon |
| Have it start at login | Linux: `make start-linux` does it. macOS: [see the reference](docs/panel.md) |
| Install it as an app from the browser | Chrome/Edge install icon in the address bar |
| Stop it | `kill $(lsof -ti tcp:4777 -sTCP:LISTEN)` |
| Change the port | `CLAUDE_PANEL_PORT=4800 panel/start.sh` |

It keeps itself up to date: when you open the page and this folder is on `main` with no local changes, it pulls the new
version and restarts. Turn that off with `CLAUDE_PANEL_NO_UPDATE=1`.

**More:** the [panel reference](docs/panel.md) has every detail: files and images, archiving, usage, quality standards,
Dependabot setup, the desktop app and starting at login on macOS.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to run the panel, the rules the code
keeps and what to check before a PR.

## License

[MIT](LICENSE). The panel inlines [Octicons](https://primer.style/octicons) (© GitHub, Inc., MIT License) and serves
[xterm.js](https://xtermjs.org) (MIT) from its dependencies.
