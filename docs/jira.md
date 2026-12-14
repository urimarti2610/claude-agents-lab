# Block 3 · Jira: pick, create, assign and track issues

The **Jira** tab in the right panel shows the Jira project linked to the folder. From there you hand an issue to a new
Claude agent, create issues, move them through the workflow and see which agent is working on each one. When the agent's
PR is merged from the panel, the issue moves to Done.

[← Back to the README](../README.md) · [Agents](agents.md) · [GitHub](github.md)

## Setup

1. Create an API token at **id.atlassian.com → Security → API tokens**.
2. In the panel, Jira tab → **Connect**: your site (`your-site.atlassian.net`), your Atlassian email and the token.
   The panel checks it against Jira before saving it to `~/.config/claude-panel/jira.json` with permissions `600`.
   The token stays on your computer and never goes through Claude. **Disconnect** deletes the file.
3. Link each folder to its Jira project once: the tab lists the projects you can see, pick one (**Change** later if
   needed). The links live in `~/.local/share/claude-panel/jira-links.json`.

The panel talks to Jira Cloud's REST API directly with your token; it doesn't need an MCP server or any Jira app.

## What you see

```mermaid
flowchart LR
  F["Folder in ~/dev"] -- "linked once" --> P["Jira project ABC"]
  P --> L["Issue list<br/>mine / all · current sprint"]
  L --> G["Give to Claude"]
  L --> S["Start"]
  L --> M["Status menu"]
  N["+ New issue"] --> P
  N --> G
  G --> A["New agent<br/>own branch ABC-12-…"]
```

- **Issues** of the linked project: key, type, priority, status, assignee and summary. Epics (and anything above them)
  are containers, not work, so they are left out.
- **Filters**: *Mine* or *All*, and *Current sprint* (everything in the board's active sprint, closed included) or the
  whole *Project*. In the sprint, chips filter by status with counts; in the project, *Open* (the default), *To do*,
  *In progress* or *Done* are asked to Jira, so done issues can be found too. The filters are remembered.
- **Search**: text (summary, description and comments, through JQL `text ~`) or an issue key (`UM-12`), asked to Jira
  as you type; Esc clears it. Characters that are Lucene operators (`- * ( ) " :`…) are treated as spaces.
- **Epic**: when the project has open epics, a menu keeps only one epic's tickets (`parent = …`). Search and epic last
  while the page is open; *Clear filters* resets them when nothing matches.
- Links to the project's **board** and, on scrum boards, its **backlog**.
- **Which agent works on what**: an issue that a panel task works on shows *Claude: <task>*; click it to open that
  task. The task, in turn, shows *This task works on ABC-12*.

## Actions

| Action | What it does |
| --- | --- |
| **Give to Claude** | Assigns the issue to you, moves it to the workflow's first *in progress* status and opens a **new Claude task** in a separate copy on its own branch (`ABC-12-short-summary`). The agent reads the issue, proposes a plan before touching code, and when it is done and tested pushes and opens a PR titled `ABC-12: <summary>` with the issue link. It doesn't merge: you do, from the GitHub tab. |
| **Start** | Only assigns it to you and moves it to *in progress*, for work you do yourself. |
| **Status menu** | Moves the issue to any status its workflow allows from where it is now (Jira decides which). |
| **+ New issue** | Creates an issue in the linked project (type *Task*, or the project's first standard type), assigned to you, with an optional description. |
| **Create and give to Claude** | The same, and right away hands it to a new agent as above. |
| Open in Jira | Opens the issue in your browser. |

## Closing the loop

When you merge a PR from the [GitHub tab](github.md) and its title or branch names a Jira issue (`ABC-12`), the panel
moves that issue to the first *done* status of its workflow and tells you so. If Jira refuses (a required field, a
workflow rule) the merge still happens and the panel shows Jira's message.

```mermaid
stateDiagram-v2
  [*] --> ToDo: + New issue
  ToDo --> InProgress: Give to Claude / Start
  InProgress --> InProgress: agent works, PR open
  InProgress --> Done: PR merged from the panel
  Done --> [*]
```

See [block 1, agents](agents.md), for how each agent gets its own folder and branch.
