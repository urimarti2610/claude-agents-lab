// Nothing you could do from the page gets lost while it is redesigned: these are the server routes it called before the new
// pages, and something in web/js has to keep calling each one. Taking one out of the list is a decision, not a clean-up.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "web/js");
// "/api/chats/${current.id}/mode?x=1" -> "/api/chats/*/mode"
const called = (src) => [...src.matchAll(/["'`](\/api\/(?:\$\{[^}]*\}?|[^"'`?${])*)/g)].map((m) => m[1].replace(/\$\{[^}]*\}?/g, "*"));

const BEFORE = `
/api/archive-days
/api/archived
/api/chats
/api/chats/*
/api/chats/*/agent-stop
/api/chats/*/answer
/api/chats/*/archive
/api/chats/*/chrome
/api/chats/*/delete
/api/chats/*/effort
/api/chats/*/evidence/*/*
/api/chats/*/fork
/api/chats/*/git
/api/chats/*/git-init
/api/chats/*/mode
/api/chats/*/model
/api/chats/*/model-offer
/api/chats/*/open-file
/api/chats/*/qa-result
/api/chats/*/quality
/api/chats/*/quality*
/api/chats/*/quality/*
/api/chats/*/quality/trust
/api/chats/*/rename
/api/chats/*/repo
/api/chats/*/rewind
/api/chats/*/send
/api/chats/*/sendnow
/api/chats/*/settings
/api/chats/*/stop
/api/chats/*/styles
/api/chats/*/term
/api/chats/*/term/close
/api/chats/*/term/input
/api/chats/*/term/resize
/api/chats/*/terminal
/api/chats/*/unarchive
/api/chats/*/unsend
/api/commands
/api/context
/api/context/file
/api/context/files
/api/context/missing
/api/context/plan
/api/context/repo
/api/context/setup
/api/delete-archived
/api/dirs
/api/draft/create
/api/draft/epics
/api/draft/link
/api/draft/options
/api/draft/preview
/api/estado
/api/estado/prepare
/api/events
/api/figma/config
/api/figma/disconnect
/api/file
/api/gh
/api/gh/*
/api/gh/alerts
/api/gh/autofix
/api/gh/branch-delete
/api/gh/codeql
/api/gh/copilot
/api/gh/copilot-claude
/api/gh/copilot-review
/api/gh/dependabot
/api/gh/issue-assign
/api/gh/issue-close
/api/gh/issue-create
/api/gh/merge
/api/gh/pr
/api/gh/ready
/api/gh/rerun
/api/gh/secret-scanning
/api/gh/update-branch
/api/import
/api/jira
/api/jira/config
/api/jira/create
/api/jira/disconnect
/api/jira/flow
/api/jira/link
/api/jira/overview
/api/jira/qa
/api/jira/start
/api/jira/status
/api/jira/ticket
/api/jira/transition
/api/jira/transitions
/api/mcp/global
/api/mcp/use
/api/models
/api/open
/api/ports
/api/ports/close
/api/projects/delete
/api/projects/git
/api/projects/lang
/api/projects/quality
/api/projects/quality-pr
/api/projects/quality/*
/api/projects/quality/trust
/api/projects/refresh
/api/purge-worktrees
/api/repos
/api/restart
/api/reviews
/api/reviews/hide
/api/role
/api/sessions
/api/setup
/api/setup/done
/api/setup/root
/api/spend
/api/state
/api/suggestions
/api/team
/api/tools
/api/triage
/api/triage/act
/api/triage/board
/api/triage/boards
/api/triage/claude
/api/update
/api/upload
/api/usage
`.trim().split("\n");

// Gone on purpose with the Jira tab inside a task (feat/unify-views): the QA list's "ready to test" lights (/api/jira/ready)
// and its Playwright buttons (/api/qa/setup). A ticket in the path still reads /api/jira/ticket, and "Probar con Claude" /api/jira/qa.
test("the page still calls every route it called before the redesign", () => {
  const now = new Set(fs.readdirSync(DIR).flatMap((f) => called(fs.readFileSync(path.join(DIR, f), "utf8"))));
  assert.deepEqual(BEFORE.filter((r) => !now.has(r)), []);
});

// These share one address, /api/gh/<action>: what the bulk bar does with the PRs you picked.
test("the PRs picked together can still be merged, updated, closed and given to Claude", () => {
  const src = fs.readdirSync(DIR).map((f) => fs.readFileSync(path.join(DIR, f), "utf8")).join("\n");
  for (const call of ['bulkDirect("merge"', 'bulkDirect("update-branch"', 'bulkDirect("close"', 'bulkClaude("review"', 'bulkClaude("merge"', 'bulkClaude("fix"']) assert.ok(src.includes(call), call);
});
