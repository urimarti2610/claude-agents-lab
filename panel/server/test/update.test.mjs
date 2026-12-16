// Self-update works on the folder the panel runs from, so each case runs in a throwaway clone, in another process.
import { HOME } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PANEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const origin = path.join(HOME, "origin");
fs.cpSync(PANEL, path.join(origin, "panel"), { recursive: true, filter: (f) => !f.includes("node_modules") && !f.endsWith(".test.mjs") });
git(origin, "init", "-qb", "main"); git(origin, "add", "."); git(origin, "commit", "-qm", "v1");

let n = 0;
const clone = () => { const dir = path.join(HOME, "clone" + ++n); git(HOME, "clone", "-q", origin, dir); return dir; };
const release = (text) => { fs.writeFileSync(path.join(origin, "NEWS"), text); git(origin, "add", "."); git(origin, "commit", "-qm", text); };
// Runs updateCheck or runUpdate there; a restart never happens (the process leaves first).
const run = (dir, what) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e",
  `const m = await import(${JSON.stringify(path.join(dir, "panel/server/update.mjs"))}); await m.loadVersion(); const log = console.log; console.log = () => {}; const r = await m.${what}(); log(JSON.stringify(r)); process.exit();`],
  { encoding: "utf8", env: process.env }));

test("up to date, then behind", () => {
  const dir = clone();
  assert.equal(run(dir, "updateCheck").status, "current");
  release("two");
  const r = run(dir, "updateCheck");
  assert.deepEqual([r.status, r.commits], ["available", 1]);
  assert.ok(!fs.existsSync(path.join(dir, "NEWS")), "looking changes nothing");
  assert.equal(run(dir, "runUpdate").status, "updated");
  assert.equal(git(dir, "rev-parse", "HEAD"), git(origin, "rev-parse", "HEAD"));
});

test("own commits on main are never overwritten", () => {
  const dir = clone();
  fs.writeFileSync(path.join(dir, "mine"), "x"); git(dir, "add", "."); git(dir, "commit", "-qm", "mine");
  release("three");
  const head = git(dir, "rev-parse", "HEAD");
  assert.equal(run(dir, "runUpdate").status, "skipped");
  assert.equal(git(dir, "rev-parse", "HEAD"), head);
});

test("another branch with changes: back to main, with the work in git stash", () => {
  const dir = clone();
  git(dir, "switch", "-qc", "feature");
  fs.appendFileSync(path.join(dir, "panel/package.json"), "\n");
  release("four");
  assert.equal(run(dir, "runUpdate").status, "updated");
  assert.equal(git(dir, "branch", "--show-current"), "main");
  assert.match(git(dir, "stash", "list"), /claude-panel: antes de actualizar \(feature/);
  assert.match(git(dir, "branch"), /feature/);
});

test("without the remote it says so and leaves everything alone", () => {
  const dir = clone();
  git(dir, "remote", "set-url", "origin", path.join(HOME, "gone"));
  assert.equal(run(dir, "runUpdate").status, "offline");
});

test("a restart starts the same program again, with its arguments as they are", async () => {
  const out = path.join(HOME, "again.json"), script = path.join(HOME, "a $(touch x) b.mjs");
  // The first run restarts itself; the second one finds the file and writes what it got.
  fs.writeFileSync(script, `import fs from "node:fs";
    const out = ${JSON.stringify(out)};
    if (fs.existsSync(out)) fs.writeFileSync(out, JSON.stringify({ args: process.argv.slice(2) }));
    else { fs.writeFileSync(out, ""); (await import(${JSON.stringify(path.join(PANEL, "server/update.mjs"))})).restartSelf(); }`);
  const args = ["--port", "a b", "$(id)"];
  execFileSync(process.execPath, [script, ...args], { env: process.env, stdio: "ignore" });
  for (let i = 0; i < 100 && !fs.readFileSync(out, "utf8"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")).args, args);
});

test("another branch already on GitHub: back to main without its commits", () => {
  git(origin, "switch", "-qc", "published"); release("published work"); git(origin, "switch", "-q", "main");
  const dir = clone();
  git(dir, "switch", "-q", "published"); // follows origin/published
  assert.equal(run(dir, "runUpdate").status, "updated");
  assert.equal(git(dir, "branch", "--show-current"), "main");
  assert.equal(git(dir, "rev-parse", "HEAD"), git(origin, "rev-parse", "main"));
});
