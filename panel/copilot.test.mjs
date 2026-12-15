// node --test: Copilot review state and the message handed to Claude, from REST answers shaped like GitHub's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isCopilot, copilotState, copilotPrompt, requestError, INLINE_MAX } from "./copilot.mjs";
import { translate } from "./i18n/index.mjs";

const SHA = "a".repeat(40), OLD = "b".repeat(40);
const pr = (sha = SHA) => ({ head: { sha, ref: "agent/x" }, state: "open", requested_reviewers: [] });
const review = (id, at, commit = SHA, login = "copilot-pull-request-reviewer[bot]") =>
  ({ id, user: { login }, state: "COMMENTED", submitted_at: at, commit_id: commit, html_url: `https://github.com/o/r/pull/7#pullrequestreview-${id}` });
const comment = (id, review, path, line, body, extra = {}) =>
  ({ id, pull_request_review_id: review, path, line, original_line: line, body, user: { login: "Copilot" }, html_url: `https://github.com/o/r/pull/7#discussion_r${id}`, ...extra });
const run = (status, created = "2026-12-14T10:00:00Z") =>
  ({ name: "Running Copilot Code Review", path: "dynamic/agents/copilot-pull-request-reviewer", status, created_at: created });

test("Copilot logins", () => {
  for (const l of ["Copilot", "copilot-pull-request-reviewer", "copilot-pull-request-reviewer[bot]"]) assert.ok(isCopilot(l), l);
  for (const l of ["", "octocat", "copilot-swe-agent", "github-actions[bot]", "notcopilot"]) assert.ok(!isCopilot(l), l);
});

test("never asked", () => {
  const s = copilotState({ pr: pr(), reviews: [review(1, "2026-12-14T09:00:00Z", SHA, "octocat")] });
  assert.equal(s.state, "none");
  assert.equal(s.reviewed, false);
});

test("asked: GraphQL lists it (REST's requested_reviewers doesn't)", () => {
  assert.equal(copilotState({ pr: pr(), requested: ["copilot-pull-request-reviewer"] }).state, "requested");
});

test("reviewing while its workflow runs; other runs don't count", () => {
  const requested = ["copilot-pull-request-reviewer"];
  assert.equal(copilotState({ pr: pr(), requested, runs: [run("in_progress")] }).state, "reviewing");
  assert.equal(copilotState({ pr: pr(), requested, runs: [run("queued")] }).state, "reviewing");
  assert.equal(copilotState({ pr: pr(), requested, runs: [{ name: "CI", path: ".github/workflows/ci.yml", status: "in_progress" }] }).state, "requested");
  assert.equal(copilotState({ pr: pr(), requested, runs: [{ name: "Copilot", path: "dynamic/copilot-swe-agent/copilot", status: "in_progress" }] }).state, "requested");
});

test("done: counts only the latest Copilot review's top-level comments, in file order", () => {
  const s = copilotState({
    pr: pr(),
    reviews: [review(1, "2026-12-14T09:00:00Z", OLD), review(2, "2026-12-14T11:00:00Z"), review(3, "2026-12-14T12:00:00Z", SHA, "octocat")],
    comments: [
      comment(10, 1, "old.js", 1, "from the first review"),
      comment(20, 2, "panel/b.mjs", 30, "second"),
      comment(21, 2, "panel/a.mjs", 5, "first"),
      comment(22, 2, "panel/a.mjs", 5, "a reply", { in_reply_to_id: 21 }),
      comment(23, 2, "panel/c.mjs", null, "outdated", { original_line: 9 }),
      comment(30, 3, "panel/a.mjs", 1, "a person's"),
    ],
    runs: [run("completed")],
  });
  assert.equal(s.state, "done");
  assert.equal(s.count, 3);
  assert.deepEqual(s.comments.map((c) => `${c.path}:${c.line}`), ["panel/a.mjs:5", "panel/b.mjs:30", "panel/c.mjs:9"]);
  assert.equal(s.comments[2].outdated, true);
  assert.equal(s.stale, false);
  assert.match(s.url, /pullrequestreview-2$/);
});

test("stale when the branch moved; a new request keeps the old review usable", () => {
  const reviews = [review(1, "2026-12-14T09:00:00Z", OLD)];
  assert.equal(copilotState({ pr: pr(), reviews }).stale, true);
  const again = copilotState({ pr: pr(), reviews, requested: ["Copilot"], runs: [run("completed", "2026-12-14T08:00:00Z")] });
  assert.equal(again.state, "requested");
  assert.equal(again.reviewed, true);
  // A run still marked in progress from before the last review doesn't mean it's reviewing now.
  assert.equal(copilotState({ pr: pr(), reviews, runs: [run("in_progress", "2026-12-14T08:00:00Z")] }).state, "done");
});

test("few comments go inline, with file:line and the ask", () => {
  const comments = [{ path: "panel/a.mjs", line: 5, body: "Possible null.\nCheck it.", url: "u" }, { path: "README.md", line: null, body: "Typo", url: "u" }];
  const { text, file } = copilotPrompt({ repo: "o/r", number: 7, branch: "agent/x", comments });
  assert.equal(file, null);
  assert.match(text, /^Copilot ha revisado el PR #7 \(agent\/x\) de o\/r y ha dejado 2 comentario\(s\):/);
  assert.match(text, /1\. panel\/a\.mjs:5\n   Possible null\.\n   Check it\./);
  assert.match(text, /2\. README\.md\n   Typo/);
  assert.match(text, /Arregla lo que tenga razón/);
  assert.match(text, /dime en una línea por qué/);
  assert.match(text, /push a agent\/x/);
  assert.match(text, /No hagas merge/);
});

test("many comments go to a file; the message only points to it", () => {
  const comments = Array.from({ length: INLINE_MAX + 1 }, (_, i) => ({ path: `f${i}.js`, line: i + 1, body: `Comment ${i}`, url: `https://x/${i}` }));
  const { text, file } = copilotPrompt({ repo: "o/r", number: 7, branch: "agent/x", comments });
  assert.ok(file);
  assert.doesNotMatch(text, /Comment 0/);
  assert.match(text, /ha dejado 6 comentarios\. Están en el archivo adjunto/);
  assert.match(file, /^# Copilot review: o\/r#7 \(agent\/x\)/);
  for (let i = 0; i <= INLINE_MAX; i++) assert.match(file, new RegExp(`## ${i + 1}\\. f${i}\\.js:${i + 1}\\n\\nComment ${i}\\n\\nhttps://x/${i}`));
});

test("a few long comments also go to a file", () => {
  const comments = [{ path: "a.js", line: 1, body: "x".repeat(2000) }, { path: "b.js", line: 2, body: "y".repeat(2000) }];
  assert.ok(copilotPrompt({ repo: "o/r", number: 7, branch: "b", comments }).file);
});

test("no comments", () => {
  const { text, file } = copilotPrompt({ repo: "o/r", number: 7, branch: "b", comments: [] });
  assert.equal(file, null);
  assert.match(text, /no ha dejado comentarios/);
});

test("translated through L", () => {
  const L = (key, vars) => translate("en", key, vars);
  assert.match(copilotPrompt({ repo: "o/r", number: 7, branch: "b", comments: [{ path: "a", line: 1, body: "x" }] }, L).text, /^Copilot reviewed PR #7/);
});

test("errors that mean Copilot can't review here get a clear message", () => {
  assert.match(requestError("GraphQL: Copilot is not available for this repository (requestReviews)"), /Copilot no puede revisar PR en este repo/);
  assert.match(requestError("could not resolve reviewer: copilot"), /Copilot no puede revisar/);
  assert.match(requestError("unknown flag: --add-reviewer"), /actualiza gh/);
  assert.equal(requestError("HTTP 502: Bad gateway"), null);
});

test("comment bodies are never cut, inline or in the file", () => {
  const long = "z".repeat(900) + " END";
  assert.match(copilotPrompt({ repo: "o/r", number: 7, branch: "b", comments: [{ path: "a", line: 1, body: long }] }).text, / END/);
  const many = Array.from({ length: 7 }, (_, i) => ({ path: `f${i}`, line: 1, body: "q".repeat(7000) + ` END${i}` }));
  assert.match(copilotPrompt({ repo: "o/r", number: 7, branch: "b", comments: many }).file, / END6/);
});
