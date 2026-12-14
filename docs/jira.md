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

## Project overview (QA, product, EM)

**Vista del proyecto**, next to the board link, opens one dialog over the linked Jira project for the people around the
code. A switch at the top, **QA / Producto / EM**, only changes which section comes first (remembered in this browser):
QA sees *For QA* first, product sees *Epics*, an EM sees *Blockers*. Every section is always there.

![Project overview](screenshots/project-view.png)

| Section | What it shows | Jira requests |
| --- | --- | --- |
| **Blockers** | Open issues that are flagged (*Impediment*, `flagged is not EMPTY`) or *is blocked by* an issue that is not done yet (from `issuelinks`; one whose blockers are all done drops out). Who has each one, which issues block it, and since when (from the changelog: when the flag was set or the blocking link added), the longest blocked first. | 1 search with the changelog |
| **Epics** | Open epics with progress: children done / total, counted from one search `parent in (…)` (paged by 100). The due date, or the *Target end* of Plans when there is no due date. *Overdue* when the date has passed; *At risk* when it is 14 days away or less and under half is done. | 2 searches (or more past 100 children) |
| **For QA** | Issues in a status whose name looks like QA, testing or review (`QA`, `UAT`, `Test`, `Testing`, `Review`, `En revisión`, `Pruebas`, `Validación`, `Verificar`…; matched in the project's statuses, done ones left out, and asked to Jira by status id), and what was done in the last 14 days. Without such statuses it says so and only lists the done ones. | 1 search |
| **Create a ticket** | Type (the project's standard types; *Bug* preselected for QA, *Task* otherwise), title, description and an optional open epic as parent. Same path as **+ New issue**: assigned to you. | 1 create |

Searches are cached for 60 seconds, like the rest of the tab; ↻ reads them again. The *Flagged* and *Target end*
fields have a different id on each site: the panel finds them once a day in `/rest/api/3/field`. Calendars (sprint
reviews, release dates) are not part of it.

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
