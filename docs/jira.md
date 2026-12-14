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
  L --> Q["Test (QA)"]
  Q --> QA["New QA agent<br/>own copy on qa/ABC-12"]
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
code. A switch at the top, **QA / Producto / EM**, only changes which section comes first (remembered in this browser; until you pick one, it follows Preferences → General → Yo soy):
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

## Project status (EM, PM)

**Estado del proyecto** puts the state of the sprint, the product and the project's context on one screen, with Claude
actions for the people who manage it. Anyone opens it from the Jira tab (next to *Vista del proyecto*). With Preferences →
General → Yo soy set to **EM** or **PM**, Detalles starts with an *Estado del proyecto* box (the sprint in one line, its
progress, blockers, PRs waiting and epics missing from the document) and its **Abrir el estado del proyecto** button; *Calidad*
and *MCP y skills* move below and start folded (once; they open again when you go back to DEV or QA). DEV sees no change.

| Section | What it shows | Where it comes from |
| --- | --- | --- |
| **Sprint** | The board's active sprint: name, goal, dates, days left; progress by status category (to do / in progress / done) in tickets and story points when the site has that field; scope added after it started (created later, or moved into it later per the changelog's *Sprint* field); blocked tickets in it; tickets in progress with no change for 3+ days. | Board and active sprint (agile API), 1 search `sprint = <id>` with the changelog (paged by 100) |
| **Ask Claude** | Two groups, both always there: **Producto** (stakeholder report, release notes, tickets without acceptance criteria or design, missing documentation) and **Equipo** (sprint report, prepare the daily, prepare the retro, what has been stuck for days and why, message to the team). PM sees *Producto* first; everyone else *Equipo* first. | — |
| **Epics** | The overview's epics with progress. | Same as *Vista del proyecto* (shared cache) |
| **Context health** | Whether the project has a shared document, its last check and error, links that fail, and the open epics it never mentions (by key or title, in the local copy of the document and what it links). | The local copy (`context/<project>/`) |
| **PRs** | Open PRs of the project's repos (every repo of a workspace) that are 3+ days old or have no review yet (drafts don't wait for review). | `gh pr list` per repo, in parallel |
| **QA queue** | The overview's *For QA*. | Same as *Vista del proyecto* |

Every section loads on its own (one failing shows its error), the whole screen is cached for 60 seconds per project and ↻
reads it again. Nothing is written to Jira or GitHub.

**Claude actions.** Each one starts a task in the project (at a workspace's root, in the main folder of a single repo).
First the panel writes what it gathered into a folder of the data folder, `estado/<project>-<id>/`: `ESTADO.md` (a short
summary, the list of files and the rules), `sprint.json`, `blockers.json`, `epics.json`, `qa.json`, `context.json`,
`prs.json`, plus `tickets.json` (open tickets with whether they have acceptance criteria and a design reference) for the
tickets action and `merged.json` (PRs merged in the last 14 days) for the release notes, and an empty `drafts/`. Claude
may read that folder without asking. Its first message is short (a few hundred characters): what to produce, the folder,
and where to leave the draft (`drafts/<name>.md`). Anything that goes outward (Jira comments, Confluence pages, messages)
is only a draft and Claude must ask before publishing it. The project's shared document still reaches Claude as its short
map. Archiving the task deletes its folder; one prepared but never started is deleted a day later.

## Actions

| Action | What it does |
| --- | --- |
| **Give to Claude** | Assigns the issue to you, moves it to the workflow's first *in progress* status and opens a **new Claude task** in a separate copy on its own branch (`ABC-12-short-summary`). The agent reads the issue, proposes a plan before touching code, and when it is done and tested pushes and opens a PR titled `ABC-12: <summary>` with the issue link. It doesn't merge: you do, from the GitHub tab. |
| **Test (QA)** | Opens a **new Claude task that tests the issue** (see [Testing an issue](#testing-an-issue-qa)). Shown on every issue, and highlighted (green) when the status name reads like QA or review (*Ready for QA*, *In review*, *Testing*, *Validación*…). It doesn't touch the issue. If an open QA task for it exists, the button says *Open QA* and opens it. |
| **Start** | Only assigns it to you and moves it to *in progress*, for work you do yourself. |
| **Status menu** | Moves the issue to any status its workflow allows from where it is now (Jira decides which). |
| **+ New issue** | Creates an issue in the linked project (type *Task*, or the project's first standard type), assigned to you, with an optional description. |
| **Create and give to Claude** | The same, and right away hands it to a new agent as above. |
| Open in Jira | Opens the issue in your browser. |

## Testing an issue (QA)

For whoever tests what others built. **Test (QA)** first gathers, read only, everything about the issue and writes it
as Markdown in the panel's data folder, one folder per QA task (`~/.local/share/claude-panel/qa/ABC-12-<id>/`):

| File | What it has |
| --- | --- |
| `INDEX.md` | The list of files, the steps and the rules below. |
| `issue.md` | Summary, type, status, priority, people, epic, labels, components, versions, **acceptance criteria** (a field named *Acceptance criteria* / *Criterios de aceptación*, else a section of the description with that heading or *Hecho cuando* / *Done when*), description, environment, subtasks, linked issues and attachment names. |
| `comments.md` | Every comment, oldest first. |
| `prs.md` | The PRs linked to the issue, merged or not: title, state, URL, branch → base, and for each one its changed files with lines added and removed and its description; plus all changed files together, to find the e2e tests that touch them. |
| `evidence/` | Empty: Claude leaves its screenshots, test output and `REPORT.md` there. |

The PRs come from Jira's development panel (the dev-status API, the same data as the issue's *Development* box, with the
GitHub for Jira app or the older GitHub integration). When it has none, the panel searches GitHub with
`gh pr list --search "ABC-12" --state all` in the task's repo (every repo of a workspace at its root) and keeps the PRs
whose title, branch or description name the key. Each PR's files come from `gh pr view`. Nothing is written to Jira or GitHub.

Then a task starts in its own copy on branch `qa/ABC-12` (at a workspace's root, in the root), with **Claude in Chrome
on**, and Claude may read that folder without asking. Its first message is short: the folder and the steps, never the
content (Claude reads the files it needs, the project's shared document included, which it already gets as a map):

1. List the manual test cases from the acceptance criteria and the changes.
2. Run them in the browser with Claude in Chrome when the app runs locally.
3. Run the related Playwright e2e tests, if the repo has them.
4. Finish with a report: passed / failed / not testable, with the paths of the evidence.

It asks you before running anything that writes to shared environments (staging, production, shared databases or APIs,
real emails), doesn't comment on or move the issue or the PRs unless you ask, and doesn't change code to make a test pass.
To test an open PR's code, Claude fetches its branch into the copy (`git fetch origin <branch>`, `git switch --detach FETCH_HEAD`).
Archiving the task deletes its folder; one gathered but never started is deleted a day later.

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
