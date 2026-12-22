# Block 3 · Jira: pick, create, assign and track issues

**The ticket's path**, the page every role starts on, shows the Jira project linked to each folder. From there you hand a
ticket to a new Claude agent, create tickets, move them through the workflow and see which agent is working on each one. When the agent's
PR is merged from the panel, the issue moves to Done.

**Would the departments agree?** Which departments review, what each looks at and when come from a *Revisión por
departamentos* / *Department review* section of the project's team document or shared document, one department per line
(*Producto (PM): ¿es lo que pide el ticket?*; the role in brackets says whom its question mentions), after an optional
*Cuándo:* line (*al abrir el PR*, *a mano* or *nunca*). Without the section there is no review: the panel makes no
departments up: a Jira task whose PR is open says so in one quiet line, *Cómo añadirla*, which leads to the
*Revisión por departamentos* card of *Contexto y normas*. That card shows the departments, whom each asks and when it runs,
or, without the section, an example to copy and a link to the document. Before opening its PR, the agent reviews its own change as those departments would
and writes that in the PR description, leaving the decisions that aren't its own as questions. Once the PR is open and the
task stops, the panel runs a separate, read-only reviewer (the ticket, the PRs' diff, the code around it and the project's
shared context; `CLAUDE_PANEL_REVIEW_MODEL`, Sonnet by default) that says, per department, *agrees*, *has doubts* or
*against*, and why. It shows under the task's PRs, folded into one line until you open it, and on the ticket in Camino (for Product too);
*Hablarlo en el chat* puts it in the task's message box to discuss it with Claude; each doubt comes with a question the person edits and posts on the ticket
with one click, mentioning who has that role in the team document's Configuración (no one if it doesn't say). The panel never
posts it alone. *Revisar otra vez* runs it again; a new PR does too. **Preferences → Tareas → Revisión por departamentos** can only hold it back for you: only when you ask (*Revisar*), or off (no self-review step either).

[← Back to the README](../README.md) · [Agents](agents.md) · [GitHub](github.md)

## Setup

1. Create an API token at **id.atlassian.com → Security → API tokens**.
2. In the panel, top bar → ⋯ → **Conectar Jira**: your site (`your-site.atlassian.net`), your Atlassian email and the token.
   The panel checks it against Jira before saving it to `~/.config/claude-panel/jira.json` with permissions `600`.
   The token stays on your computer and never goes through Claude. **Disconnect** deletes the file.
3. Link each folder to its Jira project once: the tab lists the projects you can see, pick one (**Change** later if
   needed). The links live in `~/.local/share/claude-panel/jira-links.json`.

The panel talks to Jira Cloud's REST API directly with your token; it doesn't need an MCP server or any Jira app.

## What you see

Every role starts on **the ticket's path** (*El camino del ticket*): one page with a strip of projects (*Todos los
proyectos* or one of them) and these tabs:

| Tab | What it has |
| --- | --- |
| **Tickets** | *Mi tramo* or *Todo el camino*, with a button to go from one to the other, and the steps in a line with how many tickets each has (click one to see only its tickets). *Mi tramo* has the tickets of your stretch of the path, grouped by step, and the tasks with no ticket. Click one to open it: its steps, its **description**, what the team asks in each step, its PRs on GitHub and its comments. *Todo el camino* has every ticket, as a board with one column per step of the team's workflow. |
| **Proyecto** | How the project is going, in your role's order (see below). **Nuevo ticket** opens its form. |
| **GitHub** | The project's repo: see [GitHub](github.md). Not for PM. |
| **Contexto y normas** | What Claude knows in the project and the team's norms for each step. |

Under the projects there is always the open project's row, on the path and in a task alike: **Tablero** (**Proyecto** when
it has no Jira) goes to the path as you left it, then each task has its tab, and **Nueva tarea** is last.

An open ticket has one green button, the most pressing thing to do (give it to Claude, answer it, fix or merge its PR, test
it, move it on), and next to it:

- **Acciones** (Ctrl+K / ⌘K): everything else that can be done with the ticket, its PRs and Claude, in one list with a
  search box. A PR that can't be merged says why there. The `···` of a PR opens the same list with only that PR's actions.
- **Comentarios**: a side panel with the Jira comments and, in a tab each, those of its PRs. Read, answer or let Claude
  propose an answer. What you were writing is kept when you close it.

Reading Jira again, opening the project in Jira and its document are in the `···` next to **Nuevo ticket**.

The ticket and its task are two whole pages, never one beside the other:

- **From a ticket to its task**: **Ir a la tarea** opens it, archived too. With several, the rest are in **Acciones**.
- **From a task to its ticket**: **Volver a Jira**, in the task's head and on top of its right column, in every task with a
  ticket. The icon next to it opens Jira. If the ticket is not on the path, only Jira is offered.

Inside a task, the right column (folded until you open it with **Detalles**) has only **Contexto** and **Tarea**: the
tickets are on the path, and the repo in its GitHub tab.

- **Which agent works on what**: a ticket that a panel task works on shows that task's status; the task, in turn, shows
  its ticket's key, name and status.
- **Comments for you**: a ticket you created or have, with comments someone wrote since you last read them in the panel,
  shows a small red badge and goes first in its group.

## The Proyecto tab

The ticket's path has a **Proyecto** tab, next to Tickets and GitHub, on the project picked in the strip
(or chosen in the tab, with *Todos los proyectos*).
What it shows, and in which order, comes from the role select in the top bar's ⋯ menu:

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
| **Epics** | Open epics with progress: children done / total, counted from one search `parent in (…)` (paged by 100). The due date, or the *Target end* of Plans when there is no due date. *Overdue* when the date has passed; *At risk* when it is `epic_risk_days` (Targets) away or less and under half is done; without that row, only *Overdue*. When the project's shared document links epics, those are the ones shown, in its order, from any Jira project and closed ones too, with the progress of the whole project on top, and no others. Blockers, For QA and Sprint then count only the tickets of those epics. | 2 searches (or more past 100 children) |
| **For QA** | Issues in the statuses that come before QA in the team's Jira workflow (code review, ready for QA; asked to Jira by status id), and what was done in the last 14 days. Without the workflow in the team document no status is QA's: it says so and only lists the done ones. | 1 search |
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
| **Sprint** | The board's active sprint: name, goal, dates, days left; progress by status category (to do / in progress / done) in tickets and story points when the site has that field; scope added after it started (created later, or moved into it later per the changelog's *Sprint* field); blocked tickets in it; tickets in progress with no change for `stuck_days` (Targets) or more; none without that row. | Board and active sprint (agile API), 1 search `sprint = <id>` (plus the document's epics, when it lists some) with the changelog (paged by 100) |
| **Ask Claude** | Two groups, both always there: **Producto** (stakeholder report, release notes, tickets without acceptance criteria or design, missing documentation) and **Equipo** (sprint report, prepare the daily, prepare the retro, what has been stuck for days and why, message to the team, sprint health for the retro opener); *Producto* also has the ready check. PM sees *Producto* first; EM *Equipo* first. | — |
| **Epics** | The overview's epics with progress. | Same as the project overview (shared cache) |
| **Context health** | Whether the project has a shared document, its last check and error, links that fail, and the open epics it never mentions (by key or title, in the local copy of the document and what it links; not when the document lists its epics: the rest are other projects'). | The local copy (`context/<project>/`) |
| **PRs** | Open PRs of the project's repos (every repo of a workspace) that are 3+ days old or have no review yet (drafts don't wait for review). | `gh pr list` per repo, in parallel |
| **QA queue** | The overview's *For QA*. | Same as the project overview |
| **Sprint health** (EM, PM) | One sprint (the running one, or any of the last 6 closed, in a select): **committed** (in it at the start), **delivered** (committed and done at its end), **carry-over** (in it at the end and not done) and **added mid-sprint**, each as % of the commitment, in story points when the tickets have them, else in tickets; each against the team's target (*Targets*, below) as *OK* or *Drifting*, never as one score. Delivered and carry-over get a verdict only once the sprint is closed. Tech debt's share shows only when Targets says which label marks it (`tech_debt_label`); otherwise *Unavailable*, not zero. Also the velocity: what was delivered on average in the last closed sprints (`velocity_window`, 3 by default), not adjusted to working days. Each number folds out into its tickets. | The board's sprints (agile API) and 1 search per sprint with the changelog: membership and status at the start and the end are rebuilt from each ticket's *Sprint* and *status* changes, so a closed sprint gives the same numbers as on the day it closed. Tickets removed from the sprint while it ran don't come back in that search, so they don't count. Sub-tasks and epics don't count. |
| **Ready check** (PM, EM) | The tickets in the future sprint Targets names in `ready_sprint` (without that row it asks for it), each against the team's **Definition of Ready**, item by item in the document's words. The panel checks the items it can tell from Jira: context (a *Context* field, a *Context* heading or an info panel in the description), acceptance criteria, design (*Check* when none is found: the panel can't tell UI work apart), an estimate under `max_estimate_before_split`, an owner for every open ticket it is blocked by or depends on, an epic, someone assigned, a description. Whether QA reviewed the criteria can't be read from Jira yet, so it says so; any other item is for a person. Without a Definition of Ready there is no verdict. Also how many sprints of work Ready holds (its estimate ÷ the velocity) against `ready_buffer`. Never moves a ticket. | 1 search of that sprint (first 100), 1 for the owners of the dependencies, and the velocity as above |

Every section loads on its own (one failing shows its error), the whole screen is cached for 60 seconds per project and ↻
reads it again. Nothing is written to Jira or GitHub.

Sprint health and the ready check load on their own, when their section is drawn (they read closed sprints, which the
rest doesn't need), cached for a minute; closed sprints' searches for an hour.

**Bugs and quality** (QA, EM). The project's bugs (type *Bug*, or the one Targets names in `bug_type`) against the team's
label rules, from an *Etiquetas de bugs* / *Bug labels* section of the team document, one rule per line: *Una de
quality-impact-\** (exactly one label with that prefix), *Una de quality-root-cause-\* antes de cerrarlo* (the same, once the
bug is closed), and *label: what it means* lines for the labels that apply only sometimes; the one whose meaning says it
reached production marks escaped bugs, the one that says it happened before marks recurring ones. It lists the open bugs and
those that moved in the window whose labels miss or repeat a group, and the quality numbers over the window (the days in
`reopen_rate_max`'s value, 28 by default): bugs escaped to production, the reopen rate (moved out of a done status ÷ moved
into one, flagged at `reopen_rate_max`) and the recurrence (created with the recurring label ÷ created). Without the section
the panel checks no labels, and escaped and recurrence are *unavailable*; the reopen rate needs no label.
CI health and observability have no source here and say *unavailable*, never zero. Three searches (open bugs, bugs updated
in the window with their changelog, and the labels in use), first 100 each; it doesn't read the Jira dashboard's saved
filters. Its Claude actions, in a **Calidad** group (QA sees only that one, EM it too): *Etiquetas de los bugs* proposes
the missing labels from the ones the team already uses, and *Revisión de calidad* fills in the review record; neither
labels anything (`bugs.json`).

**Next sprint** (inside Ready check, and an Equipo action). The top of Ready, in its order, while it fits the average velocity:
it stops at the first ticket that doesn't fit, leaves out tickets with no estimate (they can't be sized), and flags those with
no owner and those that don't pass the Definition of Ready yet. Not adjusted to working days or absences (nowhere to read
them from yet). The action *Próximo sprint* has Claude draft a sprint goal and the proposal from `ready.json`; only the
refinement owner and the EM change Jira.

**Stuck work.** Tickets in progress with no change for `stuck_days` (Targets; none without it) are in the Sprint section, with
the ones **waiting for QA** (in the workflow's step before QA), the longest first, and the scope added mid-sprint, for the
"same size goes out" decision.

**PR hygiene** (PRs section, and the GitHub tab's PR cards). When the team document's Configuración says *Título de las PR:
empieza por la clave de Jira*, an open PR whose title doesn't start with the project's Jira key (`ABC-12: …` or `[ABC-12] …`)
is flagged; without that line, titles are not checked. An open PR is *old* after `pr_old_days` (Targets). The PRs section also
checks in Jira, in one bulk request, that the ticket it names (in the title, else the branch) exists, and flags a PR with no
ticket. Drafts are left alone. Conventional commits are not checked.

**Epic from a brief** (Producto). Opens a field for the brief or PRD (a link or a few lines, up to 2000 characters) and has
Claude draft an epic with its stories, each with Context and testable acceptance criteria (happy path and main errors), as
the PM writes them: product epics and stories only, no technical tasks. Nothing is created in Jira without asking. The open
epics are in `epics.json`, so it doesn't repeat one.

**Bi-weekly update** (Producto). A draft for stakeholders: epic progress, the tickets finished in the last 14 days (`done.json`)
and the PRs merged in them (`merged.json`), risks and next steps, in the format of past updates when the project's context has
them (it says so when it doesn't).

**Sprint close summary.** *Resumen del cierre del sprint* (Equipo, and in Sprint health once the sprint picked there is
closed) drafts the summary for the team's channel: goal, what was delivered, what was carried over and which sprint each
ticket is in now, and the numbers against the targets. The person posts it.

**Definition of Done** (a ticket in Ready for QA, QA, deploy, verification or done; not for PM). The team's own list, from a
*Definition of Done* (or *Definición de hecho*) heading in the team document, or a page with that title in the project's
*Team* section: one item per line, shown in the document's words and order. Folded in the step the ticket is in, and read
when you open it. The panel checks the items it can tell, by what they say: a PR linked and every one merged; each approved
by someone; a feature flag named in the PR or the ticket (*check yourself* otherwise); a ticket comment that says it was
verified in the environment the item names (*Verificado en PRE*, *Tested in staging*); test files changed in the PR (*check
yourself* otherwise); no open bug or blocker linked; and any known gap the ticket names comes with a follow-up ticket (a key
in the same line, or a linked ticket). Any other item is *check yourself*. Without the list the panel checks nothing and says
how to add it. It only says what is missing; the ticket is moved by whoever the workflow says. Its PRs as the QA check reads
them, the issue's comments and links, and `gh pr view --json body,files` per PR.

**Change Quality Record** (inside the Definition of Done, folded). The team's own record, from a *Change Quality Record* (or
*Registro de calidad del cambio*) heading or page: its first line says when it applies, and each item is a field. Ready to
paste as a ticket comment, in the language the project publishes in (English by default). The panel fills only the fields
it can from what the ticket and its PRs say: the change summary with the ticket's link and its PRs (merged or not, who
approved them), the validation (the verification comment above) and the known gaps the ticket names. The rest is left *TO
FILL IN* for a person; the panel never writes a rollback plan. **Copiar** copies it; **Completarlo con Claude** starts a
task with it that fills what the code says and asks the person for the rest, without posting anything. Without that
section there is no record.

**The team's numbers: Targets.** A *Targets* (or *Objetivos*, *Umbrales*, *Thresholds*) heading in the team document,
with a `Key | Value | Source` table (or `key: value` lines). The panel reads the first number of each value, a range's
end (`1–1.5`) and whether it is a %:

| Key | Example | Used by |
| --- | --- | --- |
| `delivered_vs_committed_min` | 80% | Sprint health: delivered is OK at or above it |
| `carry_over_max` | 20% of commitment | Sprint health: carry-over is OK at or below it |
| `added_mid_sprint_max` | 10% of commitment | Sprint health: added is OK at or below it |
| `tech_debt_share` | 15% of sprint | Sprint health: shown next to tech debt's share |
| `tech_debt_label` | tech-debt | Sprint health: the Jira label that marks tech debt |
| `velocity_window` | last 3 sprints | Velocity: how many closed sprints |
| `ready_buffer` | 1–1.5 sprints of estimated work | Ready check: *OK*, *Too little* or *Too much* |
| `max_estimate_before_split` | 8 points | Ready check: an estimate this size or bigger fails |
| `ready_sprint` | Planning – Ready for a Sprint | Ready check: the sprint that holds Ready, by its exact name (required) |
| `reopen_rate_max` | 5% (28 days) | Bugs: the reopen rate is flagged at it; its days are the window |
| `bug_type` | Bug | Bugs: the issue type of bugs |
| `stuck_days` | 3 | Sprint: a ticket in progress with no change for this long is stuck |
| `pr_old_days` | 3 | PRs: an open PR older than this is flagged |
| `epic_risk_days` | 14 | Epics: one due within this many days with less than half done is at risk |

Other rows are kept and shown to Claude. Without the table the numbers show with no target and no verdict: the panel never
makes a threshold up. The table may be in the team document or another page of the project's *Team* section.

**Claude actions.** Each one starts a task in the project (at a workspace's root, in the main folder of a single repo).
First the panel writes what it gathered into a folder of the data folder, `estado/<project>-<id>/`: `ESTADO.md` (a short
summary, the list of files and the rules), `sprint.json`, `blockers.json`, `epics.json`, `qa.json`, `context.json`,
`prs.json`, plus `tickets.json` (open tickets with whether they have acceptance criteria and a design reference) for the
tickets action, `merged.json` (PRs merged in the last 14 days) for the release notes, `health.json` for *Sprint health*
and *Sprint close summary* (the table, the tickets behind each number and where carried-over work went), `ready.json` for
*Ready check* and `bugs.json` for the Calidad actions, and an empty `drafts/`. Claude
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

- Each issue shows what's missing to plan it, of what the team's **Definition of Ready** asks (see the ready check): an epic, an estimate (only when the board has an estimation field), a description, acceptance criteria (looked for in the description: *criterios de aceptación*, *acceptance criteria*, *AC:*, *DoD*, *dado/cuando/entonces*, *given/when/then*), someone assigned. Without a Definition of Ready nothing is marked missing, and the list says how to add one. Issues created in the last 7 days are *Nuevos*. Chips filter by each gap the list asks for, with counts.
- On each issue: priority, epic and sprint (applied in Jira when changed), **Asignármelo**, and **Pedir lo que falta**: an editable draft comment to the reporter, published only when you press *Publicar en Jira*.
- **Que Claude haga el triaje** writes the list to a folder in the data folder (`triage/<board>-<id>/BACKLOG.md` and `backlog.json`, purged after 7 days) and starts a task with a short message pointing to it, plus the team's triage skill when the team document has one. Claude proposes; it doesn't change Jira until you tell it.
## For QA

QA works from the path like everyone else: its stretch lists the tickets waiting for QA, and an open ticket has
**Probar con Claude** (see [Testing an issue](#testing-an-issue-qa)). The *Listo para probar* badges and the Playwright
buttons lived in the Jira tab inside a task, which is gone; they are not on the path yet.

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

**Where you see it** (every role): the steps of the path (point at one for what it means and who moves it), its
*Tickets* → *Todo el camino*, the norms of each step in a ticket; *Ver el flujo de Jira* in Detalles →
Contexto; *Flujo de Jira* in the project's context viewer; and Preferences → Equipo. A ticket's status says what it means
when you point at it.

**What it changes:**

- **Start / Give to Claude** move the ticket to the workflow's *in progress* status, never backwards. Without the workflow they
  don't move it.
- **Claude opening its PR** moves the ticket to the workflow's *review* status, only when the document says the panel moves it
  and without skipping statuses.
- **Merging a PR** moves its ticket to the status after the merge only when the document says the panel moves it. If Jira
  or a person does, the panel leaves it and says so.
- **Change status**: a move that skips statuses names them before you confirm it.
- **QA**: the queue is grouped by *ready for QA*, *in QA* and *verification after the deploy*; code review is no longer in
  it. *Listo para probar* counts only the first two; past those, a ticket shows *Ya pasó QA*. A ticket comment counts as
  the dev's notice only when it uses the words the team document's Configuración gives (*Aviso de listo para QA: …*).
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

A ticket on the path shows the same PRs in its *PRs en GitHub* box, also when its task is archived.

Claude opens the PR; the panel, not Claude, moves the ticket when the turn ends, through Jira's REST API. Without the team's
workflow it stays where it is: the panel doesn't guess the review status from the names. It never goes backwards, a draft PR doesn't move it, and each PR moves it once: if you move the ticket back
by hand, it stays there.

## Closing the loop

When you merge a PR from the [GitHub tab](github.md) or from the ticket's page (its *PRs en GitHub* box gives each PR a
colour for where it is — merged, approved, changes requested, waiting for review, draft —, tiles with who approved it, who
asks for changes, its comments and its checks as a bar, lets you mark it ready, update or merge it, hand it to Claude
(fix it, answer its comments, review it), ask Copilot for a review or close it — the same as the GitHub tab —, and folds its conversation and
review threads underneath to read, answer and resolve; the ticket's Jira comments are folded the same way, open when
something is new), and its title or branch names a
Jira issue (`ABC-12`), the panel moves that issue on once none of its PRs is still open (with several, the last merge
moves it):

- With the team's workflow: as above.
- Without one, it stays where it is and the panel says why: it doesn't guess which status comes after the merge.

If Jira refuses (a required field, a workflow rule) the merge still happens and the panel shows Jira's message.

See [block 1, agents](agents.md), for how each agent gets its own folder and branch.
