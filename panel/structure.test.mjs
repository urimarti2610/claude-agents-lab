// How the code is laid out: the page's pieces, and server modules that don't depend on each other in circles.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { includes, pageHtml, whereIs } from "./server/page.mjs";

const PANEL = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(PANEL, f), "utf8");
const list = (dir, ext) => fs.readdirSync(path.join(PANEL, dir), { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f)).sort();
const serverFiles = list("server", ".mjs").filter((f) => !/\/(test|testing)\//.test(f));
const scriptOf = (html) => html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));

test("every file in web/ is in the page, once", () => {
  assert.deepEqual([...includes()].sort(), list("web", "").filter((f) => /\.(js|css|html)$/.test(f)));
  assert.ok(!/@include|@i18n/.test(pageHtml()), "nothing left to replace");
});

test("each piece of the script parses alone, and so does the whole", () => {
  for (const f of list("web/js", ".js")) new vm.Script(read(f), { filename: f });
  new vm.Script(scriptOf(pageHtml()), { filename: "page" });
});

test("no two pieces declare the same function: the last one would silently win", () => {
  const seen = new Map();
  for (const f of list("web/js", ".js")) for (const [, name] of read(f).matchAll(/^(?:async )?function (\w+)/gm)) {
    assert.ok(!seen.has(name), `${name} is in ${seen.get(name)} and ${f}`);
    seen.set(name, f);
  }
});

test("whereIs finds the source of a line of the page", () => {
  const lines = pageHtml().split("\n"), n = lines.findIndex((l) => l.startsWith("function renderQueue")) + 1, at = whereIs(n);
  assert.equal(at.file, "web/js/log.js");
  assert.equal(read(at.file).split("\n")[at.line - 1], lines[n - 1]);
});

test("files stay small enough to read whole", () => {
  const big = [...serverFiles, ...includes()].filter((f) => read(f).split("\n").length > 600);
  assert.deepEqual(big, [], "split these by topic");
});

test("server modules have no import cycles", () => {
  const deps = new Map(serverFiles.map((f) => [f, [...read(f).matchAll(/^import .*? from "(\.[^"]+)";/gm)].map((m) => path.join(path.dirname(f), m[1]))]));
  const done = new Set(), way = [];
  const visit = (f) => {
    if (done.has(f) || !deps.has(f)) return;
    assert.ok(!way.includes(f), `cycle: ${[...way.slice(way.indexOf(f)), f].join(" → ")}`);
    way.push(f); deps.get(f).forEach(visit); way.pop(); done.add(f);
  };
  serverFiles.forEach(visit);
});

test("each server module loads on its own, and starts nothing", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "panel-load-"));
  const load = (f) => new Promise((resolve) => execFile(process.execPath, ["-e", `import(${JSON.stringify(path.join(PANEL, f))})`],
    { env: { PATH: process.env.PATH, HOME: home }, timeout: 20_000 }, (e, out, err) => resolve(e ? `${f}: ${e.killed ? "still running after loading" : err.slice(0, 300)}` : "")));
  const queue = [...serverFiles], bad = [];
  await Promise.all(Array.from({ length: Math.min(8, os.availableParallelism()) }, async () => { for (let f; (f = queue.shift());) bad.push(await load(f)); }));
  fs.rmSync(home, { recursive: true, force: true });
  assert.deepEqual(bad.filter(Boolean), []);
});
