// The path's list (web/js/camino.js) when several projects share one Jira project: each brings the same ticket.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const src = fs.readFileSync(new URL("../../web/js/camino.js", import.meta.url), "utf8");
const part = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
const code = part("const cmTaken", "const cmFound") + part("function cmChat", "const cmStuck");
const ticket = (project, key) => ({ project, key });
// What the list has, with these tasks and these projects on screen.
const listed = (chats, shown = ["web", "api"]) => {
  const data = new Map(["web", "api"].map((p) => [p, { tickets: [ticket(p, "SH-1"), ticket(p, "SH-2")] }]));
  return new Function("cm", "state", "cmShown", "jiraKeyOf", code + "\nreturn cmAll();")({ data }, { chats }, () => shown, (c) => c.jiraKey).map((t) => `${t.project}:${t.key}`);
};
const task = (project, jiraKey) => ({ project, jiraKey, status: "working", updated: 1 });

test("a ticket given to Claude in one project is not there again as another project's", () => {
  assert.deepEqual(listed([task("api", "SH-1")]), ["web:SH-2", "api:SH-1", "api:SH-2"]);
});
test("with a task in each project, both stay; without any, so do all: either project can take it", () => {
  assert.equal(listed([task("api", "SH-1"), task("web", "SH-1")]).length, 4);
  assert.equal(listed([]).length, 4);
});
test("a task in a project that is not on screen hides nothing", () => {
  assert.deepEqual(listed([task("api", "SH-1")], ["web"]), ["web:SH-1", "web:SH-2"]);
  assert.equal(listed([task("other", "SH-1")]).length, 4);
});
