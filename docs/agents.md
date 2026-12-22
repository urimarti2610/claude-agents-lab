# Block 1 · Many Claude agents, one per folder of your computer

The panel turns every folder under `~/dev` into a project and lets you run as many Claude Code agents in it as you
want, side by side, each one in its own copy of the code. You see at a glance which agent is working, which one needs
you and which one is done, and you can pick any of them up hours later.

[← Back to the README](../README.md) · [GitHub](github.md) · [Jira](jira.md)

![A task: Claude's work, a diff, test output and a summary table, with context and token use on the right](screenshots/chat.png)

## How it fits together

```mermaid
flowchart LR
  subgraph PC["Your computer · ~/dev"]
    A["shop-api/<br/>git repo"]
    B["web/<br/>git repo"]
    C["platform/<br/>workspace: several repos"]
  end
  A --> A1["Agent 1<br/>main folder"]
  A --> A2["Agent 2<br/>.claude/worktrees/fix-login<br/>own branch"]
  A --> A3["Agent 3<br/>.claude/worktrees/ABC-12-…<br/>own branch"]
  B --> B1["Agent 4"]
  C --> C1["Agent 5 · repo api/"]
  A1 & A2 & A3 & B1 & C1 --> P["Panel · 127.0.0.1:4777<br/>status · questions · usage"]
  A2 & A3 -. "gh pr create" .-> GH[("GitHub")]
```

## Projects = folders

- Every folder directly under the projects folder (`~/dev` by default; pick another in the setup wizard, New task → "Cambiar carpeta" or Preferences) is a project in the left sidebar, newest
  commit first.
- A **git repo** is a normal project. A folder that holds several repos is a **workspace**: Claude can work at its root
  (seeing every repo) or inside one repo. A sub-folder that is a git worktree of a sibling repo is shown as such, not as
  another repo.
- A folder with no git yet can get one from the panel (`git init`).
- The folder stays in the sidebar while it has tasks; once you archive the last one, it stays open with its PRs,
  Actions and Jira so you don't lose the context.

## Tasks = real Claude Code sessions

A task is a real Claude Code session (the Claude Agent SDK driving your own `claude` binary, your login and your
settings). It is not a separate chat product: everything you do here you could resume in a terminal, and the other way
round.

| What | How |
| --- | --- |
| **Start** | `+` on a project, or **New task**: project, optional branch (created if missing), optional separate copy, permission mode, first message. |
| **Bring from the terminal** | **New task → Bring from the terminal** lists the Claude Code sessions in `~/dev`, newest first. Bring one in and keep the same conversation here, with its history. |
| **Resume in a terminal** | Opens the same session in your terminal app (`claude --resume`). |
| **Archive / reopen** | Archived tasks keep their history and can be reopened from **New task → Archived**. Archiving deletes the task's separate copy (unless it has uncommitted changes) and its attachments; the branch stays, and reopening makes the copy again. |

### Several agents in the same project, without stepping on each other

Two agents editing the same folder would overwrite each other's files. **Separate copy (git worktree)** gives an agent
its own folder under `<project>/.claude/worktrees/<branch>` and its own branch, so they never share files. The copies are
kept out of `git status` without touching the project's `.gitignore`.

Preferences → **Separate copy** decides when the panel uses one: *only if the project already has agents* (default),
*always* or *never*. Tasks started from Jira or from GitHub ("Let Claude fix it") always get their own copy.

### Live status

Each task shows one of three states in the sidebar:

- **Working**: Claude is doing something; the current activity (tool, file, command) is shown live.
- **Needs you**: a permission request or a question is waiting. The browser tab title shows how many, and the page
  sends a desktop notification (enable it once in ⋯ → *Activar avisos*).
- **Ready**: it finished its turn and is waiting for your next message.

The sidebar filters *All · Waiting · In progress · Ready*, so coming back after hours means opening *Waiting*.

### Permission and question cards

When Claude asks to run a command, edit a file or approve a plan, the request appears as a card with buttons:
**Allow**, **Allow and don't ask again**, **Deny** (with a reason). Questions with options are answered by clicking
one. Approving a plan leaves plan mode, as in the terminal.

The **permission mode** is per task and can be changed at any time (like Shift+Tab in the terminal):

| Mode | What Claude does |
| --- | --- |
| Ask | Asks before changing files or running commands. |
| Accept edits | Edits files without asking; still asks before commands. |
| Auto | Decides what is safe on its own; asks only about risky things. |
| Plan only | Researches and proposes a plan; touches nothing until you approve it. |

### Context and usage

The right panel shows the context window in use, the tokens of the session (read and written, cache included) and your
plan's usage limits (5-hour session and week).

### Around each task

- **Git from the branch pill**: status, fetch, pull (fast-forward only), push (never forced), switch or create a
  branch. If there are uncommitted changes when switching, you choose to carry them along or stash them; the panel
  refuses if another task is working in the same folder.
- **Console** (Ctrl+`, ⌘J on a Mac): a real shell in the task's folder, next to the chat. What you type there does not go through
  Claude.
- **Claude in Chrome per task**: turn the browser tools on or off for one task.
- **Tools**: the MCP connectors and skills the session can use, with a filter; turn them on or off per project.
- **History and summary**: what you asked, in order, and an on-demand summary (what was asked, what is done, where it
  stands, what is left) when you come back to a long task.

## Why one agent per folder (and per branch)

```mermaid
sequenceDiagram
  participant You
  participant Panel
  participant Agent as Agent (own worktree)
  participant GitHub
  You->>Panel: New task in shop-api, separate copy, branch fix-login
  Panel->>Agent: git worktree add .claude/worktrees/fix-login
  Agent-->>Panel: Needs you: "Run pnpm test?"
  Panel-->>You: Desktop notification + card
  You->>Panel: Allow
  Agent->>GitHub: push fix-login, gh pr create
  GitHub-->>Panel: PR #42 with its checks (GitHub tab)
  You->>Panel: Merge
```

Each agent works on its own branch, so its result is a pull request. That is where [block 2, GitHub](github.md), takes
over: the panel shows the PR, its checks and its reviews next to the task that made it.
