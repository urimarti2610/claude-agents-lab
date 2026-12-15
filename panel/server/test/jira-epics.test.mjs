// The Jira list of a project whose shared document lists its epics: only their tickets, though the sprint has others.
import { HOME } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { writeJSON } from "../util.mjs";

const file = path.join(HOME, ".config/claude-panel/jira.json");
fs.mkdirSync(path.dirname(file), { recursive: true });
writeJSON(file, { site: "acme.atlassian.net", email: "a@b.c", token: "t" });
const { panelConfig } = await import("../config.mjs");
const { jiraCache, jiraLinks } = await import("../jira-core.mjs");
const { projectContext } = await import("../project-context.mjs");
const { jiraForProject } = await import("../jira-panel.mjs");

const asked = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url), q = opts.body ? JSON.parse(opts.body).jql : "";
  if (q) asked.push(q);
  const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
  if (u.pathname.endsWith("/sprint")) return json({ values: [{ id: 42, name: "Sprint 7" }] });
  if (u.pathname.endsWith("/board")) return json({ values: [{ id: 8, type: "scrum", location: { projectKey: "UM" } }] });
  if (/issuetype = Epic/.test(q)) return json({ issues: [{ key: "UM-1", fields: { summary: "Player" } }, { key: "UM-2", fields: { summary: "Other project's" } }] });
  if (/^key in/.test(q)) return json({ issues: [{ key: "UM-1", fields: { summary: "Player" } }, { key: "PLAY-7", fields: { summary: "Subtitles" } }] });
  return json({ issues: [], values: [] });
};
const list = async (filters, sprint = true) => {
  asked.length = 0; jiraCache.clear();
  const r = await jiraForProject("app", "open", sprint, false, filters);
  return { r, jql: asked.find((q) => /ORDER BY statusCategory/.test(q)) };
};
jiraLinks.app = "UM";

test("a document with epics: the sprint shows only their tickets, and the filter only those epics", async () => {
  panelConfig.sharedDoc = { app: "https://acme.atlassian.net/wiki/x" };
  const base = projectContext.folder("app");
  fs.mkdirSync(base, { recursive: true });
  writeJSON(path.join(base, "index.json"), { doc: {}, items: ["PLAY-7", "UM-1"].map((key) => ({ kind: "jira", epic: true, key })) });
  const { r, jql } = await list({});
  assert.match(jql, /^parent in \(PLAY-7, UM-1\) AND sprint in \(42\) ORDER/);
  assert.deepEqual(r.epics.map((e) => e.key), ["PLAY-7", "UM-1"], "in the document's order, without UM-2");
  assert.equal(r.fromDoc, true);
  assert.match((await list({}, false)).jql, /^parent in \(PLAY-7, UM-1\) AND statusCategory != Done/);
  assert.match((await list({ epic: "UM-1" })).jql, /^project = "UM" AND sprint in \(42\) AND parent = "UM-1"/);
  assert.match((await list({ epic: "all" })).jql, /^project = "UM" AND sprint in \(42\) ORDER/);
});

test("without a document, the whole Jira project as before", async () => {
  panelConfig.sharedDoc = {};
  const { r, jql } = await list({});
  assert.match(jql, /^project = "UM" AND sprint in \(42\) ORDER/);
  assert.deepEqual(r.epics.map((e) => e.key), ["UM-1", "UM-2"]);
  assert.equal(r.fromDoc, false);
});
