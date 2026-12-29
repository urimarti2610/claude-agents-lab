# Block 2 · GitHub: pull requests, Actions and security

The **GitHub** tab of the ticket's path (next to Tickets and Proyecto) shows the repo of the project picked
in the strip, or chosen in the tab, whatever task is open; a workspace picks one of its repos. Without leaving the panel:
open pull requests with their checks, the latest GitHub Actions runs and the Dependabot security alerts. Direct
actions (merge, re-run, close…) run right away through `gh`; anything that needs thinking ("fix it", "review these",
"combine them") opens a new Claude task in its own copy of the code.

[← Back to the README](../README.md) · [Agents](agents.md) · [Jira](jira.md)

## Setup

- Install the [GitHub CLI](https://cli.github.com) and sign in once: `gh auth login`. The panel uses your login; it
  stores no GitHub token of its own.
- The project's `origin` remote must point to `github.com`. In a workspace, the tab has a selector to pick which repo
  to show.
- Nothing runs on its own: every action is a click by you, and destructive ones ask for confirmation first.

```mermaid
flowchart LR
  T["Task / folder"] --> R["origin → owner/repo"]
  R --> PR["Pull requests<br/>checks · reviews · conflicts"]
  R --> AC["Actions<br/>last runs"]
  R --> SE["Security<br/>Dependabot alerts"]
  PR -- "Merge" --> J[("Jira issue → Done")]
  PR & AC & SE -- "Let Claude fix it" --> N["New task<br/>own worktree"]
```

## Pull requests

A PR looks the same wherever it shows (this tab, the PRs under a Jira ticket, and the **Pull requests** section of a
task's *Tarea* tab, for the PRs the task opened; *Ver en detalles* in the task's "Ha creado N PR" box goes there): one
component, `GithubPr` (`panel/web/js/gh-pr.js`). Each card has:

- **Where it is**, as one coloured word: *Mergeado*, *Borrador*, *Piden cambios*, *Con conflictos*, *Checks en rojo*,
  *Aprobada*, *Lista para merge* (no review required and GitHub would merge it), *Esperando revisión*.
- **A quiet line**: author, branch → base, size (`+/-`, files), last update and, in this tab, the Jira key (links to the
  issue) and *this task*.
- **Tiles with icons**: approvals (and who), changes requested (and who), comments (click: its conversation), open review
  threads, checks (passed/total with a green/red/amber bar, the failing ones named), conflicts, *behind the base branch*
  and *auto-merge on*.
- Under a Jira ticket, each PR is one line that unfolds, and its buttons are in **Acciones** (Ctrl+K / ⌘K) or its `···`.
- **Its buttons in sight** (elsewhere): merge, update branch and update + auto-merge, plus the one that moves it on (fix, answer
  comments, ready for review); the rest in `···`.

The PR is linked to the panel task that works on its branch.

Your own PRs with comments you haven't read yet (conversation, reviews or review threads) carry a small red badge and go first in the list; click the badge to read them, answer in the conversation or in a thread, and resolve threads, without leaving the panel (see [Panel reference](panel.md)).

**Per PR**

| Action | What it does |
| --- | --- |
| Show changes | Description, files changed, every check with its link, latest reviews, number of commits. |
| Merge | With the methods the repo allows (squash, merge commit, rebase); optional branch delete. Only offered when GitHub says it can be merged; with red non-required checks it asks you to confirm. **If the PR names a Jira issue, the issue moves to Done.** |
| Ready for review | Takes it out of draft. |
| Update branch | Brings the base branch into the PR branch, like GitHub's button. Shown whenever the PR is behind its base and you can push to it: instead of Merge when the repo requires up-to-date branches, next to it otherwise (also on drafts and blocked PRs). |
| Close | Closes it without merging, with an optional comment (asks first). |
| Create PR | From a task whose branch has no PR yet: asks the agent to commit, push and `gh pr create`, with the Jira key in the title. |
| **Let Claude fix it** | New task in a separate copy, on the PR's branch, told exactly why it can't be merged (failing checks, conflicts, behind, changes requested). It fixes and pushes; it doesn't merge. |

### Copilot review of the task's PR

On the PR of the task you are in (the row marked *this task*), the panel can ask GitHub Copilot for a code review and
hand what it says to Claude:

1. **Ask Copilot for a review** runs `gh pr edit <n> --add-reviewer @copilot` (gh 2.80 or newer). The panel then checks
   that GitHub kept the request; if it didn't, or gh refuses, it says Copilot can't review PRs in this repo or with your
   account (it needs Copilot with code review on your account or organization).
2. The row shows where it is: **review requested**, **Copilot is reviewing…** (its *Running Copilot Code Review*
   workflow is going) and, once it is done, **Copilot left N comments** with a link to the review. It checks again
   every 20 seconds while Copilot works. If the branch moved after the review, it says so and offers another review.
3. **Let Claude review it** sends the task a short message: Copilot's comments (file:line and text, from the GitHub
   API, only the latest Copilot review and not the replies), and the ask: fix what is right, say in one line why for
   what it disagrees with, test, commit and push, don't touch the threads on GitHub, don't merge. With more than five
   comments (or long ones) they go to a Markdown file in the panel's data folder (`~/.local/share/claude-panel/uploads`),
   attached to the message, instead of inline.

Where it looks: the PR's reviews and review comments (REST), the pending review requests (GraphQL: REST's
`requested_reviewers` leaves bots like Copilot out) and the Actions runs of the PR's head commit.

**Several PRs at once**: select them (or *Select all*) and choose:

- Direct, run by the panel now: **Merge**, **Update branch**, **Close**.
- With Claude, as a new task: **Review** (reads each diff and leaves a review on GitHub with file:line, never approves
  or merges), **Merge in sequence** (proposes an order and a plan, waits for your OK, then updates, waits for green and
  merges one by one; each merge asks for permission), **Fix** (makes each one mergeable, without merging).

## Actions

The last 12 GitHub Actions runs of the repo: workflow, branch, event, status and how long ago. On a failed run:

- **Re-run failed**: re-runs only the failed jobs.
- **Let Claude look at it**: new task that reads `gh run view --log-failed`, explains the cause and, if it is in the
  code, fixes it on that branch.

## Security

Open Dependabot alerts, most severe first: package, ecosystem, manifest, advisory (GHSA/CVE) and the version that fixes
it (or *no patch yet*).

| Action | What it does |
| --- | --- |
| **Let Claude fix it** | New task that updates the dependency to the fixed version (with an override/resolution if it is transitive), checks that it builds and the tests pass, and opens a PR. |
| **Combine the N Dependabot PRs into one** | When several Dependabot PRs are open: one task merges them into a single branch, regenerates the lockfile instead of editing it by hand, fixes what breaks, opens one PR, waits for CI to be green and comments on each original PR. It doesn't merge. |
| Turn on alerts | Enables Dependabot alerts on the repo (you need to be its admin). |
| Automatic patches | Turns Dependabot security updates on or off, so GitHub opens the fix PRs itself. |
| Dependabot setup | For repos of your own account with a `pnpm-lock.yaml` (at the root, or in a folder up to two levels down, like this repo's `panel/`): applies the setup kept in a templates repo (`templates/dependabot` in `urimarti2610/platform` by default, change it with `CLAUDE_PANEL_DEPENDABOT_TEMPLATES=owner/repo`). Repo settings now, the two files in a PR on `chore/dependabot-platform`, made from a temporary worktree so your folder is not touched. Hidden when the templates repo can't be read. |

**Background check**: every 30 minutes the panel looks at the alerts of every repo in `~/dev` and notifies you when a
new one appears (*shop-api: 2 new vulnerabilities*), even if you are not looking at that project.

### Every project at once

The last row of *Waiting for you*, on the start page, is **Security**: the open alerts of every repo (Dependabot, code scanning and exposed
secrets). When nothing waits for you, its actions are in the *Security* link of the line left there.

| Action | What it does |
| --- | --- |
| **Fix everything** | After a second click, one task per repo with alerts, each in its own copy and with a single PR. Alerts an open task already has are left out. It doesn't merge. |
| Fix (in *By repository*) | The same for one repo. Its name opens its Security tab. |
| **Find problems with Claude** | A security review of the repo you pick, for what the scanners don't see: permissions, injection, secrets, and the risks AI brings (prompt injection, model output used without checks, agents with too many permissions, made-up packages, CI that runs outside text). It fixes what it confirms in one PR and lists the rest. |
| Turn on protections | After a second click, turns on what is off in the repos you are admin of: Dependabot alerts, CodeQL and, in public repos, secret scanning with push protection. |

It is read when you open the start page, at most every 5 minutes. What couldn't be read is said, never counted as fine.

## The loop, end to end

```mermaid
sequenceDiagram
  participant Jira
  participant Panel
  participant Agent
  participant GitHub
  Jira->>Panel: ABC-12 · Give to Claude
  Panel->>Agent: New task on branch ABC-12-fix-login
  Agent->>GitHub: push + PR "ABC-12: Fix login"
  GitHub-->>Panel: PR #42 · checks red
  Panel->>Agent: Let Claude fix it
  Agent->>GitHub: push fix · checks green
  Panel->>GitHub: Merge (your click)
  Panel->>Jira: ABC-12 → Done
```

See [block 3, Jira](jira.md), for where the work comes from.
