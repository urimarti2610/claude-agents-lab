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
  P --> L["Issue list<br/>by status · sprint / open / done · mine"]
  L --> G["Give to Claude"]
  L --> Q["Test (QA)"]
  Q --> QA["New QA agent<br/>own copy on qa/ABC-12"]
  L --> S["Start"]
  L --> M["Move to a status"]
  N["New issue (+)"] --> P
  N --> G
  G --> A["New agent<br/>own branch ABC-12-…"]
```

- **Issues** of the linked project, in one group per status, in the order of the board's columns (*To Do*, *Blocked*,
  *In Progress*…): the team's board when it has this project's statuses, else the project's own. A status the board leaves
  out goes where the team's workflow puts it, or with the ones of its category. Groups show how many issues they have and fold; the panel
  remembers it. Epics (and anything above them) are containers, not work, so they are left out.
- **Each issue** is its title and one line with key, type and assignee. Click the title to open it: *Give to Claude*,
  *Test (QA)*, *Start* and the statuses it can move to. With a mouse, the main action (*Give to Claude*, or *Test (QA)*
  with the QA role) also shows on the issue you point at.
- **What is listed**: *Sprint* (everything in the board's active sprint, done included), *Open* (the default) or *Done*
  in the whole project. *Mine* keeps the ones assigned to you. Both are remembered.
- **New issue**: the **+** on top, next to refresh. What you write stays if the list is read again.
- **Search**: text (summary, description and comments, through JQL `text ~`) or an issue key (`UM-12`), asked to Jira
  as you type; Esc clears it. Characters that are Lucene operators (`- * ( ) " :`…) are treated as spaces.
- **Epic**: when the project has open epics or its shared document lists some (from other Jira projects too), a menu keeps only one epic's tickets (`parent = …`). When the document lists epics, the menu has only those, and the list (sprint, open and done) shows only their tickets, since a sprint can hold several projects' epics; tickets without an epic are left out too. *Everything in ABC*, in the same menu, shows the whole Jira project. Search and epic last
  while the page is open; *Clear filters* resets them when nothing matches.
- Links to the project's **board** and, on scrum boards, its **backlog**; *Change*, to link another Jira project, is at the bottom.
- **Which agent works on what**: an issue that a panel task works on shows *Claude: <task>*; click it to open that
  task. The task, in turn, shows *This task works on ABC-12*.
- **Comments for you**: a ticket you created or have, with comments someone wrote since you last read them in the panel, shows a small red badge with how many and goes first in its status group. Click the badge to read and answer them (see [Panel reference](panel.md)).

## The Proyecto tab

The side panel has a fourth tab next to Detalles, Jira and GitHub: **Proyecto**, on the project of the open task or folder.
What it shows, and in which order, comes from the role select in the top bar:

| Role | Sections, in order |
| --- | --- |
| **DEV** | Sprint, Create a ticket, Blockers, Epics. Read from Jira alone, without PRs or triage |
| **QA** | For QA, Blockers, Epics, Create a ticket |
| **EM** | Sprint, Blockers, Ask Claude, PRs, Epics, For QA, Context health, Create a ticket. Plus the **Triaje** button |
| **PM** | Epics, Sprint, Ask Claude, Context health, Blockers, For QA, PRs, Create a ticket. Plus the **Triaje** button |

The first ones start open (two for DEV, three for QA, four for EM and PM); what you fold or unfold is remembered in this
browser. Changing role redraws the tab.

A project with no shared document shows none of this, whatever the role: the tab explains what the document is and how to
add it (connect Jira if it isn't, create the page from an example to copy, paste its link). Once linked, the sections appear.

## Project overview

These sections read the linked Jira project:

| Section | What it shows | Jira requests |
| --- | --- | --- |
| **Blockers** | Open issues that are flagged (*Impediment*, `flagged is not EMPTY`) or *is blocked by* an issue that is not done yet (from `issuelinks`; one whose blockers are all done drops out). Who has each one, which issues block it, and since when (from the changelog: when the flag was set or the blocking link added), the longest blocked first. | 1 search with the changelog |
| **Epics** | Open epics with progress: children done / total, counted from one search `parent in (…)` (paged by 100). The due date, or the *Target end* of Plans when there is no due date. *Overdue* when the date has passed; *At risk* when it is 14 days away or less and under half is done. When the project's shared document links epics, those are the ones shown, in its order, from any Jira project and closed ones too, with the progress of the whole project on top, and no others. Blockers, For QA and Sprint then count only the tickets of those epics. | 2 searches (or more past 100 children) |
| **For QA** | Issues in a status whose name looks like QA, testing or review (`QA`, `UAT`, `Test`, `Testing`, `Review`, `En revisión`, `Pruebas`, `Validación`, `Verificar`…; matched in the project's statuses, done ones left out, and asked to Jira by status id), and what was done in the last 14 days. Without such statuses it says so and only lists the done ones. | 1 search |
| **Create a ticket** | Type (the project's standard types; *Bug* preselected for QA, *Task* otherwise), title, description and an optional open epic as parent. Same path as **New issue (+)**: assigned to you. | 1 create |

Searches are cached for 60 seconds, like the rest of the tab; ↻ reads them again. The *Flagged* and *Target end*
fields have a different id on each site: the panel finds them once a day in `/rest/api/3/field`. Calendars (sprint
reviews, release dates) are not part of it.

## Project status (EM, PM; the sprint, DEV too)

For **EM** and **PM**, the Proyecto tab adds the state of the sprint, the PRs and the project's context, with Claude actions
for the people who manage it. In Detalles, *Calidad* and *MCP y skills* move below and start folded (once; they open again
when you go back to DEV or QA).

| Section | What it shows | Where it comes from |
| --- | --- | --- |
| **Sprint** | The board's active sprint: name, goal, dates, days left; progress by status category (to do / in progress / done) in tickets and story points when the site has that field; scope added after it started (created later, or moved into it later per the changelog's *Sprint* field); blocked tickets in it; tickets in progress with no change for 3+ days. | Board and active sprint (agile API), 1 search `sprint = <id>` (plus the document's epics, when it lists some) with the changelog (paged by 100) |
| **Ask Claude** | Two groups, both always there: **Producto** (stakeholder report, release notes, tickets without acceptance criteria or design, missing documentation) and **Equipo** (sprint report, prepare the daily, prepare the retro, what has been stuck for days and why, message to the team). PM sees *Producto* first; EM *Equipo* first. | — |
| **Epics** | The overview's epics with progress. | Same as the project overview (shared cache) |
| **Context health** | Whether the project has a shared document, its last check and error, links that fail, and the open epics it never mentions (by key or title, in the local copy of the document and what it links; not when the document lists its epics: the rest are other projects'). | The local copy (`context/<project>/`) |
| **PRs** | Open PRs of the project's repos (every repo of a workspace) that are 3+ days old or have no review yet (drafts don't wait for review). | `gh pr list` per repo, in parallel |
| **QA queue** | The overview's *For QA*. | Same as the project overview |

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
| **Give to Claude** | Assigns the issue to you, moves it to *in progress* and opens a **new Claude task** in a separate copy on its own branch (`ABC-12-short-summary`). The agent reads the issue, proposes a plan before touching code, and when it is done and tested pushes and opens a PR titled `ABC-12: <summary>` with the issue link. It doesn't merge: you do, from the GitHub tab. What it will do at the end, and then what it did, is shown above the message box (see [What the task hands over](#what-the-task-hands-over)). |
| **Continue with Claude** | On a ticket whose Claude task is archived (the ticket keeps the link to it): reactivates that task with its conversation, its copy and its branch, ready for you to write what is missing. Nothing is sent. If the branch was deleted after the merge, it is made again from the remote; if Claude Code no longer keeps the conversation (it deletes them after 30 days by default), the panel says so and Claude starts without remembering it. *New task* starts another one instead. |
| **Test (QA)** | Opens a **new Claude task that tests the issue** (see [Testing an issue](#testing-an-issue-qa)). Inside every open issue; it is the main (green) button with the QA role or when the status name reads like QA or review (*Ready for QA*, *In review*, *Testing*, *Validación*…). It doesn't touch the issue. If an open QA task for it exists, the button says *Open QA* and opens it. |
| **Start** | Only assigns it to you and moves it to *in progress*, for work you do yourself. |
| **Change status** | Inside an open issue: its current status → a menu with the ones its workflow allows from there (Jira decides which), in the board's order, and **Confirm**. Nothing moves until you confirm; before that it shows what the status means for the team and which steps the move would skip. |
| **New issue (+)** | Creates an issue in the linked project (type *Task*, or the project's first standard type), assigned to you, with an optional description. |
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

### The team's steps and the result

The team document says how QA works, under its **QA** section (the template in Preferences → Equipo has it):

```markdown
## QA

### Cómo probamos un ticket
- Probar A, B y C
- Dejar las pruebas en el ticket
- OK → Ready for Deployment
- Error → To Do
```

The bullets are the steps. The two results can also be written as *ok? -> pasar a …*, *Si falla, devolverlo a …*, *If it
passes, move it to …* or table rows. Every heading in the QA section is also a Claude skill for whoever has the QA role;
if the one with the results has no bullets, the other headings are the steps.

A *Test (QA)* task then shows, above the message box:

- **When QA is done**: the steps, the ticket's status now and a button per result (*OK → Ready for Deployment*, *Error → To Do*).
- The button moves the ticket in Jira. The person decides: Claude only says in its report whether the result is OK or Error.
- A ticket still in *Ready for QA* goes through *In QA* on its way. Any other status in between is not skipped: the ticket
  stays and the panel says why.
- Without an *OK → …* line, the status after QA in the team's workflow is used (no button if Jira moves it there). Without
  an *Error → …* line, or with a status this Jira doesn't have, the strip says so and links the document.

Claude gets the section's text in `INDEX.md`, and it comes before the steps above. The strip needs a team document; e2e
tasks don't have it.

## Triage of the team's board (EM, PM)

Choose the team's board in Preferences → Equipo. The **Triaje** button in the Proyecto tab lists what's pending on it: the backlog when the board has sprints (Jira Agile `/board/{id}/backlog`), otherwise every open issue on the board. Epics are left out.

- Each issue shows what's missing to plan it: no epic, no estimate (only when the board has an estimation field), no description, no acceptance criteria (looked for in the description: *criterios de aceptación*, *acceptance criteria*, *AC:*, *DoD*, *dado/cuando/entonces*, *given/when/then*; bugs are exempt), no assignee. Issues created in the last 7 days are *Nuevos*. Chips filter by each gap, with counts.
- On each issue: priority, epic and sprint (applied in Jira when changed), **Asignármelo**, and **Pedir lo que falta**: an editable draft comment to the reporter, published only when you press *Publicar en Jira*.
- **Que Claude haga el triaje** writes the list to a folder in the data folder (`triage/<board>-<id>/BACKLOG.md` and `backlog.json`, purged after 7 days) and starts a task with a short message pointing to it, plus the team's triage skill when the team document has one. Claude proposes; it doesn't change Jira until you tell it.
## For QA: ready to test, the dev's checks and Playwright

With **QA picked in the top bar**, the Jira tab helps whoever tests. DEV, EM and PM see it as before.

**Listo para probar.** Under each ticket's summary, a badge and its main reason; click the line for every reason:

| Badge | When |
| --- | --- |
| Green, *Listo para probar* | A merged PR, or an open one (not a draft) whose CI is green or has no checks, **and** a QA status or a "ready for QA" comment. The dev's checks, if attached, don't fail. |
| Yellow, *Casi* | There is a PR, but its checks fail or are running, it is a draft, there is no QA status nor ready comment yet, or the dev's checks fail. |
| Grey, *Aún no* | No open or merged PR. |

Where each signal comes from, read only and never through an MCP:

- **Status**: the same QA status detection as the project overview (`QA`, `Review`, `Testing`, `Pruebas`, `Validación`…).
- **PRs**: the latest 100 PRs of the project's repos (`gh pr list`, one call per repo) whose title, branch or description name the key; a ticket with none there asks Jira's development panel (the same lookup as *Test (QA)*). Then, per PR found, `gh pr view` for its head, the CI of that head (`statusCheckRollup`) and its comments.
- **Comments**: those written since the ticket's last status change (from its changelog) that say *listo para QA*, *lista para QA*, *ready for QA*, *para probar*, *ready to test* or *listo para probar*, in any case and with or without accents.
- **The dev's checks**: the quality-standards report the dev's panel posted on the PR (Detalles → Calidad → attach to the PR; found by its hidden marker).

Only the tickets on screen are asked, in one request after the list shows (one Jira search with `key in (…)` for all of them), and the answers are kept 60 seconds like the rest of the tab; ↻ asks again.

**Comprobaciones del DEV.** The ticket's detail lists, per PR, each standard of that report (passed, failed, pending or skipped, *only warns* when it doesn't block), its result and links to its screenshots and design comparisons (on the repo's `claude-panel-evidence` branch), the commit it was checked at and whether the PR has moved on since (*the PR is at …: what was checked may not be the latest*). Without a report: *El dev no ha adjuntado comprobaciones*.

**Para probar.** A switch next to the status filters keeps only green and yellow tickets, green first (remembered in this browser).

**Playwright.** When a repo of the project has a `playwright.config.{ts,js,mjs,cjs}` (at its root or up to two folders down, `node_modules` left out), each ticket also offers:

| Action | What it does |
| --- | --- |
| **Escribir el test e2e de este ticket** | Same files as *Test (QA)*, with an `INDEX.md` whose steps are: follow the existing specs' style, one test per acceptance criterion, run it until it passes with the PR's code (or say it's an app bug), commit the spec on branch `e2e/ABC-12`. Claude in Chrome on, to look at the app. |
| **Ejecutar los e2e** | Same files; the steps: bring in the PR's code, run the specs related to the ticket first and then the rest, report passing / failing / flaky with traces and screenshots in `evidence/`. Branch `qa/ABC-12-e2e`. |

Both start a task whose first message is a few lines: the folder and the steps, never the content. `INDEX.md` says where the Playwright config is. Skills whose name or description mention Playwright, e2e, testing or QA are named in the message of these tasks and of *Test (QA)*; if some (or such plugins) are switched off in this project, a line above the list turns them on with one click (the same switch as *MCP y skills*). An open e2e task shows *Open the e2e test* / *Open the e2e run* instead.

## The team's Jira workflow

Every team has its own statuses. Write them once, in order, under a **Flujo de Jira** heading (*Jira workflow* also works)
in the [team document](panel.md), in the *Para todos* section. The template in Preferences → Equipo has this one:

| Estado | Qué significa | Lo mueve | Qué comprobar |
| --- | --- | --- | --- |
| To Do | Está por hacer | EM | Tiene criterios de aceptación |
| In Progress | Se ha empezado | Panel | Tiene persona asignada |
| In Code Review | PR abierto | Jira | CI en verde y PR enlazado |
| Ready for QA | PR mergeado y entorno creado | Jira | El enlace al entorno está en el ticket |
| In QA | QA lo está mirando | QA | |
| Ready for Deployment | QA lo ha comprobado y funciona | QA | |
| Post Deploy Verification | Desplegado, falta comprobarlo en producción | Jira | |
| Done | Verificado en producción | QA | Cumple la Definition of Done |

Plain lines work too: `To Do > In Progress > … > Done`, then `Ready for QA: PR merged (lo mueve Jira)` for each one. The
status names must be Jira's (case and spaces don't matter). **Lo mueve** (who moves it): *Panel*, *Jira* (its
automations) or a person; empty counts as Jira.

It applies to the linked Jira projects that have at least 60 % of those statuses; a side project with three columns keeps
working as before.

**Where you see it** (every role): the folded **Flujo de Jira** box on top of the Jira tab, with what each status means,
who moves it, what the panel does there and a link to the document it comes from; *Ver el flujo de Jira* in Detalles →
Contexto; *Flujo de Jira* in the project's context viewer; and Preferences → Equipo. A ticket's status says what it means
when you point at it.

**What it changes:**

- **Start / Give to Claude** move the ticket to the workflow's *in progress* status, never backwards.
- **Claude opening its PR** moves the ticket to the workflow's *review* status, only when the document says the panel moves it
  and without skipping statuses.
- **Merging a PR** moves its ticket to the status after the merge only when the document says the panel moves it. If Jira
  or a person does, the panel leaves it and says so.
- **Change status**: a move that skips statuses names them before you confirm it.
- **QA**: the queue is grouped by *ready for QA*, *in QA* and *verification after the deploy*; code review is no longer in
  it. *Listo para probar* counts only the first two; past those, a ticket shows *Ya pasó QA*.
- **EM and PM**: *Por estado* in the Proyecto tab shows the active sprint along the workflow: tickets per status, blocked
  ones and how many days the oldest has been there. Claude's reports get the same data.
- **Claude**: the section is a skill, described so that Claude reads it before moving a ticket, with the rules (one status
  at a time, only when it's already true, never on its own). *Give to Claude* also says it in the first message.

The panel can't check conditions outside Jira and GitHub, such as whether the PR environment exists: they are shown, not
enforced.

## What the task hands over

A strip above the message box, in every task that works on a ticket:

- **When done**, from the start: it will open a PR, and where the ticket goes then and who moves it (the panel, Jira or a
  person, as the team's workflow says).
- **Created N PRs**, once there are any: each PR with its link, title and state (open, draft, merged, closed), and the
  ticket's move (*In progress → In code review*), or why it stayed. Tasks without a ticket show their PRs too.

The ticket in the Jira tab shows the same PRs under its task, also when the task is archived.

Claude opens the PR; the panel, not Claude, moves the ticket when the turn ends, through Jira's REST API. Without a team
workflow it goes from *in progress* to the project's review status (*In review*, *Code review*…), and stays where it is if
there is none. It never goes backwards, a draft PR doesn't move it, and each PR moves it once: if you move the ticket back
by hand, it stays there.

## Closing the loop

When you merge a PR from the [GitHub tab](github.md) or from the ticket's page (its *PRs en GitHub* box gives each PR a
colour for where it is — merged, approved, changes requested, waiting for review, draft —, tiles with who approved it, who
asks for changes, its comments and its checks as a bar, lets you mark it ready or merge it, and folds its conversation and
review threads underneath to read, answer and resolve; the ticket's Jira comments are folded the same way, open when
something is new), and its title or branch names a
Jira issue (`ABC-12`), the panel moves that issue on once none of its PRs is still open (with several, the last merge
moves it):

- With the team's workflow: as above.
- Without one, to the first *done* status, unless the project has statuses that look like they come after the merge (QA,
  deploy, verification): then it stays where it is and the panel says why.

If Jira refuses (a required field, a workflow rule) the merge still happens and the panel shows Jira's message.

See [block 1, agents](agents.md), for how each agent gets its own folder and branch.
