import { test } from "node:test";
import assert from "node:assert/strict";
import { addPrs, createsPr, deliveryBriefing, finishes, pendingPrs, prsIn, prState } from "./delivery.mjs";

const bash = (command) => createsPr("Bash", { command });
test("createsPr: only when gh pr create is run", () => {
  assert.equal(bash("gh pr create --title x"), 1);
  assert.equal(bash("cd repo && git push && GH_TOKEN=a gh pr create --fill"), 1);
  assert.equal(bash("url=$(gh pr create --fill); gh pr create -R a/b"), 2);
  assert.equal(bash("grep -rn 'gh pr create' docs"), 0);
  assert.equal(bash("gh pr view 3"), 0);
  assert.equal(createsPr("mcp__github__create_pull_request", {}), 1);
  assert.equal(createsPr("Read", { command: "gh pr create" }), 0);
});
test("finishes: opening or merging a PR and moving a ticket, not reading them", () => {
  const of = (command) => finishes("Bash", { command });
  assert.deepEqual(["gh pr create --fill", "git push && gh pr ready 3", "gh pr merge 3 --squash", "acli jira workitem transition --key A-1"].map(of), ["pr", "pr", "merge", "jira"]);
  assert.deepEqual(["gh pr view 3", "gh pr ready 3 --undo", "grep -rn 'gh pr merge' docs", "gh pr checks 3", "git push"].map(of), ["", "", "", "", ""]);
  assert.equal(finishes("mcp__github__create_pull_request", {}), "pr");
  assert.equal(finishes("mcp__github__merge_pull_request", {}), "merge");
  assert.equal(finishes("mcp__claude_ai_Atlassian_MCP__transitionJiraIssue", {}), "jira");
  assert.equal(finishes("mcp__claude_ai_Atlassian_MCP__executeWrite", { name: "transitionJiraIssue" }), "jira");
  assert.equal(finishes("mcp__x__MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: "GITHUB_CREATE_A_PULL_REQUEST" }] }), "pr");
  assert.equal(finishes("mcp__claude_ai_Atlassian_MCP__getJiraIssue", {}), "");
  assert.equal(finishes("Read", { command: "gh pr create" }), "");
});
test("prsIn: the link gh prints, not the push hint or other links", () => {
  const out = "remote: https://github.com/a/b/pull/new/x\nSee https://github.com/a/b/pull/1 too\nhttps://github.com/a/b/pull/12\n";
  assert.deepEqual(prsIn(out), [{ url: "https://github.com/a/b/pull/12", repo: "a/b", number: 12 }]);
  assert.equal(prsIn("https://github.com/a/b/pull/1\nhttps://github.com/a/c/pull/2", 2).length, 2);
  assert.equal(prsIn('{"html_url":"https://github.com/a/b/pull/7"}')[0].number, 7);
  assert.deepEqual(prsIn("error: no commits"), []);
  assert.deepEqual(prsIn("https://evil.com/a/b/pull/7"), []);
});
test("addPrs and pendingPrs: once per PR, drafts and moved ones wait", () => {
  const d = { ticket: { key: "AB-1" } }, pr = prsIn("https://github.com/a/b/pull/7");
  assert.equal(addPrs(d, pr), true);
  assert.equal(addPrs(d, pr), false);
  assert.equal(pendingPrs(d).length, 1);
  d.prs[0].state = "draft"; assert.equal(pendingPrs(d).length, 0);
  d.prs[0].state = "open"; d.ticket.acted = [d.prs[0].url]; assert.equal(pendingPrs(d).length, 0);
});
test("prState and the briefing of a reopened task", () => {
  assert.deepEqual([{ state: "MERGED" }, { state: "CLOSED" }, { state: "OPEN", isDraft: true }, { state: "OPEN" }].map(prState), ["merged", "closed", "draft", "open"]);
  assert.equal(deliveryBriefing(undefined), "");
  assert.equal(deliveryBriefing({ prs: [{ url: "u", state: "open" }] }), "");
  assert.match(deliveryBriefing({ prs: [{ url: "https://github.com/a/b/pull/7", state: "merged" }] }), /pull\/7/);
});
