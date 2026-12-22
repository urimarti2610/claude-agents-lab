// Deleting a project from Preferences: it says what would be lost, asks again if that changed, and touches nothing else.
import { DEV, HOME } from "../testing/home.mjs";
import { get, git, post, repo } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { createChat } = await import("../new-chat.mjs");
const config = await import("../config.mjs");
const ask = (project) => post("/api/projects/delete", { project });
const del = (project, seen) => post("/api/projects/delete", { project, seen });
const names = async () => (await get("/api/state")).json().projects.map((p) => p.name);
const pushed = (name) => {
  const dir = repo(name), bare = path.join(HOME, name + ".git");
  git(HOME, "init", "-q", "--bare", bare);
  git(dir, "remote", "add", "origin", bare); git(dir, "push", "-q", "origin", "main");
  return dir;
};

test("a new folder shows after refreshing, and a clean pushed one is deleted with its settings", async () => {
  await get("/api/state");
  const dir = pushed("clean");
  assert.equal((await post("/api/projects/refresh")).status, 200);
  assert.ok((await names()).includes("clean"));
  config.saveConfig({ publishLang: { clean: "en", other: "es" } });
  const d = (await ask("clean")).json();
  assert.deepEqual(d.loss, []);
  assert.ok(fs.existsSync(dir)); // asking deletes nothing
  assert.equal((await del("clean", d.seen)).status, 200);
  assert.ok(!fs.existsSync(dir));
  assert.ok(!(await names()).includes("clean"));
  assert.deepEqual(config.panelConfig.publishLang, { other: "es" });
});

test("what is only here is counted, and a change after asking stops it", async () => {
  const dir = pushed("busy");
  fs.writeFileSync(path.join(dir, "a.txt"), "two\n"); git(dir, "stash");
  git(dir, "commit", "-q", "--allow-empty", "-m", "local");
  git(dir, "worktree", "add", "-qb", "in", path.join(dir, ".claude", "worktrees", "in"));
  fs.writeFileSync(path.join(dir, ".claude", "worktrees", "in", "new.txt"), "x");
  fs.appendFileSync(path.join(dir, ".git", "info", "exclude"), ".claude\n.env\n");
  fs.writeFileSync(path.join(dir, ".env"), "KEY=1");
  git(dir, "worktree", "add", "-qb", "out", path.join(HOME, "busy-out"));
  const d = (await ask("busy")).json(), [l] = d.loss;
  assert.deepEqual([l.changes, l.commits, l.stashes, l.noRemote, l.unknown, l.outside, l.env], [1, 1, 1, false, false, ["~/busy-out"], [".env"]]);
  fs.writeFileSync(path.join(dir, "b.txt"), "x");
  assert.equal((await del("busy", d.seen)).status, 409);
  assert.ok(fs.existsSync(dir));
  assert.equal((await del("busy", (await ask("busy")).json().seen)).status, 200);
  assert.ok(!fs.existsSync(dir));
});

test("a worktree next to its repo is listed as a copy; deleting it leaves the repo and the branch", async () => {
  const dir = pushed("main-repo"), wt = path.join(DEV, "copy");
  git(dir, "worktree", "add", "-qb", "feat/x", wt);
  await post("/api/projects/refresh");
  assert.equal((await get("/api/state")).json().projects.find((p) => p.name === "copy").worktreeOf, "main-repo");
  const d = (await ask("copy")).json();
  assert.deepEqual([d.worktreeOf, d.branch, d.loss], ["main-repo", "feat/x", []]);
  assert.equal((await del("copy", d.seen)).status, 200);
  assert.ok(!fs.existsSync(wt) && fs.existsSync(dir));
  assert.ok(!git(dir, "worktree", "list").includes("copy"));
  assert.ok(git(dir, "branch", "--list", "feat/x"));
});

test("links are only unlinked: the project's own and the repos inside a workspace", async () => {
  const real = path.join(HOME, "real");
  fs.renameSync(repo("tmp"), real);
  fs.symlinkSync(real, path.join(DEV, "linked"), "dir");
  fs.mkdirSync(path.join(DEV, "ws")); fs.symlinkSync(real, path.join(DEV, "ws", "real"), "dir");
  for (const name of ["linked", "ws"]) {
    const d = (await ask(name)).json();
    assert.deepEqual([d.link, d.loss], [name === "linked", []]);
    assert.equal((await del(name, d.seen)).status, 200);
    assert.ok(!fs.existsSync(path.join(DEV, name)));
    assert.ok(fs.existsSync(path.join(real, "a.txt")));
  }
});

test("open tasks and names that are not a project are refused", async () => {
  const dir = repo("tasks");
  createChat({ name: "tasks", path: dir }, "T", "default");
  assert.equal((await ask("tasks")).status, 409);
  for (const name of ["", "..", "../dev", "nope", "tasks/.git"]) assert.equal((await del(name, "")).status, 404);
  assert.ok(fs.existsSync(dir));
});

test("merged copies go by themselves, and only those with nothing to lose", async () => {
  const { mergedCopiesSweep } = await import("../project-delete.mjs");
  const dir = pushed("auto"), at = (n) => path.join(DEV, n), old = new Date(Date.now() - 2 * 3600_000).toISOString();
  fs.appendFileSync(path.join(dir, ".git", "info", "exclude"), ".env\n");
  const all = ["merged", "open", "recent", "ahead", "dirty", "env", "locked", "task", "worked"].map((n) => "c-" + n);
  for (const n of all) git(dir, "worktree", "add", "-qb", n, at(n));
  const oid = git(dir, "rev-parse", "HEAD");
  git(at("c-ahead"), "commit", "-q", "--allow-empty", "-m", "after the merge");
  fs.writeFileSync(path.join(at("c-dirty"), "new.txt"), "x");
  fs.writeFileSync(path.join(at("c-env"), ".env"), "KEY=1");
  git(dir, "worktree", "lock", at("c-locked"));
  createChat({ name: "c-task", path: at("c-task") }, "T", "default");
  createChat({ name: "auto", path: dir }, "T", "default").repoWork = { auto: { dir: at("c-worked") } };
  const prs = async (_, branch) => branch === "c-open" ? [] : [{ headRefOid: oid, mergedAt: branch === "c-recent" ? new Date().toISOString() : old }];
  assert.deepEqual(await mergedCopiesSweep(async () => { throw new Error("offline"); }), []);
  assert.deepEqual(await mergedCopiesSweep(prs), ["c-merged"]);
  assert.deepEqual(all.filter((n) => !fs.existsSync(at(n))), ["c-merged"]);
  assert.ok(git(dir, "branch", "--list", "c-merged"));
});
