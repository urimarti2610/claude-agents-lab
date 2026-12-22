// Where a project opens (web/js/proyecto.js): where it was left, or its board when that is what was asked for.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const src = fs.readFileSync(new URL("../../web/js/proyecto.js", import.meta.url), "utf8");
const fn = (name) => { const i = src.indexOf(`function ${name}(`), one = src.slice(i, src.indexOf("\n", i)); return one.endsWith("}") ? one : src.slice(i, src.indexOf("\n}", i) + 2); };
// What it opens, with this left behind; `call` is goProject or goBoard.
function opened(call, view, { jira = true, chats = [{ id: "a" }] } = {}) {
  const cm = { tab: "", open: null }, views = view ? { web: view } : {}, went = [];
  const deps = { pjViews: views, pjRemember: (p, v) => { views[p] = { ...views[p], ...v }; }, cmLinked: () => (jira ? ["web"] : []), state: { chats }, cm, ticketNow: null, cmHas: () => false, closeTicket() {}, cmPick() {}, cmKeep() {},
    pageNow: { name: "proyecto" }, goPage: (name, o) => went.push([name, o?.chat || ""].join(":")), renderCamino() {} };
  new Function(...Object.keys(deps), `${fn("goProject")}\n${fn("goBoard")}\n${call}("web");`)(...Object.values(deps));
  return { went: went[0], tab: cm.tab, ticket: cm.open?.key };
}

test("the board leaves the task and finds the tab and the ticket as they were", () => {
  const left = { tab: "mio", ticket: "SH-1", chat: "a" };
  assert.equal(opened("goProject", { ...left }).went, "proyecto:a");
  assert.deepEqual(opened("goBoard", { ...left }), { went: "camino:", tab: "mio", ticket: "SH-1" });
});
test("a project with no Jira starts on a new task, and still has a page of its own", () => {
  assert.equal(opened("goProject", null, { jira: false }).went, "proyecto:");
  assert.deepEqual(opened("goBoard", { chat: "new" }, { jira: false }), { went: "camino:", tab: "proyecto", ticket: undefined });
});
test("a task archived meanwhile is not opened", () => {
  assert.equal(opened("goProject", { tab: "todo", chat: "gone" }).tab, "todo");
});
