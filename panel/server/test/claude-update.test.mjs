import "../testing/home.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createUpdater } = await import("../claude-update.mjs");

test("Claude Code is updated before opening, at most once per interval, and openings share one check", async () => {
  let t = 0, runs = 0;
  const fresh = createUpdater({ run: async () => (runs++, "Claude Code is up to date"), every: 1000, now: () => t });
  await Promise.all([fresh(), fresh(), fresh()]);
  assert.equal(runs, 1);
  t = 500; await fresh();
  assert.equal(runs, 1);
  t = 1600; await fresh();
  assert.equal(runs, 2);
});

test("a new version is reported, so the models are read again", async () => {
  const got = [];
  const fresh = createUpdater({ run: async () => "Current version: 2.1.346\nUpdating to 2.1.355…\nSuccessfully updated from 2.1.346 to version 2.1.355", onUpdated: (v) => got.push(v) });
  await fresh();
  assert.deepEqual(got, ["2.1.355"]);
});

test("a failed update does not stop Claude from opening", async () => {
  const got = [];
  const fresh = createUpdater({ run: async () => { throw new Error("offline"); }, onUpdated: (v) => got.push(v) });
  await fresh();
  assert.deepEqual(got, []);
});
