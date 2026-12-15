import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { changedSince, contentId, copiesOf, findFile, names, workSince } from "./changes.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const g = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always", ...a], { encoding: "utf8", stdio: "pipe" });
function repo(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "panel-changes-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = path.join(dir, "app");
  fs.mkdirSync(r); g(r, "init", "-q", "-b", "main");
  for (const f of ["a.txt", "b.txt", "old.txt"]) fs.writeFileSync(path.join(r, f), f);
  g(r, "add", "."); g(r, "commit", "-qm", "init");
  return { dir, r };
}
// The reflog counts in seconds: start on the next one, so what came before stays out.
const nextSecond = async () => { await wait(1010 - (Date.now() % 1000)); return Date.now(); };

test("files written from a terminal count, committed or not; what was already changed does not", async (t) => {
  const { r } = repo(t);
  fs.writeFileSync(path.join(r, "b.txt"), "changed before");
  const since = await nextSecond();
  assert.deepEqual((await changedSince(r, since)).files, []);
  execFileSync("sh", ["-c", "echo x > a.txt && mkdir 'új dir' && echo y > 'új dir/n w.txt' && rm old.txt"], { cwd: r });
  assert.deepEqual((await changedSince(r, since)).files.sort(), ["a.txt", "old.txt", "új dir/n w.txt"].sort());
  g(r, "add", "a.txt"); g(r, "commit", "-qm", "work"); // clean again, but changed in this turn
  assert.ok((await changedSince(r, since)).files.includes("a.txt"));
});

test("a pull brings other people's changes: they are not the task's", async (t) => {
  const { dir, r } = repo(t), other = path.join(dir, "other");
  g(dir, "clone", "-q", r, other);
  fs.writeFileSync(path.join(r, "theirs.txt"), "x"); g(r, "add", "."); g(r, "commit", "-qm", "theirs");
  const since = await nextSecond();
  g(other, "pull", "-q", "--ff-only");
  assert.ok(fs.existsSync(path.join(other, "theirs.txt")));
  assert.deepEqual((await changedSince(other, since)).files, []);
});

test("a copy counts when the task names it, not when someone else works there", async (t) => {
  const { dir, r } = repo(t), copy = path.join(dir, "my-copy"), foreign = path.join(dir, "foreign");
  const since = await nextSecond();
  g(r, "worktree", "add", "-q", "-b", "x", copy); g(r, "worktree", "add", "-q", "-b", "y", foreign);
  assert.deepEqual((await copiesOf(r)).sort(), [r, copy, foreign].sort());
  fs.writeFileSync(path.join(copy, "a.txt"), "1"); fs.writeFileSync(path.join(foreign, "a.txt"), "2");
  const q = { repos: [r], since };
  let w = await workSince({ ...q, text: "cd $W/my-copy && sed -i s/a/b/ a.txt" });
  assert.deepEqual(w.map((x) => [x.root, x.home, x.files, x.shared]), [[copy, false, ["a.txt"], false]]);
  assert.deepEqual(await workSince({ ...q, text: "ls" }), []);
  assert.equal((await workSince({ ...q, text: "ls", known: [copy] })).length, 1); // named in an earlier turn
  await wait(20);
  fs.writeFileSync(path.join(r, "b.txt"), "3");
  w = await workSince({ ...q, text: "my-copy", busy: [r] });
  assert.deepEqual(w.map((x) => [x.root, x.shared]), [[r, true], [copy, false]]); // the latest first
  // From inside a copy, its path does not name the main folder it hangs from.
  const inner = path.join(r, ".claude", "worktrees", "inner");
  g(r, "worktree", "add", "-q", "-b", "z", inner); fs.writeFileSync(path.join(inner, "a.txt"), "4");
  assert.deepEqual((await workSince({ repos: [inner], since, text: `cd ${inner} && ls ~/dev/app/.claude/worktrees/inner/a.txt` })).map((x) => [x.root, x.home]), [[inner, true]]);
  g(r, "worktree", "remove", "--force", inner);
  g(r, "worktree", "remove", "--force", copy);
  assert.deepEqual((await workSince({ ...q, text: "my-copy" })).map((x) => x.root), [r]);
});

test("outside git there is nothing to ask; a copy's name is a whole word", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "panel-nogit-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(await workSince({ repos: [dir], since: 0, text: "" }), []);
  assert.ok(names("cd /w/fix-a && ls", "/w/fix-a") && names("x=fix-a; y", "/w/fix-a"));
  assert.ok(!names("cd /w/fix-a-2", "/w/fix-a") && !names("/w/prefix-a", "/w/fix-a"));
});

test("a file named by the end of its path, or that is only in another copy", async (t) => {
  const { dir, r } = repo(t), copy = path.join(dir, "my-copy"), put = (d, f) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), f); };
  put(r, "panel/server.mjs"); put(r, ".gitignore"); fs.writeFileSync(path.join(r, ".gitignore"), "node_modules\n"); put(r, "node_modules/x/server.mjs");
  put(r, "web/index.html"); put(r, "docs/index.html");
  g(r, "worktree", "add", "-q", "-b", "x", copy); put(copy, "panel/new.mjs");
  const at = (d, f) => ({ abs: path.join(d, f) });
  assert.deepEqual(await findFile("server.mjs", [r]), at(r, "panel/server.mjs"));
  assert.deepEqual(await findFile("a.txt", [r, copy]), at(r, "a.txt"));
  assert.deepEqual(await findFile("panel/new.mjs", [r, copy]), at(copy, "panel/new.mjs"));
  assert.deepEqual(await findFile("new.mjs", [r, copy]), at(copy, "panel/new.mjs"));
  assert.equal((await findFile("index.html", [r])).many.length, 2);
  assert.deepEqual(await findFile("index.html", [r], ["web/index.html"]), at(r, "web/index.html"));
  for (const no of ["erver.mjs", "../nope.txt", "/nope/a.txt"]) assert.deepEqual(await findFile(no, [r]), {});
});

test("contentId: the same code is the same id, committed or not; any change is another", async (t) => {
  const { dir, r } = repo(t), put = (f, x) => fs.writeFileSync(path.join(r, f), x);
  put(".gitignore", ".env\n");
  const first = await contentId(r);
  assert.match(first, /^[0-9a-f]{64}$/);
  put("a.txt", "two"); put("new.txt", "new");
  const edited = await contentId(r), status = g(r, "status", "--porcelain");
  assert.notEqual(edited, first);
  assert.equal(g(r, "status", "--porcelain"), status, "nothing staged");
  assert.match(g(r, "count-objects"), /^\d+ objects/);
  const objects = g(r, "count-objects");
  await contentId(r);
  assert.equal(g(r, "count-objects"), objects, "nothing written in the repo");
  g(r, "add", "."); assert.equal(await contentId(r), edited, "staged");
  g(r, "commit", "-qm", "work"); assert.equal(await contentId(r), edited, "committed");
  g(r, "switch", "-qc", "other"); assert.equal(await contentId(r), edited, "another branch, same code");
  put("new.txt", "newer"); assert.notEqual(await contentId(r), edited);
  put("new.txt", "new"); put(".env", "A=1");
  const withEnv = await contentId(r, [".env", "a.txt"]);
  put(".env", "A=2"); assert.notEqual(await contentId(r, [".env", "a.txt"]), withEnv, "an ignored file the task edited");
  assert.equal(await contentId(dir), "", "outside git");
});

test("contentId: works with .claude/ in .gitignore, and leaves its worktrees out", async (t) => {
  const { r } = repo(t);
  fs.writeFileSync(path.join(r, ".gitignore"), ".claude/\n");
  const before = await contentId(r);
  assert.match(before, /^[0-9a-f]{64}$/);
  fs.mkdirSync(path.join(r, ".claude/worktrees/x"), { recursive: true });
  fs.writeFileSync(path.join(r, ".claude/worktrees/x/f.txt"), "copy");
  assert.equal(await contentId(r), before);
});

test("contentId: a change of the same size and date as the commit is seen", async (t) => {
  const { r } = repo(t), f = path.join(r, "a.txt"), at = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
  fs.writeFileSync(f, "one"); fs.utimesSync(f, at, at);
  g(r, "config", "core.trustctime", "false"); // a ctime can't be set: leave only size and date
  g(r, "add", "."); g(r, "commit", "-qm", "one");
  fs.utimesSync(path.join(r, ".git/index"), at, at);
  const before = await contentId(r);
  fs.writeFileSync(f, "two"); fs.utimesSync(f, at, at);
  assert.notEqual(await contentId(r), before);
});
