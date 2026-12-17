// What GitHub says of every project: what counts, one at a time, and what happens when `gh` fails or the role has no GitHub.
import { HOME, DEV } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// A `gh` that answers from a file, writes down when each call starts and ends, and fails when told to.
const bin = path.join(HOME, "bin"), DB = path.join(HOME, "gh.json"), CALLS = path.join(HOME, "calls");
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, "gh"), `#!/usr/bin/env node
const fs = require("node:fs"), a = process.argv.slice(2), db = JSON.parse(fs.readFileSync(${JSON.stringify(DB)}, "utf8"));
fs.appendFileSync(${JSON.stringify(CALLS)}, "start\\n");
const repoQuery = a[1] === "graphql", val = (k) => a.find((x) => x.startsWith(k + "="))?.slice(k.length + 1);
const name = repoQuery ? val("owner") + "/" + val("name") : a[0] === "api" ? a[1].split("/").slice(1, 3).join("/") : a[a.indexOf("-R") + 1], r = db.repos[name] || {};
setTimeout(() => {
  fs.appendFileSync(${JSON.stringify(CALLS)}, "end\\n");
  if (db.down) { console.error("could not reach github.com"); process.exit(1); }
  console.log(JSON.stringify(repoQuery ? { data: { repository: { nameWithOwner: name, url: "", defaultBranchRef: { name: "main" } } } } : a[0] === "pr" ? r.prs || [] : a[0] === "run" ? r.runs || [] : r.alerts || []));
}, 15);
`, { mode: 0o755 });
process.env.PATH = bin + path.delimiter + process.env.PATH;
const db = { repos: {} }, put = () => fs.writeFileSync(DB, JSON.stringify(db));
const repo = (dir, full, data) => {
  const d = path.join(DEV, dir); fs.mkdirSync(d, { recursive: true });
  execFileSync("git", ["init", "-q", d]); if (full) { execFileSync("git", ["-C", d, "remote", "add", "origin", `https://github.com/${full}.git`]); db.repos[full] = data; }
};
const ok = [{ name: "test", conclusion: "SUCCESS" }], bad = [{ name: "test", conclusion: "FAILURE" }], going = [{ name: "test", status: "IN_PROGRESS" }];
const pr = (over) => ({ number: 1, isDraft: false, mergeStateStatus: "CLEAN", reviewDecision: "", statusCheckRollup: ok, ...over });
const run = (workflowName, conclusion, createdAt, over) => ({ workflowName, conclusion, createdAt, status: "completed", headBranch: "main", url: "u", ...over });
repo("blog", "acme/blog", { prs: [pr({})] });
repo("shop/api", "acme/api", { alerts: [{ number: 1 }] });
repo("shop/web", "acme/web", { prs: [pr({ statusCheckRollup: bad })], runs: [run("Deploy", "failure", "2026-01-02")] });
repo("notes", "", {});
put();

const { prSignals, brokenRun, signalsNow, signalsReading, signalsSweep } = await import("../signals.mjs");
const { ghCache } = await import("../gh.mjs");
const { clients } = await import("../events.mjs");
const { saveConfig } = await import("../config.mjs");
const sent = []; clients.add({ write: (t) => sent.push(JSON.parse(t.replace(/^data: /, ""))) });
const calls = () => (fs.existsSync(CALLS) ? fs.readFileSync(CALLS, "utf8").trim().split("\n") : []);

test("a PR is ready when it can be merged now, with its checks green and no changes asked", () => {
  assert.deepEqual(prSignals([pr({}), pr({ isDraft: true }), pr({ statusCheckRollup: going }), pr({ reviewDecision: "CHANGES_REQUESTED" }), pr({ mergeStateStatus: "BLOCKED" }), pr({ mergeStateStatus: "UNSTABLE", statusCheckRollup: bad })]),
    { open: 6, ready: 1, failing: 1 });
  assert.equal(prSignals([pr({})], { 1: { unresolved: 2 } }).ready, 0);
});

test("only what is broken now on the default branch, a deploy first", () => {
  assert.equal(brokenRun([run("CI", "failure", "2026-01-01"), run("CI", "success", "2026-01-02")]), null);
  assert.equal(brokenRun([run("CI", "failure", "2026-01-01", { headBranch: "x" })]), null);
  assert.equal(brokenRun([run("CI", "failure", "2026-01-03"), run("Deploy", "failure", "2026-01-01")]).workflowName, "Deploy");
  assert.equal(brokenRun([run("Deploy", "", "2026-01-05", { status: "in_progress" }), run("Deploy", "failure", "2026-01-04")]).workflowName, "Deploy");
});

test("reads every project, one `gh` at a time, and tells the page only what changed", async () => {
  assert.equal(signalsReading(), true);
  await signalsSweep();
  const s = signalsNow();
  assert.deepEqual(Object.keys(s).sort(), ["blog", "shop"]);
  assert.deepEqual([s.blog.repos, s.blog.prs, s.blog.error], [1, { open: 1, ready: 1, failing: 0 }, ""]);
  assert.deepEqual([s.shop.repos, s.shop.alerts, s.shop.deploy], [2, 1, { repo: "web", name: "Deploy", url: "u" }]);
  assert.deepEqual(s.shop.byRepo, { api: { ready: 0, failing: 0, deploy: "", alerts: 1 }, web: { ready: 0, failing: 1, deploy: "Deploy", alerts: 0 } });
  assert.ok(calls().every((x, i) => x === (i % 2 ? "end" : "start")), "two calls overlapped");
  assert.deepEqual(sent.splice(0).map((x) => x.project || x.reading).sort(), ["blog", false, "shop"]); // and once, that the first look is over
  assert.equal(signalsReading(), false);
  const n = calls().length;
  await Promise.all([signalsSweep(), signalsSweep()]);
  assert.equal(calls().length, n, "what was just read comes from the cache");
  assert.equal(sent.length, 0);
});

test("when `gh` fails it keeps what it knew, and says so", async () => {
  const before = signalsNow(); db.down = true; put(); ghCache.clear();
  await signalsSweep();
  const now = signalsNow();
  assert.match(now.blog.error, /could not reach/);
  for (const p of ["blog", "shop"]) assert.deepEqual({ ...now[p], error: "" }, before[p]);
  db.down = false; db.repos["acme/blog"].prs = []; put(); ghCache.clear();
  await signalsSweep();
  assert.deepEqual([signalsNow().blog.error, signalsNow().blog.prs.ready], ["", 0]);
});

test("product has no GitHub: nothing is read and nothing is sent", async () => {
  saveConfig({ role: "pm" }); ghCache.clear(); sent.length = 0;
  const n = calls().length;
  await signalsSweep();
  assert.deepEqual([signalsNow(), calls().length, sent.length], [{}, n, 0]);
  saveConfig({ role: "dev" });
  assert.ok(signalsNow().blog, "back with another role");
});
