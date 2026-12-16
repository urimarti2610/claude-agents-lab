// The demonstration panel is how every page gets looked at: it has to start, be full, and leave nothing behind.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const demo = fileURLToPath(new URL("../testing/demo.mjs", import.meta.url));
const freePort = async () => { const s = net.createServer().listen(0, "127.0.0.1"); await once(s, "listening"); const { port } = s.address(); s.close(); await once(s, "close"); return port; };

test("the demo starts with its projects, tasks and links, and cleans up when stopped", { timeout: 60_000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "demo-test-")), port = await freePort();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const child = spawn(process.execPath, [demo, String(port), "qa"], { env: { ...process.env, TMPDIR: tmp }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => child.kill("SIGKILL"));
  let out = ""; child.stderr.on("data", (d) => { out += d; });
  await new Promise((ok, no) => { child.stdout.on("data", (d) => { out += d; if (out.includes("Demo (qa)")) ok(); }); child.once("exit", () => no(new Error("it stopped: " + out))); });
  const s = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
  assert.equal(s.role, "qa");
  assert.equal(s.projects.length, 6);
  assert.equal(s.projects.find((p) => p.name === "cafe").repos.length, 4);
  assert.ok(s.chats.length >= 5);
  assert.ok(s.jiraLinks.cafe && !s.jiraLinks.recetas);
  child.kill("SIGTERM"); await once(child, "exit");
  assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.startsWith("claude-panel-demo-")), []);
});

test("the demo refuses the installed panel's port", async () => {
  const child = spawn(process.execPath, [demo, "4777"], { stdio: "ignore" });
  assert.equal((await once(child, "exit"))[0], 1);
});
