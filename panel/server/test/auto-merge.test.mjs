// Merging when the repo wants branches up to date: the panel brings the base in and leaves the PR to GitHub's auto-merge.
import "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mergeOrQueue } from "../auto-merge.mjs";

// A `gh` that says what the PR's merge state is and refuses or accepts each step as told; it notes what was run.
function fakeGh({ state = "CLEAN", merge = null, auto = null } = {}) {
  const calls = [];
  const run = async (args) => {
    const what = args[1] === "view" ? "view" : String(args.at(-1)).endsWith("/update-branch") ? "update" : args.includes("--auto") ? "auto" : "merge";
    calls.push(what);
    if (what === "view") return state + "\n";
    if (what === "merge" && merge) throw new Error(merge);
    if (what === "auto" && auto) throw new Error(auto);
    return "";
  };
  return { run, calls };
}
const R = { repo: "acme/app", autoMerge: true };

test("a PR up to date merges at once", async () => {
  const g = fakeGh();
  assert.deepEqual(await mergeOrQueue(R, 7, { method: "squash" }, g.run), { merged: true });
  assert.deepEqual(g.calls, ["view", "merge"]);
});

test("behind its base: updated and left to auto-merge, without trying to merge", async () => {
  const g = fakeGh({ state: "BEHIND" });
  assert.deepEqual(await mergeOrQueue(R, 7, { method: "squash" }, g.run), { updated: true, auto: true });
  assert.deepEqual(g.calls, ["view", "update", "auto"]);
});

test("GitHub refuses because the branch is not up to date: the same, after the refusal", async () => {
  const g = fakeGh({ merge: "Pull request #7 is not mergeable: the head branch is not up to date with the base branch." });
  assert.deepEqual(await mergeOrQueue(R, 7, { method: "squash" }, g.run), { updated: true, auto: true });
  assert.deepEqual(g.calls, ["view", "merge", "update", "auto"]);
});

test("a repo without auto-merge: the branch is updated and the person merges after the checks", async () => {
  const g = fakeGh({ state: "BEHIND" });
  assert.deepEqual(await mergeOrQueue({ ...R, autoMerge: false }, 7, { method: "squash" }, g.run), { updated: true, auto: false });
});

test("any other refusal is the person's to read, and nothing else runs", async () => {
  const g = fakeGh({ merge: "Required status check \"build\" is failing" });
  await assert.rejects(mergeOrQueue({ ...R, autoMerge: false }, 7, { method: "squash" }, g.run), /build/);
  assert.deepEqual(g.calls, ["view", "merge"]);
});

test("auto-merge asked with nothing left to wait for: GitHub won't queue it, so it merges now", async () => {
  const g = fakeGh({ auto: "Pull request is in clean status" });
  assert.deepEqual(await mergeOrQueue(R, 7, { method: "squash", auto: true }, g.run), { merged: true, updated: true });
  assert.deepEqual(g.calls, ["update", "auto", "merge"]);
});
