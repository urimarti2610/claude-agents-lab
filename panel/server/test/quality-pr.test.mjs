// Checking once what hasn't changed, and the report that goes to the PR on its own (or not).
import "../testing/home.mjs";
import { get, ghCalls, git, post, repo, until } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { createChat } = await import("../new-chat.mjs");
const { qualityPrefs } = await import("../quality-state.mjs");
const { runQuality } = await import("../quality-run.mjs");
const { qualityStop } = await import("../quality-stop.mjs");
const { autoQualityToPr } = await import("../quality-pr.mjs");
const { refreshProjects } = await import("../projects.mjs");
const quality = await import("../../quality.mjs");
const { LANGUAGES } = await import("../../i18n/index.mjs");
const es = LANGUAGES.es.server;

const comments = () => ghCalls().filter((a) => a.some((x) => /\/comments(\/\d+)?$/.test(x)) && a.includes("--input")).length;
const settle = () => new Promise((r) => setTimeout(r, 600));
// A repo whose only standard counts its runs outside the repo.
function task(name) {
  const dir = repo(name), runs = path.join(dir, "..", "..", name + "-runs");
  fs.writeFileSync(runs, "");
  qualityPrefs.trusted.push(quality.writeRepo(dir, [{ id: "t", name: "T", kind: "command", run: `node -e "require('fs').appendFileSync('${runs}','x')"` }]));
  git(dir, "add", "."); git(dir, "commit", "-qm", "standards");
  const chat = createChat({ name, path: dir }, "T", "default");
  chat.qualityPrOff = [""]; // its report stays out of the PR the last test opens, which sets this back
  const edit = (text) => { fs.writeFileSync(path.join(dir, "a.txt"), text); changed(); };
  const changed = () => { chat.qualityDirty = true; chat.dirtyRepos = [""]; chat.touched = ["a.txt"]; };
  return { dir, chat, edit, changed, runs: () => fs.readFileSync(runs, "utf8").length };
}

test("the same code is checked once: a commit repeats nothing, a change or 'check now' does", async () => {
  const { dir, chat, edit, changed, runs } = task("once");
  edit("two\n");
  await qualityStop(chat, {});
  assert.deepEqual([runs(), chat.quality.items[0].state], [1, "pass"]);

  git(dir, "commit", "-qam", "work"); changed(); // what the end of that turn sees: the files of the commit
  await qualityStop(chat, {});
  assert.deepEqual([runs(), chat.quality.items[0].state, chat.qualityDirty], [1, "pass", false]);
  assert.equal(chat.log.at(-1).text, es["quality.quality_same_code_not_repeated"].replace("{p}", 1).replace("{n}", 1));

  edit("three\n");
  await qualityStop(chat, {});
  assert.equal(runs(), 2);
  await runQuality(chat, { force: true });
  assert.equal(runs(), 3);
});

test("a standard that failed, or whose command changed, is checked again on the same code", async () => {
  const { dir, chat, edit, changed, runs } = task("again");
  edit("two\n");
  await runQuality(chat);
  chat.quality.items[0].state = "fail"; changed();
  await runQuality(chat);
  assert.equal(runs(), 2);
  chat.quality.items[0].sig = "another definition"; changed();
  await runQuality(chat);
  assert.equal(runs(), 3);
  assert.ok(fs.existsSync(dir));
});

test("the report goes to the PR on its own, unless the task or the project says no", async (t) => {
  process.env.FAKE_GH_PR = JSON.stringify({ number: 7, url: "https://github.com/acme/web/pull/7", state: "OPEN", headRefOid: "abc" });
  t.after(() => delete process.env.FAKE_GH_PR);
  const { dir, chat, edit, changed } = task("report"), pr = (action) => post(`/api/chats/${chat.id}/quality/pr`, { action });
  delete chat.qualityPrOff;
  edit("two\n");
  await runQuality(chat);
  await until(() => chat.quality.pr);
  assert.equal(comments(), 1);

  // Same code: the comment only changes when the commit it speaks of does.
  changed(); await runQuality(chat); await settle();
  assert.equal(comments(), 1);
  git(dir, "commit", "-qam", "work"); changed(); await runQuality(chat);
  await until(() => comments() === 2);
  await until(() => !chat.quality.pr.dirty);

  // "Dejar de actualizarlo" lasts.
  assert.equal((await pr("forget")).status, 200);
  edit("three\n"); await runQuality(chat); await settle();
  assert.deepEqual([comments(), chat.quality.pr], [2, undefined]);
  assert.equal((await pr("auto")).status, 200);
  await until(() => chat.quality.pr);
  assert.equal(chat.qualityPrOff, undefined);

  // The project says no; by hand it still goes.
  await refreshProjects();
  assert.equal((await post("/api/projects/quality-pr", { project: "report" })).status, 400);
  assert.equal((await post("/api/projects/quality-pr", { project: "nope", auto: false })).status, 404);
  assert.equal((await post("/api/projects/quality-pr", { project: "report", auto: false })).status, 200);
  assert.deepEqual((await get("/api/state")).json().qualityAutoPr, { report: false });
  await pr("forget"); delete chat.qualityPrOff;
  const n = comments();
  autoQualityToPr(chat); await settle();
  assert.equal(comments(), n);
  assert.equal((await pr()).status, 200);
  assert.equal(comments(), n + 1);
  assert.equal((await post("/api/projects/quality-pr", { project: "report", auto: true })).status, 200);
  assert.deepEqual((await get("/api/state")).json().qualityAutoPr, {});
});
