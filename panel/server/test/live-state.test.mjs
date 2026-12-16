// What the page does when news of a task arrive while it is still waiting for an older answer of the server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../../web/js/live.js", import.meta.url), "utf8");
const cut = src.slice(src.indexOf("const liveAt"), src.indexOf("async function refreshState"));
const { liveAt, keepLive } = new Function(cut + "; return { liveAt, keepLive };")();

test("a task that finished while the state was being read doesn't go back to working", () => {
  liveAt.clear(); liveAt.set("a", 120); liveAt.set("b", 40);
  const read = [{ id: "a", status: "working", git: 1 }, { id: "b", status: "idle" }], here = [{ id: "a", status: "idle" }, { id: "b", status: "working" }, { id: "c", status: "working" }];
  const out = Object.fromEntries(keepLive(read, here, 100).map((c) => [c.id, c]));
  assert.deepEqual(out.a, { id: "a", status: "idle", git: 1 }); // newer here: it wins, with what only the server told
  assert.equal(out.b.status, "idle"); // older here: the server wins
  assert.equal(out.c, undefined);     // gone, and no news of it
});

test("a task created while the state was being read is kept", () => {
  liveAt.clear(); liveAt.set("n", 150);
  assert.deepEqual(keepLive([], [{ id: "n", status: "working" }], 100), [{ id: "n", status: "working" }]);
});
