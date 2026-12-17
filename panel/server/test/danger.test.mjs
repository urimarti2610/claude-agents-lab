// What can lose work or act on the outside: the tasks' copies, git from the header, GitHub, ports, commands and tokens.
import { DEV, HOME } from "../testing/home.mjs";
import { get, ghCalls, git, post, repo, until } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";

const { createChat } = await import("../new-chat.mjs");
const { chats, runtime } = await import("../chats.mjs");
const { copyDir, purgeWorktrees, removeCopy } = await import("../copies.mjs");
const { refreshProjects } = await import("../projects.mjs");
const { closePort } = await import("../ports.mjs");
const quality = await import("../../quality.mjs");
const { LANGUAGES } = await import("../../i18n/index.mjs");
const es = LANGUAGES.es.server;

const read = (...p) => fs.readFileSync(path.join(...p), "utf8");
function copy(root, branch) {
  const dir = copyDir(root, branch);
  git(root, "worktree", "add", "-q", "-b", branch, dir);
  return dir;
}

test("a copy goes only when nothing in it would be lost", async () => {
  const root = repo("copies");
  const clean = copy(root, "clean");
  await removeCopy(clean);
  assert.ok(!fs.existsSync(clean));
  assert.match(git(root, "branch"), /clean/, "its branch stays");

  const edited = copy(root, "edited"); fs.writeFileSync(path.join(edited, "a.txt"), "two\n");
  const untracked = copy(root, "untracked"); fs.writeFileSync(path.join(untracked, "new.txt"), "x");
  for (const dir of [edited, untracked]) { await assert.rejects(removeCopy(dir), { message: es["copies.unsaved_changes"] }); assert.ok(fs.existsSync(dir)); }

  const loose = copy(root, "loose");
  git(loose, "checkout", "-q", "--detach"); fs.writeFileSync(path.join(loose, "a.txt"), "three\n"); git(loose, "commit", "-qam", "in no branch");
  await assert.rejects(removeCopy(loose), { message: es["copies.commits_no_branch"] });
  assert.ok(fs.existsSync(loose));

  await assert.rejects(removeCopy(root), { message: es["copies.isnt_git_worktree"] });
  assert.ok(fs.existsSync(path.join(root, "a.txt")), "the repo itself is never a copy");
});

test("archiving removes the copy, keeps one with changes, and never one an open task uses", async () => {
  const root = repo("archive");
  const task = (branch, dir) => createChat({ name: "archive", path: dir }, branch, "default", { worktree: { path: dir, branch } });
  const [done, dirty, shared] = ["done", "dirty", "shared"].map((b) => task(b, copy(root, b)));
  const other = task("shared", shared.cwd);
  fs.writeFileSync(path.join(dirty.cwd, "a.txt"), "work\n");
  for (const c of [done, dirty, shared]) assert.equal((await post(`/api/chats/${c.id}/archive`)).status, 200);
  assert.ok(!fs.existsSync(done.cwd));
  assert.equal(read(dirty.cwd, "a.txt"), "work\n");
  assert.ok(fs.existsSync(shared.cwd), "another open task works there");
  await purgeWorktrees();
  assert.ok(fs.existsSync(other.cwd) && fs.existsSync(dirty.cwd));
  assert.equal((await post(`/api/chats/${done.id}/unarchive`)).status, 200);
  assert.equal(read(done.cwd, "a.txt"), "one\n", "brought back from its branch");
});

test("deleting all archived tasks: only the ones listed, never an open one, and copies with changes stay", async () => {
  const root = repo("wipe");
  const task = (branch) => { const dir = copy(root, branch); return createChat({ name: "wipe", path: dir }, branch, "default", { worktree: { path: dir, branch } }); };
  const [clean, dirty, open, later] = ["w-clean", "w-dirty", "w-open", "w-later"].map(task);
  fs.writeFileSync(path.join(dirty.cwd, "a.txt"), "work\n");
  for (const c of [clean, dirty, later]) await post(`/api/chats/${c.id}/archive`);
  assert.equal((await post("/api/delete-archived")).status, 400, "no list, nothing deleted");
  const r = (await post("/api/delete-archived", { ids: [clean.id, dirty.id, open.id, "nope"] })).json();
  assert.equal(r.deleted, 2);
  assert.deepEqual(r.kept.map((k) => k.path), [dirty.cwd]);
  assert.deepEqual([clean, dirty, open, later].map((c) => chats.has(c.id)), [false, false, true, true]);
  assert.equal(read(dirty.cwd, "a.txt"), "work\n");
  assert.ok(fs.existsSync(open.cwd));
  assert.match(git(root, "branch"), /w-clean/, "its branch stays");
});

test("switching branch with changes: the person chooses, and only discard loses them", async () => {
  const dir = repo("switch"), chat = createChat({ name: "switch", path: dir }, "T", "default");
  git(dir, "branch", "other");
  const go = (body) => post(`/api/chats/${chat.id}/git`, { op: "switch", branch: "other", ...body });
  const edit = () => { fs.writeFileSync(path.join(dir, "a.txt"), "edited\n"); fs.writeFileSync(path.join(dir, "new.txt"), "mine"); };
  edit();
  assert.equal((await go({})).status, 409, "no choice, no switch");
  assert.equal((await go({ with: "whatever" })).status, 409);
  assert.deepEqual([git(dir, "branch", "--show-current"), read(dir, "a.txt")], ["main", "edited\n"]);

  for (const branch of ["--force", "-f", "a..b", "", "nope"]) {
    assert.equal((await go({ branch, with: "discard" })).status, 409, branch);
    assert.equal(read(dir, "a.txt"), "edited\n", `${branch}: nothing is discarded when it can't switch`);
  }
  assert.equal((await go({ op: "create", branch: "other", with: "discard" })).status, 409, "it exists");
  assert.equal(read(dir, "a.txt"), "edited\n");

  runtime.set(chat.id, { input: { close() { runtime.delete(chat.id); } } }); chat.status = "working";
  assert.equal((await go({ with: "discard" })).status, 409, "not while Claude works there");
  runtime.delete(chat.id); chat.status = "idle";

  assert.equal((await go({ with: "stash" })).status, 200);
  assert.deepEqual([read(dir, "a.txt"), git(dir, "stash", "list", "--format=%gd")], ["one\n", "stash@{0}"]);
  git(dir, "stash", "pop");
  assert.equal((await go({ branch: "main", with: "carry" })).status, 200);
  assert.equal(read(dir, "a.txt"), "edited\n");
  assert.equal((await go({ with: "discard" })).status, 200);
  assert.deepEqual([read(dir, "a.txt"), read(dir, "new.txt")], ["one\n", "mine"], "untracked files are left alone");
});

test("a branch open in another folder is refused before discarding anything", async () => {
  const dir = repo("elsewhere"), chat = createChat({ name: "elsewhere", path: dir }, "T", "default");
  copy(dir, "taken");
  fs.writeFileSync(path.join(dir, "a.txt"), "edited\n");
  assert.equal((await post(`/api/chats/${chat.id}/git`, { op: "switch", branch: "taken", with: "discard" })).status, 409);
  assert.equal(read(dir, "a.txt"), "edited\n");
});

test("GitHub: a merge with a bad number, method or permission never reaches gh", async () => {
  git(repo("web"), "remote", "add", "origin", "https://github.com/acme/web.git");
  await refreshProjects();
  const merge = (body) => post("/api/gh/merge", { project: "web", number: 7, method: "squash", ...body });
  for (const [body, status] of [[{ number: "7; x" }, 400], [{ number: -1 }, 400], [{ number: 1.5 }, 400], [{ method: "merge" }, 400], [{ method: "admin" }, 400], [{ admin: true }, 403]]) assert.equal((await merge(body)).status, status, JSON.stringify(body));
  for (const branches of [["main"], ["ok", "main"], ["../x"], ["-f"], []]) assert.equal((await post("/api/gh/branch-delete", { project: "web", branches })).status, 400, branches.join());
  assert.ok(ghCalls().every((a) => a[1] === "graphql" && a[3].includes("repository(")), "only looked at the repo");

  assert.equal((await merge({})).status, 200);
  assert.deepEqual(ghCalls().findLast((a) => a[1] === "merge"), ["pr", "merge", "7", "-R", "acme/web", "--squash"], "the branch stays unless asked");
  assert.equal((await post("/api/gh/branch-delete", { project: "web", branches: ["feat/x"] })).json().deleted, 1);
  assert.deepEqual(ghCalls().at(-1), ["api", "-X", "DELETE", "repos/acme/web/git/refs/heads/feat/x"]);
});

test("ports: closes only the process that has that port", async () => {
  const child = spawn(process.execPath, ["-e", "require('net').createServer().listen(0,'127.0.0.1',function(){console.log(this.address().port)})"]);
  const port = Number(await new Promise((r) => child.stdout.once("data", r)));
  const ended = new Promise((r) => child.once("exit", r));
  const own = net.createServer(); await new Promise((r) => own.listen(0, "127.0.0.1", r));
  await assert.rejects(closePort({ port, pid: 1 }));
  await assert.rejects(closePort({ port: "x" }));
  await assert.rejects(closePort({ port: own.address().port, pid: process.pid }), undefined, "never the panel itself");
  own.close();
  assert.deepEqual(await closePort({ port, pid: child.pid }), { ok: true });
  await ended;
});

test("a standard's command runs without a shell, and a repo's only once the person trusts it", async () => {
  const dir = repo("standards"), mark = path.join(dir, "pwned"), L = (k) => k;
  const r = await quality.runCommand({ run: `echo hi ; touch ${mark} && $(touch ${mark})` }, dir, undefined, L);
  assert.ok(!fs.existsSync(mark), r.out);

  quality.writeRepo(dir, [{ id: "t", name: "T", kind: "command", run: `touch ${mark}` }]);
  const chat = createChat({ name: "standards", path: dir }, "T", "default"), at = `/api/chats/${chat.id}/quality`;
  chat.qualityDirty = true; chat.touched = ["a.txt"];
  const { runQuality } = await import("../quality-run.mjs");
  await runQuality(chat, { force: true });
  assert.deepEqual(chat.quality.items.map((i) => i.state), ["untrusted"]);
  assert.ok(!fs.existsSync(mark));
  assert.equal((await get(at)).json().repo.trusted, false);

  // Asked from the start: with the folder open and no task yet, and in the task, with what would run.
  await refreshProjects();
  for (const q of ["project=standards", `chat=${chat.id}`]) {
    const { untrusted } = (await get(`/api/repos?${q}`)).json().repos[0];
    assert.deepEqual(untrusted.standards, [{ name: "T", run: `touch ${mark}` }], q);
    assert.equal(untrusted.hash, quality.readRepo(dir).hash, q);
  }
  // Only those exact commands; and once approved, what was left unchecked is checked by itself.
  assert.equal((await post(`${at}/trust`, { hash: "other" })).status, 400);
  assert.ok(!fs.existsSync(mark));
  assert.equal((await post(`${at}/trust`, { hash: quality.readRepo(dir).hash })).status, 200);
  await until(() => chat.quality.items[0].state === "pass" && !chat.quality.running);
  assert.ok(fs.existsSync(mark));
  assert.equal((await get(`/api/repos?chat=${chat.id}`)).json().repos[0].untrusted, undefined);
});

test("approved while Claude works: the check at the end of the turn runs it, even if that turn changed nothing", async () => {
  const dir = repo("approved"), mark = path.join(dir, "ran");
  quality.writeRepo(dir, [{ id: "t", name: "T", kind: "command", run: `touch ${mark}` }]);
  const chat = createChat({ name: "approved", path: dir }, "T", "default");
  chat.qualityDirty = true; chat.touched = ["a.txt"];
  const { qualityStop } = await import("../quality-stop.mjs"), { runQuality } = await import("../quality-run.mjs");
  await qualityStop(chat, {});
  assert.equal(chat.quality.items[0].state, "untrusted");
  assert.equal(chat.log.at(-1).text, es["quality.quality_p_n_met_untrusted"].replace("{p}", 0).replace("{n}", 1).replace("{m}", 1));
  assert.equal(await runQuality(chat), null, "not approved and nothing new: nothing to check");

  chat.status = "working";
  assert.equal((await post(`/api/chats/${chat.id}/quality/trust`, { hash: quality.readRepo(dir).hash })).status, 200);
  assert.ok(!fs.existsSync(mark), "not while Claude works");
  await qualityStop(chat, {});
  assert.equal(chat.quality.items[0].state, "pass");
  assert.ok(fs.existsSync(mark));
  chat.status = "idle";
});

test("the Jira token: only to an atlassian.net site, in a file only the person reads, never back to the page", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url) => { seen.push(String(url)); return new Response(JSON.stringify({ displayName: "Ana", accountId: "1" }), { headers: { "content-type": "application/json" } }); });
  const token = "s3cret-token", save = (site) => post("/api/jira/config", { site, email: "ana@acme.com", token });
  for (const site of ["evil.com", "evil.com/x.atlassian.net", "acme.atlassian.net.evil.com", "a@evil.com"]) assert.equal((await save(site)).status, 400, site);
  assert.deepEqual(seen, []);
  assert.equal((await save("acme.atlassian.net")).status, 200);
  assert.ok(seen.length && seen.every((u) => u.startsWith("https://acme.atlassian.net/")));
  const file = path.join(HOME, ".config/claude-panel/jira.json");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  for (const url of ["/api/state", "/api/setup", "/api/jira/status"]) assert.ok(!(await get(url)).text.includes(token), url);
  assert.equal((await post("/api/jira/disconnect")).status, 200);
  assert.ok(!fs.existsSync(file));
});
