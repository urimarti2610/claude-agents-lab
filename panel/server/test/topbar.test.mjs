// The top bar (web/js/topbar.js) and the project tabs (web/js/proyecto.js).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const fn = (file, name) => { const src = read(file), i = src.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return src.slice(i, src.indexOf("\n}", i) + 2); };

test("only the projects with tasks have a tab, and the open one", () => {
  const status = { a: { empty: true }, b: { empty: false }, c: { empty: true } };
  const tabs = new Function("stripProjects", "projectStatus", fn("js/proyecto.js", "tabProjects") + "\nreturn tabProjects;")(() => Object.keys(status), (n) => status[n]);
  assert.deepEqual(tabs("").map((p) => p.name), ["b"]);
  assert.deepEqual(tabs("c").map((p) => [p.name, p.on]), [["b", false], ["c", true]]);
});

test("the logo leaves the project, from a task and from the project's own page", () => {
  for (const [page, want] of [["proyecto", "goPage camino"], ["camino", "renderCamino"]]) {
    const did = [];
    new Function("cmPick", "pageNow", "goPage", "renderCamino", "$", fn("js/topbar.js", "goHome") + "\ngoHome();")(
      (p) => did.push(`pick "${p}"`), { name: page }, (n) => did.push("goPage " + n), () => did.push("renderCamino"), () => ({}));
    assert.deepEqual(did, ['pick ""', want]);
  }
});

test("everything that was in the top bar is still there", () => {
  const html = read("html/topbar.html");
  for (const id of ["homeBtn", "usage", "cmtBtn", "revBtn", "roleSel", "prefsBtn", "spendBtn", "portsBtn", "schedBtn", "jiraBtn", "notifBtn", "newBtn"]) assert.equal(html.split(`id="${id}"`).length, 2, id);
});
