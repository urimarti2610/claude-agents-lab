// The heads of a project and a task, and the start page: less in sight, nothing lost.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const fn = (file, name) => { const src = read(file), i = src.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return src.slice(i, src.indexOf("\n}", i) + 2); };

test("everything the task's head had is still there, in the head or in its menu", () => {
  const html = read("html/layout.html"), from = html.indexOf('id="moreMenu"'), menu = html.slice(from, html.indexOf("</div></details>\n        </div>", from));
  for (const id of ["stateLabel", "heroJira", "repoWarn", "repoBar", "stopBtn", "chatBtn", "panelBtn", "tabConv"]) assert.equal(html.split(`id="${id}"`).length, 2, id);
  for (const id of ["tabAsks", "consoleBtn", "foldMenu", "foldOpts", "chatMax", "chatHide", "gitInit", "stopItem", "renameBtn", "sumBtn", "termBtn", "chromeBtn", "setBtn", "forkBtn", "toolsBtn", "qualBtn", "archBtn"]) assert.equal(menu.split(`id="${id}"`).length, 2, id);
});

test("a task's head only names the repos where something fails", () => {
  const bar = { hidden: false }; let drawn = null;
  const run = new Function("tallyOf", "repoItems", "repoPr", "repoInView", "L", "$", "pjDraw", "document", fn("js/repo-bar.js", "renderRepoWarn") + "\nreturn renderRepoWarn;")(
    (items) => items, (c, name) => c.quality[name], (x) => ({ cls: x.pr.cls, text: "#" + x.pr.n, title: "t" }), () => "", (k) => k, () => bar, (_, sig) => { drawn = JSON.parse(sig)[1]; });
  const c = { id: "a", quality: { api: { cls: "fail", icon: "x", text: "1" }, web: { cls: "pass" } } };
  const list = [{ name: "web", github: {}, pr: { cls: "pass", n: 1 } }, { name: "api", github: {}, pr: { cls: "fail", n: 2 } }];
  run(c, { workspace: true }, list);
  assert.deepEqual(drawn.map((o) => o.k), ["pr:api", "q:api"]); assert.equal(bar.hidden, false);
  run(c, { workspace: true }, list.slice(0, 1)); assert.equal(bar.hidden, true);
  run({ ...c, pseudo: true }, { workspace: true }, list); assert.equal(bar.hidden, true);
});

test("your stretch and the whole path are the same tab", () => {
  const html = read("html/camino.html"), src = read("js/camino.js"), of = new Function(src.match(/const cmTabOf = .*/)[0] + "\nreturn cmTabOf;")();
  assert.equal(of("todo"), "mio"); assert.equal(of("mio"), "mio"); assert.equal(of("github"), "github");
  assert.doesNotMatch(html, /id="cmTab-todo"/);
  for (const id of ["cmSeeMio", "cmSeeTodo", "cmRefresh", "cmLinks", "cmNew", "cmPaths"]) assert.equal(html.split(`id="${id}"`).length, 2, id);
});

test("a project has a card with a task, a ticket that needs you or its team at work or waiting for you; else it is a line of the list", () => {
  const line = read("js/landing.js").match(/const lnActive = .*/)[0];
  const active = new Function("state", "cmLinked", "cm", "lnTickets", line + "\nreturn lnActive;")({ chats: [{ project: "a" }], crews: { f: { state: "waiting", pending: 0 }, g: { state: "off", pending: 1 }, h: { state: "off", pending: 0 }, i: { state: "ended", pending: 0 } } }, () => ["b", "c", "d"], { data: new Map([["b", {}], ["c", {}]]) }, (p) => ({ n: p === "b" ? 2 : 0 }));
  assert.deepEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i"].filter((name) => active({ name })), ["a", "b", "f", "g"]);
});
