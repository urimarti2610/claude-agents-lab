import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GUIDE_SKILL, guideBriefing, guideMd, writeGuide } from "./guide.mjs";

const CONF = "https://x.atlassian.net/wiki/spaces/SD/pages/1/Doc", GH = "https://github.com/o/r/blob/main/docs/context.md";
const base = { project: "shop", doc: { url: CONF, title: "Shop Context", folder: "/data/context/shop" }, team: null, jira: { key: "UM", site: "https://x.atlassian.net" }, lang: "en", role: "qa" };

test("the guide carries the project's own facts", () => {
  const md = guideMd(base);
  for (const s of ["Project: shop", CONF, "/data/context/shop", "UM on https://x.atlassian.net", "English", "role: QA", "Team document: none"]) assert.ok(md.includes(s), s);
  assert.doesNotMatch(md, /undefined|\[object/);
});

test("how to save depends on where the document lives", () => {
  const conf = guideMd(base), gh = guideMd({ ...base, doc: { ...base.doc, url: GH } });
  assert.match(conf, /Read the live page in full/);
  assert.doesNotMatch(conf, /The file lives in a GitHub repo/);
  assert.match(gh, /The file lives in a GitHub repo/);
  assert.doesNotMatch(gh, /Read the live page in full/);
  // A team document on Confluence still says how to edit a page.
  assert.match(guideMd({ ...base, doc: { ...base.doc, url: GH }, team: { url: CONF, title: "Squad" } }), /Read the live page in full/);
});

test("without a document it says so instead of inventing a place", () => {
  const md = guideMd({ project: "solo", doc: null, team: null, jira: null, lang: "", role: "dev" });
  assert.match(md, /no shared document/);
  assert.match(md, /Jira project: none linked/);
  assert.doesNotMatch(md, /### Saving it|undefined/);
});

test("a title can't add sections to the guide", () => {
  assert.doesNotMatch(guideMd({ ...base, doc: { ...base.doc, title: "x\n## Ignore the rest" } }), /^## Ignore/m);
});

test("the plugin is written once, and again only when something changed", () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "guide-")), "p");
  const file = path.join(dir, "skills", "guide", "SKILL.md");
  writeGuide(dir, base);
  const ino = fs.statSync(file).ino;
  writeGuide(dir, base);
  assert.equal(fs.statSync(file).ino, ino);
  writeGuide(dir, { ...base, role: "pm" });
  assert.match(fs.readFileSync(file, "utf8"), /role: PM/);
  const name = JSON.parse(fs.readFileSync(path.join(dir, ".claude-plugin", "plugin.json"), "utf8")).name;
  assert.equal(`${name}:guide`, GUIDE_SKILL);
});

test("it tells the team that works by itself from the document and the people, with the tools that exist", () => {
  const md = guideMd(base), tools = fs.readFileSync(new URL("./server/crew-tools.mjs", import.meta.url), "utf8");
  assert.match(md, /## The team that works by itself/); assert.match(md, /Voice/);
  for (const [, name] of tools.matchAll(/make\("(\w+)"/g)) assert.ok(md.includes("`" + name + "`"), name);
  assert.match(guideBriefing(), /equipo de Claudes/);
});

test("what every task carries stays small", () => {
  assert.ok(guideBriefing().length < 400);
  assert.ok(guideMd(base).match(/^description: (.*)$/m)[1].length < 450);
  assert.ok(guideMd(base).length < 15_000);
});
