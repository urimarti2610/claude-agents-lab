// The small server modules, one by one.
import { DEV, HOME } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const { clip, readJSON, short, writeJSON } = await import("../util.mjs");
const { describeTool, noteExt, permissionDetail, resultText, toolDetail } = await import("../tool-text.mjs");
const { tr } = await import("../i18n.mjs");
const { jiraFilters } = await import("../jira-panel.mjs");
const { checkSummary } = await import("../gh.mjs");
const { BRANCH_RE, REMOTE_BRANCH_RE, git } = await import("../git.mjs");
const { attachmentsOf, uploadPath } = await import("../files.mjs");
const { UPLOADS } = await import("../config.mjs");
const { agentEnd, agentOf, agentStep } = await import("../agents.mjs");
const { createChat } = await import("../new-chat.mjs");
const { chats, flushSaves, summary, touch } = await import("../chats.mjs");
const { projectTarget, projects, refreshProjects } = await import("../projects.mjs");

test("util: cutting text and JSON files", () => {
  assert.equal(clip("  abcdef ", 4), "abc…");
  assert.equal(short("a\n  b", 10), "a b");
  const f = path.join(HOME, "x/y.json");
  fs.mkdirSync(path.dirname(f));
  writeJSON(f, { a: 1 });
  assert.deepEqual(readJSON(f, null), { a: 1 });
  fs.writeFileSync(f, "{broken");
  assert.equal(readJSON(f, "fallback"), "fallback");
});

test("i18n: Spanish, English, and a language that doesn't exist", () => {
  assert.equal(tr("es", "common.task_not_found"), "Tarea no encontrada");
  assert.equal(tr("en", "common.task_not_found"), "Task not found");
  assert.equal(tr("xx", "common.task_not_found"), "Task not found");
  assert.equal(tr("es", "a name"), "a name", "what isn't a key stays");
});

test("tool-text: what a tool call shows", () => {
  assert.equal(describeTool("mcp__crm__list_flows").text, "crm · list flows");
  assert.deepEqual(toolDetail("Edit", { file_path: "a", old_string: "x", new_string: "y" }), { arg: "a", diff: { old: "x", new: "y" } });
  assert.equal(permissionDetail("Bash", { command: "ls" }), "ls");
  assert.equal(resultText([{ type: "text", text: "a" }, { type: "image" }]), "a\n[image]");
  const chat = {};
  for (let i = 0; i < 25; i++) noteExt(chat, "mcp__crm__find", { q: i }, "id" + i);
  assert.equal(chat.ext["mcp:crm"].calls, 25);
  assert.equal(chat.ext["mcp:crm"].recent.length, 20);
});

test("jira filters can't break out of the query", () => {
  assert.deepEqual(jiraFilters({ q: 'a" OR 1=1 (x)' }), ['text ~ "a OR 1=1 x"']);
  assert.deepEqual(jiraFilters({ epic: 'UM-1" OR', cat: "nope" }), []);
  assert.deepEqual(jiraFilters({ q: "um-12", epic: "UM-3", cat: "done" }), ['(key = "UM-12" OR text ~ "um 12")', 'parent = "UM-3"', "statusCategory = 3"]);
});

test("branch names that could be options or paths are refused", () => {
  for (const b of ["-f", "a..b", "a b", "$(x)", ""]) { assert.ok(!BRANCH_RE.test(b), b); assert.ok(!REMOTE_BRANCH_RE.test(b), b); }
  assert.ok(BRANCH_RE.test("feat/UM-1.2"));
});

test("checkSummary of a PR without checks", () => assert.doesNotThrow(() => checkSummary([])));

test("files: only what the panel saved", () => {
  fs.mkdirSync(path.join(UPLOADS, "d"), { recursive: true });
  fs.writeFileSync(path.join(UPLOADS, "d/a.png"), "x");
  assert.equal(uploadPath("d/a.png"), path.join(UPLOADS, "d/a.png"));
  for (const p of ["../chats", "/etc/passwd", "d", "", null]) assert.equal(uploadPath(p), null, String(p));
  assert.deepEqual(attachmentsOf(["d/a.png", "/etc/passwd"]).map((f) => [f.name, f.image]), [["a.png", true]]);
  assert.deepEqual(attachmentsOf("no"), []);
});

test("agents: steps and the oldest ones go", () => {
  const chat = { id: "c" };
  for (let i = 0; i < 20; i++) agentOf(chat, "a" + i);
  assert.equal(Object.keys(chat.agents).length, 15);
  const a = agentOf(chat, "a19");
  for (let i = 0; i < 90; i++) agentStep(chat, a, { i });
  assert.equal(a.steps.length, 80);
  agentEnd(a, "done"); agentEnd(a, "stopped");
  assert.equal(a.status, "done", "the first end counts");
});

test("chats: saved to disk; the list goes without the conversation", () => {
  const chat = createChat({ name: "p", path: DEV }, "", "bypassPermissions");
  assert.equal(chat.mode, "default", "a mode the panel doesn't offer is ignored");
  touch(chat, { t: "user", text: "hola" });
  flushSaves();
  assert.equal(readJSON(path.join(HOME, ".local/share/claude-panel/chats", chat.id + ".json")).log[0].text, "hola");
  assert.equal(summary(chat).log, undefined);
  chats.delete(chat.id);
});

test("projects: a repo, a workspace with its repos, and unknown names", async () => {
  for (const d of ["solo", "ws/one", "ws/two"]) {
    const dir = path.join(DEV, d);
    fs.mkdirSync(dir, { recursive: true });
    execFileSync("git", ["init", "-qb", "main"], { cwd: dir });
    execFileSync("git", ["commit", "-qm", "a", "--allow-empty"], { cwd: dir });
  }
  await refreshProjects();
  const ws = projects().find((p) => p.name === "ws");
  assert.deepEqual(ws.repos.map((r) => r.name).sort(), ["one", "two"]);
  assert.equal(projectTarget("ws", "one").target.path, path.join(DEV, "ws/one"));
  assert.throws(() => projectTarget("../etc", ""));
  const r = await git(path.join(DEV, "solo"), "rev-parse", "--abbrev-ref", "HEAD");
  assert.deepEqual([r.ok, r.out], [true, "main"]);
});
