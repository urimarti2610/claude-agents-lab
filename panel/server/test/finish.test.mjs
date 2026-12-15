// Nothing finishes a task (its PR, its merge, its ticket) while its standards aren't met, unless the person says so.
import "../testing/home.mjs";
import { git, post, repo, until } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { createChat } = await import("../new-chat.mjs");
const { qualityGate } = await import("../quality-gate.mjs");
const { qualityStop } = await import("../quality-stop.mjs");
const { qualityChanged } = await import("../quality-state.mjs");
const { handOver } = await import("../delivery-flow.mjs");
const { lookAtChecks } = await import("../pr-checks.mjs");
const { jiraApi } = await import("../jira-core.mjs");
const { LANGUAGES } = await import("../../i18n/index.mjs");
const quality = await import("../../quality.mjs");
const es = LANGUAGES.es.server, say = (k) => es["quality." + k];

const ok = (id) => ({ id, name: id, kind: "command", run: "true" }), needs = (id, file) => ({ id, name: id, kind: "command", run: `test -f ${file}` });
const qa = { id: "qa", name: "QA", kind: "manual" }, ci = { id: "ci", name: "CI", kind: "checks" };
async function task(name, standards, over = {}) {
  const dir = repo(name);
  fs.mkdirSync(path.join(dir, ".claude")); fs.writeFileSync(path.join(dir, ".git/info/exclude"), ".claude\n");
  const chat = createChat({ name, path: dir }, "T", "default", {});
  Object.assign(chat, over);
  const r = await post(`/api/chats/${chat.id}/quality/save`, { scope: "repo", standards }); // saved by the person: trusted
  assert.equal(r.status, 200, r.text);
  fs.writeFileSync(path.join(dir, "a.txt"), "two\n");
  chat.touched = ["a.txt"]; qualityChanged(chat, "");
  return { chat, dir };
}
const PR = { tool_name: "Bash", tool_input: { command: "git commit -qam x && gh pr create --fill" } };
// answers: what the person picks each time they are asked (the key of an option, or their own words).
function asker(...answers) {
  const asked = [];
  const ask = async ([q]) => {
    asked.push(q); const a = answers.shift(); assert.ok(a, "asked once too often: " + q.question);
    return { behavior: "allow", updatedInput: { answers: { [q.question]: say(a) || a } } };
  };
  return { ask, asked };
}
const denied = (r) => r.hookSpecificOutput?.permissionDecision === "deny" && r.hookSpecificOutput.permissionDecisionReason;

test("all met: the PR opens with no questions, and committing doesn't check it all again", async () => {
  const { chat, dir } = await task("met", [{ ...ok("t"), run: "cp a.txt .claude/ran" }]), { ask, asked } = asker();
  chat.status = "working";
  assert.deepEqual(await qualityGate(chat, PR, ask), {});
  assert.equal(asked.length, 0);
  git(dir, "commit", "-qam", "x");
  fs.rmSync(path.join(dir, ".claude/ran"));
  assert.deepEqual(await qualityStop(chat, {}), {});
  assert.ok(!fs.existsSync(path.join(dir, ".claude/ran")), "same files: the check stands");
  fs.writeFileSync(path.join(dir, "a.txt"), "three\n"); qualityChanged(chat, "");
  await qualityStop(chat, {});
  assert.ok(fs.existsSync(path.join(dir, ".claude/ran")), "other files: checked");
  chat.status = "idle";
});

test("a failure goes back to Claude; if it can't be fixed, the person decides, and only for that work", async () => {
  const { chat, dir } = await task("fails", [needs("build", "built")]), p = asker("gate_no", "leave it for tomorrow", "gate_go", "gate_again");
  chat.status = "working";
  assert.match(denied(await qualityGate(chat, PR, p.ask)), /✗ build/);
  assert.equal(p.asked.length, 0, "Claude tries first");
  assert.ok(denied(await qualityGate(chat, PR, p.ask)).startsWith(say("gate_refused")), "repeated without changes: asked");
  assert.match(p.asked[0].question, /build \(falla\)/);
  assert.match(denied(await qualityGate(chat, PR, p.ask)), /leave it for tomorrow/, "their own words reach Claude");
  assert.deepEqual(await qualityGate(chat, PR, p.ask), {}, "go on anyway");
  assert.deepEqual(await qualityGate(chat, PR, p.ask), {}, "already decided");
  assert.deepEqual(await qualityStop(chat, {}), {}, "nor is Claude sent back for it when the turn ends");
  assert.equal(p.asked.length, 3);

  fs.writeFileSync(path.join(dir, "a.txt"), "other\n"); qualityChanged(chat, ""); chat.quality.attempts = 3;
  const look = qualityGate(chat, PR, async (q) => { fs.writeFileSync(path.join(dir, "built"), ""); return p.ask(q); });
  assert.deepEqual(await look, {}, "checked again, and now it passes");
  assert.equal(p.asked.length, 4, "new work, new decision");
  chat.status = "idle";
});

test("what only a person can confirm is asked; closing the session is a no; reading or an untouched task isn't held", async () => {
  const { chat } = await task("manual", [ok("t"), qa]), p = asker("gate_confirm");
  chat.status = "working";
  assert.ok(denied(await qualityGate(chat, PR, async () => ({ behavior: "deny" }))));
  assert.deepEqual(await qualityGate(chat, PR, p.ask), {});
  assert.equal(chat.quality.items.find((i) => i.kind === "manual").state, "pass");
  assert.deepEqual(await qualityGate(chat, { tool_name: "Bash", tool_input: { command: "gh pr view 1" } }, p.ask), {});
  chat.status = "idle";
  const { chat: calm, dir } = await task("untouched", [qa]);
  git(dir, "checkout", "-q", "a.txt"); Object.assign(calm, { touched: [], qualityDirty: false });
  assert.deepEqual(await qualityGate(calm, PR, p.ask), {});
});

test("the hook is in Claude's session, and its question is the panel's", async () => {
  const { chat } = await task("wired", [qa]);
  await post(`/api/chats/${chat.id}/send`, { text: "run: gh pr create --fill" });
  await until(() => chat.pending);
  assert.equal(chat.pending.kind, "question");
  const q = chat.pending.questions[0];
  await post(`/api/chats/${chat.id}/answer`, { pendingId: chat.pending.id, answers: { [q.question]: say("gate_no") } });
  await until(() => chat.status === "idle");
  assert.match(chat.log.findLast((e) => e.t === "claude").text, /"permissionDecision":"deny"/);
});

test("the ticket waits for the PR's checks: it moves when they pass, or when the person says so", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ displayName: "Ana", accountId: "1" }), { headers: { "content-type": "application/json" } }));
  assert.equal((await post("/api/jira/config", { site: "acme.atlassian.net", email: "ana@acme.com", token: "x" })).status, 200);
  const plan = { to: "Code review", by: "panel", who: "" }, moves = [];
  t.mock.method(jiraApi, "reviewPlan", async () => ({ plan }));
  t.mock.method(jiraApi, "issueStatus", async () => ({ name: "In progress" }));
  t.mock.method(jiraApi, "reviewed", async (_cfg, key) => { moves.push(key); return { from: "In progress", status: plan.to, moved: true, plan, note: "" }; });
  const gh = (...conclusions) => { process.env.FAKE_GH_PR = JSON.stringify({ title: "x", state: "OPEN", headRefName: "other", headRefOid: "abc", statusCheckRollup: conclusions.map((c, i) => ({ name: "job" + i, conclusion: c })) }); };
  t.after(() => { delete process.env.FAKE_GH_PR; });
  const opened = async (n) => {
    const x = await task("ci" + n, [ok("t"), ci], { jiraKey: `AB-${n}`, delivery: { prs: [{ url: `https://github.com/a/b/pull/${n}`, repo: "a/b", number: n, state: "open" }] } });
    x.chat.status = "working";
    assert.deepEqual(await qualityGate(x.chat, PR, asker().ask), {}, "its checks don't stop the PR that runs them");
    assert.match(denied(await qualityGate(x.chat, { tool_name: "mcp__a__transitionJiraIssue", tool_input: {} }, asker().ask)), /panel/, "Claude doesn't move it either");
    x.chat.status = "idle";
    await handOver(x.chat, { move: true });
    assert.deepEqual(x.chat.delivery.ticket.held, [{ name: "CI", state: "waiting" }]);
    return x.chat;
  };
  const item = (c) => c.quality.items.find((i) => i.kind === "checks");

  gh("SUCCESS", "");
  const a = await opened(1);
  for (const c of [["SUCCESS", ""], []]) { gh(...c); await lookAtChecks(a, { settle: 0 }); assert.equal(item(a).state, "waiting", "running, or none yet"); }
  gh("SUCCESS"); await lookAtChecks(a); assert.equal(item(a).state, "waiting", "green, but more may come");
  assert.deepEqual(moves, []);
  gh("SUCCESS", "SKIPPED"); await lookAtChecks(a, { settle: 0 });
  assert.equal(item(a).state, "pass");
  assert.deepEqual(moves, ["AB-1"]);
  assert.equal(a.delivery.ticket.held, undefined);

  gh("SUCCESS", "");
  const b = await opened(2);
  gh("SUCCESS", "FAILURE"); await lookAtChecks(b, { settle: 0 });
  assert.equal(item(b).state, "fail"); assert.match(item(b).out, /job1/);
  assert.deepEqual(b.delivery.ticket.held, [{ name: "CI", state: "fail" }]);
  assert.deepEqual(moves, ["AB-1"], "failing: it stays");
  assert.equal((await post(`/api/chats/${b.id}/quality/accept`)).status, 200);
  assert.deepEqual(moves, ["AB-1", "AB-2"], "the person decided");
});
