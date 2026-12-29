// The team that works by itself in Jira and Confluence: what it writes there, and what of other people it leaves alone.
import { HOME } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

fs.mkdirSync(path.join(HOME, ".config/claude-panel"), { recursive: true });
fs.writeFileSync(path.join(HOME, ".config/claude-panel/jira.json"), JSON.stringify({ site: "acme.atlassian.net", email: "a@b.c", token: "t" }));
const { closeSprint, makeTickets, merged, openSprint, started, writeDocs } = await import("../crew-atlassian.mjs");
const { jiraLinks } = await import("../jira-core.mjs");
const { apply, newCrew } = await import("../../crew.mjs");
jiraLinks.web = "WEB";

let calls = [], state = "new", active = [], pages = new Map(), n = 0, down = "";
globalThis.fetch = async (url, { method = "GET", body } = {}) => {
  const u = new URL(url), p = u.pathname, b = body && JSON.parse(body);
  calls.push(`${method} ${p}`);
  const ok = (data, status = 200) => new Response(JSON.stringify(data), { status });
  if (down && p.includes(down)) return ok({ errorMessages: ["down"], message: "down" }, 500);
  if (p.includes("/createmeta/")) return ok({ issueTypes: [{ id: "1", name: "Task", hierarchyLevel: 0 }] });
  if (p.endsWith("/myself")) return ok({ accountId: "me" });
  if (p === "/rest/api/3/issue") return ok({ key: `WEB-${++n}` });
  if (p.endsWith("/transitions")) { if (method === "POST") { state = b.transition.id; return ok({}); } return ok({ transitions: ["indeterminate", "done"].map((k) => ({ id: k, name: k, to: { name: k, statusCategory: { key: k } } })) }); }
  if (p.endsWith("/comment")) return ok({});
  if (/\/issue\/WEB-\d+$/.test(p)) return ok({ fields: { status: { name: state, statusCategory: { key: state } } } });
  if (/\/issue\/OTHER-/.test(p)) return ok({}, 404);
  if (p === "/rest/agile/1.0/board") return ok({ values: [{ id: 5, type: "scrum" }] });
  if (p.endsWith("/board/5/sprint")) return ok({ values: active });
  if (p === "/rest/agile/1.0/sprint") return ok({ id: 9 });
  if (p.startsWith("/rest/agile/1.0/sprint/9")) return ok({});
  if (p === "/wiki/api/v2/pages") { const page = { id: String(100 + pages.size), title: b.title, status: "current", version: { number: 1 }, value: b.body.value, _links: { webui: "/x" } }; pages.set(page.id, page); return ok(page); }
  const page = pages.get(p.match(/\/wiki\/api\/v2\/pages\/(\d+)$/)?.[1]);
  if (page) { if (method === "PUT") { page.version.number = b.version.number; page.value = b.body.value; } return ok(page); }
  return ok({}, 404);
};
const did = (re) => calls.filter((c) => re.test(c)).length;
function crew(more) {
  const c = newCrew("web", { goal: "g", space: "7", ...more }); c.runs.push({ n: 1, started: Date.now() - 1, cost: 0 });
  apply(c, { kind: "define" }, { product: "# P", stories: [{ title: "A", jira: "OTHER-1" }, { title: "B" }] }, { repos: [], now: Date.now() });
  calls = []; return c;
}

test("a ticket for each story, once; one of another project's is not taken", async () => {
  const c = crew();
  await makeTickets(c, () => {}); await makeTickets(c, () => {});
  assert.deepEqual(c.stories.map((s) => s.jira), ["WEB-1", "WEB-2"]);
  assert.equal(did(/^POST .*\/issue$/), 2);
});

test("told not to touch Jira or Confluence, it doesn't", async () => {
  const c = crew({ jira: false, docs: false });
  await makeTickets(c, () => {}); await started(c, c.stories[0]); await merged(c, { jira: "WEB-1" }); await writeDocs(c);
  assert.deepEqual(calls, []);
});

test("its ticket follows the work, with what was done as a comment", async () => {
  const c = crew(), s = { jira: "WEB-1", summary: "made", pr: { url: "u" } };
  state = "new"; await started(c, s); assert.equal(state, "indeterminate");
  await merged(c, s); assert.equal(state, "done");
  assert.equal(did(/comment$/), 1);
});

test("its sprint is opened and closed; with someone else's running, neither", async () => {
  const c = crew(), s = { n: 1, goal: "x" };
  await openSprint(c, s, ["WEB-1"]); await closeSprint(c, s);
  assert.equal(did(/^POST .*\/sprint/), 4);
  active = [{ id: 3 }]; calls = [];
  const other = { n: 2, goal: "y" }; await openSprint(c, other, ["WEB-1"]); await closeSprint(c, other);
  assert.equal(did(/^POST/), 0); active = [];
});

test("one page, brought up to date; edited by someone, theirs stays and it goes on in another", async () => {
  const c = crew(); pages = new Map();
  await writeDocs(c); await writeDocs(c);
  assert.equal(pages.size, 1); assert.equal(pages.get("100").version.number, 2);
  pages.get("100").version.number = 3; pages.get("100").value = "mine";
  await writeDocs(c, { end: true });
  assert.equal(pages.get("100").value, "mine"); assert.equal(pages.size, 3, "the team's new one and the run's summary");
});

test("when they don't answer, it is said and nothing breaks or is made twice", async () => {
  const c = crew(); pages = new Map(); await writeDocs(c);
  down = "/wiki/"; await writeDocs(c); down = "/issue"; await makeTickets(c, () => {}); down = "";
  assert.equal(pages.size, 1);
  assert.equal(c.diary.filter((d) => /down|500/.test(d.text)).length, 2);
});
