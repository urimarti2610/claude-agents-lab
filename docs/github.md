# Block 2 · GitHub: pull requests, Actions and security

The **GitHub** tab in the right panel shows the repo of the task (or of the open folder) without leaving the panel:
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

Each open PR shows its title, branch, author, size (`+/-`, files), review decision and a summary of its checks
(passing, failing, running). The Jira key in its title or branch (`ABC-12`) links to the issue, and the PR is linked to
the panel task that works on its branch.

Why a PR can't be merged yet is spelled out: *has conflicts*, *behind the base branch*, *blocked by repo rules*, *a
check is failing*, *draft*.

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
