// The tests' temporary folders go away however the process ends, and nobody else's do.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { tmpDir } from "../testing/tmp.mjs";

const url = (f) => JSON.stringify(new URL(`../testing/${f}`, import.meta.url).href);
const { NODE_TEST_CONTEXT, ...env } = process.env; // the children are their own runs
// Runs `code` in a Node whose temporary folder is an empty one, with a folder of somebody else's in it.
async function run(code, signal) {
  const dir = tmpDir("tmp-test-");
  fs.mkdirSync(path.join(dir, "ctx-other"));
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...env, TMPDIR: dir }, stdio: ["ignore", "pipe", "ignore"] });
  const exit = once(child, "exit");
  if (signal) { await once(child.stdout, "data"); assert.equal(fs.readdirSync(dir).length, 2); child.kill(signal); }
  const [code_, sig] = await exit;
  return { code: code_, sig, left: fs.readdirSync(dir) };
}
const make = `import fs from "node:fs"; const { tmpDir } = await import(${url("tmp.mjs")}); fs.writeFileSync(tmpDir("ctx-") + "/f", "x");`;
const wait = `console.log("ready"); setInterval(() => {}, 1000);`;

test("a temporary folder is deleted at the end, also when a test or the whole file fails", async () => {
  const left = ["ctx-other"], t = `const { test } = await import("node:test");`;
  assert.deepEqual(await run(make), { code: 0, sig: null, left });
  assert.deepEqual(await run(make + t + `test("a", () => { throw new Error("fails"); });`), { code: 1, sig: null, left });
  // While loading, as when the disk is full: node:test throws it again and Node never says "exit".
  assert.deepEqual(await run(`await import(${url("home.mjs")}); await new Promise((r) => setTimeout(r, 50)); throw new Error("fails");` + t + `test("a", () => {});`), { code: 7, sig: null, left });
});

test("an error in one test doesn't take the folder from the next one", async () => {
  const r = await run(`import fs from "node:fs"; import { test } from "node:test"; const { tmpDir } = await import(${url("tmp.mjs")}); const dir = tmpDir("ctx-");
    test("a", async () => { setTimeout(() => { throw new Error("fails"); }); await new Promise((r) => setTimeout(r, 50)); });
    test("b", () => { if (fs.existsSync(dir)) fs.writeFileSync(process.env.TMPDIR + "/seen", ""); });`);
  assert.deepEqual(r, { code: 1, sig: null, left: ["ctx-other", "seen"] });
});

test("a signal deletes it too, and still ends the process", async () => {
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) assert.deepEqual(await run(make + wait, sig), { code: null, sig, left: ["ctx-other"] });
  assert.deepEqual(await run(`await import(${url("home.mjs")});` + wait, "SIGTERM"), { code: null, sig: "SIGTERM", left: ["ctx-other"] });
});

test("the test runner going away first deletes it too", async () => {
  const dir = tmpDir("tmp-test-");
  const child = spawn(process.execPath, ["--input-type=module", "-e", make + `console.log("ready"); setInterval(() => console.log("more"), 20);`], { env: { ...env, TMPDIR: dir }, stdio: ["ignore", "pipe", "ignore"] });
  const exit = once(child, "exit");
  await once(child.stdout, "data");
  child.stdout.destroy();
  await exit;
  assert.deepEqual(fs.readdirSync(dir), []);
});
