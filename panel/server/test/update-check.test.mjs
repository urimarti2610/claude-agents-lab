// Several windows of the panel opened at once: each asks for a new version, and none gets an error for it.
import { call } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { HOME } from "../testing/home.mjs";

// A git that takes its time and answers nothing: the checks overlap, and none reaches this checkout or the network.
fs.writeFileSync(path.join(HOME, "bin/git"), "#!/bin/sh\nsleep 0.3\nexit 1\n", { mode: 0o755 });
delete process.env.CLAUDE_PANEL_NO_UPDATE;
const { update } = await import("../update.mjs");

test("checks at the same time share the answer", async () => {
  const all = await Promise.all([1, 2, 3, 4].map(() => call("POST", "/api/update", { apply: false })));
  assert.deepEqual(all.map((r) => r.status), [200, 200, 200, 200]);
});

test("while it is really updating, it says so", async () => {
  update.busy = true;
  try { assert.equal((await call("POST", "/api/update", { apply: false })).status, 409); }
  finally { update.busy = false; }
});
