import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { branchPr, noteRepo, parseStatus, repoOfPath, shellWork } from "./repos.mjs";

const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "panel-repos-")));
test.after(() => fs.rmSync(ws, { recursive: true, force: true }));
const repos = ["backend", "frontend"].map((name) => {
  const p = path.join(ws, name);
  fs.mkdirSync(p); git(p, "init", "-q", "-b", "main"); git(p, "commit", "-q", "--allow-empty", "-m", "x");
  return { name, path: p };
});

test("a file belongs to the repo around it, also before it exists", () => {
  assert.deepEqual(repoOfPath(repos, path.join(ws, "backend/src/new/a.js")), { name: "backend", dir: repos[0].path, rel: "src/new/a.js" });
  assert.equal(repoOfPath(repos, path.join(ws, "notes.md")), null);
  assert.equal(repoOfPath(repos, "/etc/hosts"), null);
});

test("a separate copy counts as its repo, wherever it is", () => {
  for (const dir of [path.join(ws, "frontend/.claude/worktrees/x"), path.join(ws, "elsewhere")]) {
    git(repos[1].path, "worktree", "add", "-q", "-b", path.basename(dir), dir);
    assert.deepEqual(repoOfPath(repos, path.join(dir, "a/b.css")), { name: "frontend", dir, rel: "a/b.css" });
  }
});

test("a repo linked into the workspace is found by either path", () => {
  const out = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "panel-linked-")));
  git(out, "init", "-q"); fs.symlinkSync(out, path.join(ws, "app"));
  const all = [...repos, { name: "app", path: path.join(ws, "app") }];
  assert.equal(repoOfPath(all, path.join(ws, "app/x.js")).name, "app");
  assert.deepEqual(repoOfPath(all, path.join(out, "x.js")), { name: "app", dir: path.join(ws, "app"), rel: "x.js" });
  fs.rmSync(out, { recursive: true, force: true });
});

test("a repo inside another one counts as the one around it", () => {
  const inner = path.join(ws, "backend/vendor/lib"); fs.mkdirSync(inner, { recursive: true }); git(inner, "init", "-q");
  assert.deepEqual(repoOfPath(repos, path.join(inner, "a.c")), { name: "backend", dir: repos[0].path, rel: "vendor/lib/a.c" });
});

test("shell commands: only the ones that write count, in the folder they run in", () => {
  const at = (c) => shellWork(c, "/w").dirs;
  assert.deepEqual(at("cd backend && git add -A && git commit -m 'x; git push'"), ["/w/backend"]);
  assert.deepEqual(at("git -C frontend switch -c feat/x"), ["/w/frontend"]);
  assert.deepEqual(at("cd frontend; gh pr create --fill"), ["/w/frontend"]);
  assert.deepEqual(at("(cd backend && git push) && git -C frontend push"), ["/w/backend", "/w/frontend"]);
  assert.deepEqual(at("cd backend && git pull && git switch main && git log"), []);
  assert.deepEqual(at("for r in a b; do git -C $r push; done"), []);
  assert.deepEqual(at("cat > x <<'EOF'\ncd backend\ngit push\nEOF"), []);
  assert.equal(shellWork("cd backend && ls", "/w").cwd, "/w/backend");
  assert.equal(shellWork("cd \"$X\" && ls", "/w").cwd, "/w");
});

test("the repo in view follows Claude only when it changes repo", () => {
  const chat = {}, f = (name, rel) => ({ name, dir: "/w/" + name, rel, file: true });
  assert.equal(noteRepo(chat, "", f("backend", "a.js")), true);
  assert.equal(noteRepo(chat, "", f("backend", "b.js")), false);
  assert.deepEqual(chat.repoWork.backend.touched, ["a.js", "b.js"]);
  chat.activeRepo = "frontend"; // picked by hand
  noteRepo(chat, "", f("backend", "c.js"));
  assert.equal(chat.activeRepo, "frontend");
  noteRepo(chat, "", f("frontend", "x.css"));
  noteRepo(chat, "", f("backend", "a.js"));
  assert.equal(chat.activeRepo, "backend");
  assert.deepEqual(Object.keys(chat.repoWork), ["backend", "frontend"]);
});

test("another copy starts its own list; a commit elsewhere or an older change doesn't move the view", () => {
  const chat = {}, at = (name, dir, rel) => ({ name, dir, rel, file: !!rel });
  noteRepo(chat, "", at("web", "/copy", "a.js"));
  noteRepo(chat, "", at("web", "/w/web"));
  assert.deepEqual(chat.repoWork.web, { dir: "/copy", touched: ["a.js"] });
  noteRepo(chat, "", at("api", "/w/api", "b.js"), false);
  assert.equal(chat.activeRepo, "web");
  noteRepo(chat, "", at("web", "/w/web", "c.js"));
  assert.deepEqual(chat.repoWork.web, { dir: "/w/web", touched: ["c.js"] });
});

test("the repo a task lives in is not listed apart", () => {
  const chat = {};
  noteRepo(chat, "backend", { name: "backend", dir: "/w/backend", rel: "a", file: true });
  assert.equal(chat.repoWork, undefined);
  assert.equal(chat.activeRepo, "backend");
});

test("git status and a branch's PR", () => {
  assert.deepEqual(parseStatus("# branch.oid 1\n# branch.head feat/x\n# branch.upstream origin/feat/x\n# branch.ab +2 -1\n1 .M N... a\n2 R. N... b"),
    { branch: "feat/x", upstream: "origin/feat/x", ahead: 2, behind: 1, changes: 2 });
  assert.equal(parseStatus("# branch.head (detached)").branch, "");
  assert.equal(branchPr([{ number: 9, state: "MERGED" }, { number: 3, state: "OPEN" }]).number, 3);
  assert.equal(branchPr([{ number: 3, state: "CLOSED" }, { number: 9, state: "MERGED" }]).number, 9);
  assert.equal(branchPr([]), null);
});
