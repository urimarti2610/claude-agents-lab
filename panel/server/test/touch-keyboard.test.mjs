// On a touch screen, opening a task never brings the keyboard up: it would cover what you came to read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL("../../web/js/" + f, import.meta.url), "utf8");
const line = read("dom.js").split("\n").find((l) => l.startsWith("const readyToType"));
const run = (TOUCH) => {
  const did = [];
  new Function("TOUCH", "field", line + "; readyToType(field);")(TOUCH, { focus: () => did.push("focus"), blur: () => did.push("blur") });
  return did;
};

test("readyToType: focus with a real keyboard, never on a touch screen", () => {
  assert.deepEqual(run(false), ["focus"]);
  assert.deepEqual(run(true), ["blur"]);
});

test("opening a task or a project goes through it", () => {
  assert.doesNotMatch(read("task-page.js"), /\$\("#text"\)\.focus\(/);
});
