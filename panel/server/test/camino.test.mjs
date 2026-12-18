// The ticket's path: its steps come from the team's document, each role has its stretch, and product sees nothing of GitHub.
import { call, ghCalls, repo, git } from "../testing/serve.mjs";
import { HOME } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseFlow } from "../../flow.mjs";
import { writeJSON } from "../util.mjs";

const JIRA_FILE = path.join(HOME, ".config/claude-panel/jira.json");
fs.mkdirSync(path.dirname(JIRA_FILE), { recursive: true });
const connect = () => writeJSON(JIRA_FILE, { site: "acme.atlassian.net", email: "a@example.com", token: "s3cret" });
connect();
for (const name of ["shop", "blog"]) git(repo(name), "remote", "add", "origin", "https://github.com/acme/web.git");
const { refreshProjects } = await import("../projects.mjs");
const { panelConfig } = await import("../config.mjs");
const { chats } = await import("../chats.mjs");
const { ghCache } = await import("../gh.mjs");
const { jiraCache, jiraLinks } = await import("../jira-core.mjs");
const { projectTeams } = await import("../teams.mjs");
const { caminoOf, stretchOf } = await import("../camino.mjs");
await refreshProjects();

const DAY = 86_400_000, ago = (d) => new Date(Date.now() - d * DAY).toISOString();
const DEFAULT = ["To Do", "In progress", "In code review", "Ready for QA", "In QA", "Ready for deployment", "Post Deploy verification", "Done"];
let names = DEFAULT, tickets = [], sprint = null, down = "";
const asked = [];
const category = (n) => ({ key: n === names[0] ? "new" : n === names.at(-1) ? "done" : "indeterminate" });
const status = (n) => ({ id: String(names.indexOf(n) + 1), name: n, statusCategory: category(n) });
const t = (key, st, over = {}) => ({ key, fields: { summary: key + " text", status: status(st), issuetype: { name: "Task", hierarchyLevel: 0 }, assignee: null, created: ago(9), issuelinks: [], ...over.fields },
  changelog: { histories: [{ created: ago(over.days ?? 1), items: [{ field: "status", toString: st }] }] }, sprint: over.sprint });
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url), jql = opts.body ? JSON.parse(opts.body).jql : "", json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
  assert.equal(u.hostname, "acme.atlassian.net"); assert.equal(opts.method || "GET", jql ? "POST" : "GET", "it only reads");
  if (down) return json({ errorMessages: [down] }, 500);
  if (jql) {
    asked.push(jql);
    let list = tickets;
    if (/statusCategory != Done/.test(jql)) list = list.filter((i) => i.fields.status.statusCategory.key !== "done");
    if (/statusCategory = Done/.test(jql)) list = list.filter((i) => i.fields.status.statusCategory.key === "done");
    if (/sprint = /.test(jql)) list = list.filter((i) => i.sprint);
    return json({ issues: list, isLast: true });
  }
  if (u.pathname.endsWith("/myself")) return json({ accountId: "me", displayName: "Me" });
  if (u.pathname.endsWith("/field")) return json([{ id: "customfield_9", name: "Flagged", clauseNames: ["Flagged"] }, { id: "customfield_10", name: "Story Points" }]);
  if (u.pathname.endsWith("/statuses")) return json([{ statuses: names.map(status) }]);
  if (u.pathname.endsWith("/configuration")) return json({ columnConfig: { columns: names.map((n) => ({ name: n, statuses: [{ id: status(n).id }] })) } });
  if (u.pathname.endsWith("/sprint")) return json({ values: sprint ? [sprint] : [] });
  if (u.pathname.endsWith("/board")) return json({ values: [{ id: 3, type: "scrum", location: { projectKey: "SH" } }] });
  return json({});
};
const document = (rows) => {
  const title = "Flujo de Jira", body = ["| Estado | Qué significa | Quién lo mueve | Qué comprobar |", "| --- | --- | --- | --- |", ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
  const skills = [{ role: "all", title, name: "flujo", description: "", body }];
  projectTeams.set("shop", { url: "https://acme.atlassian.net/wiki/team", title: "How we work", config: null, skills, flow: parseFlow(skills) });
};
const way = async (role, project = "shop") => { panelConfig.role = role; jiraCache.clear(); asked.length = 0; return caminoOf(project); };
test.beforeEach(() => {
  connect(); names = DEFAULT; sprint = null; down = ""; jiraLinks.shop = "SH"; projectTeams.clear(); panelConfig.teamDoc = "";
  tickets = [t("SH-1", "In QA", { days: 4 }), t("SH-2", "To Do"), t("SH-3", "In progress"), t("SH-4", "Done")];
});

test("the document's steps in its order, with who moves a ticket and what to check, and each role's stretch", async () => {
  document(DEFAULT.map((n) => [n, "What " + n + " means", n === "In QA" ? "QA" : "el panel", "Check " + n]));
  const dev = await way("dev");
  assert.equal(dev.flow, "document");
  assert.deepEqual(dev.states.map((s) => s.name), DEFAULT);
  assert.deepEqual(dev.states[4], { name: "In QA", kind: "qa", meaning: "What In QA means", who: "QA", by: "person", checks: ["Check In QA"] });
  assert.deepEqual(dev.doc, { url: "https://acme.atlassian.net/wiki/team", title: "How we work" });
  assert.deepEqual(dev.mine, ["To Do", "In progress", "In code review"]);
  assert.deepEqual((await way("qa")).mine, ["Ready for QA", "In QA"]);
  assert.deepEqual((await way("pm")).mine, ["To Do", "Post Deploy verification"]);
  assert.deepEqual((await way("em")).mine, DEFAULT);
  assert.deepEqual(dev.tickets.map((x) => x.key), ["SH-2", "SH-3", "SH-1", "SH-4"], "along the path");
});

test("another document with other statuses is another path, without touching the code", async () => {
  names = ["Por hacer", "En curso", "Esperando diseño", "En revisión", "Para probar", "Probando", "Cerrado"];
  document(names.map((n) => [n, "", "", ""]));
  tickets = [t("SH-1", "Probando"), t("SH-2", "Esperando diseño")];
  const dev = await way("dev");
  assert.deepEqual(dev.states.map((s) => s.name), names);
  assert.deepEqual(dev.mine, ["Por hacer", "En curso", "Esperando diseño", "En revisión"], "a status of the team's own inside the stretch is in it");
  assert.deepEqual((await way("qa")).mine, ["Para probar", "Probando"]);
  assert.deepEqual((await way("pm")).mine, ["Por hacer"], "no check after the deploy in this path");
  assert.deepEqual(stretchOf("qa", [{ name: "A", kind: "todo" }, { name: "B", kind: "done" }]), [], "a path without QA");
});

test("without a document, without its workflow or with another project's: Jira's own statuses, and it says why", async () => {
  const none = await way("dev");
  assert.equal(none.flow, "none");
  assert.deepEqual(none.states.map((s) => s.name), DEFAULT, "in the order of the board");
  assert.deepEqual(none.mine, ["To Do", "In progress", "In code review"]);
  assert.equal(none.tickets.length, 4);
  projectTeams.set("shop", { url: "https://acme.atlassian.net/wiki/team", title: "How we work", config: null, skills: [], flow: null });
  assert.equal((await way("dev")).flow, "missing");
  document(DEFAULT.map((n) => [n, "", "", ""]));
  names = ["Abierto", "Limbo", "Fin"]; tickets = [t("SH-8", "Limbo")];
  const other = await way("dev");
  assert.equal(other.flow, "other");
  assert.deepEqual(other.states.map((s) => [s.name, s.kind]), [["Abierto", "todo"], ["Limbo", "progress"], ["Fin", "done"]], "a name that says nothing goes by its category");
  assert.equal(other.tickets[0].kind, "progress");
});

test("each ticket: whose it is, its days there, its epic, priority and points, what holds it, and its status outside the path", async () => {
  names = [...DEFAULT.slice(0, 7), "Parked", "Done"];
  document(DEFAULT.map((n) => [n, "", "", ""]));
  sprint = { id: 5, name: "Sprint 1", goal: "Pay", endDate: ago(-3) };
  tickets = [t("SH-1", "In progress", { days: 6, sprint: true, fields: { assignee: { accountId: "me", displayName: "Me" }, customfield_9: [{ value: "Impediment" }], parent: { key: "SH-90", fields: { summary: "Payments" } }, priority: { name: "High" }, customfield_10: 3 } }),
    t("SH-2", "Parked", { fields: { issuelinks: [{ type: { inward: "is blocked by" }, inwardIssue: { key: "SH-1", fields: { status: { statusCategory: { key: "done" } } } } }] } }),
    t("SH-3", "To Do", { fields: { issuelinks: [{ type: { inward: "is blocked by" }, inwardIssue: { key: "SH-1", fields: { status: status("In progress") } } }] } }),
    t("SH-4", "Done", { sprint: true }), t("SH-90", "In progress", { fields: { issuetype: { name: "Epic", hierarchyLevel: 1 } } })];
  const { tickets: all, extra, sprint: s } = await way("em"), of = (k) => all.find((x) => x.key === k);
  assert.deepEqual(of("SH-1"), { key: "SH-1", summary: "SH-1 text", type: "Task", status: "In progress", category: "indeterminate", assignee: "Me", mine: true, days: 6,
    epic: { key: "SH-90", summary: "Payments" }, priority: "High", points: 3, sprint: true, url: "https://acme.atlassian.net/browse/SH-1", blocked: true, kind: "progress", chatId: null, pr: null });
  assert.deepEqual([of("SH-2").blocked, of("SH-3").blocked, of("SH-3").mine, of("SH-3").sprint], [false, true, false, false], "a blocker that is done holds nothing");
  assert.equal(of("SH-90"), undefined, "an epic holds tickets, it is not one");
  assert.deepEqual(extra, ["Parked"]); assert.equal(all.at(-1).key, "SH-2");
  assert.deepEqual(s, { name: "Sprint 1", goal: "Pay", daysLeft: 3 });
  assert.ok(asked.some((q) => /sprint = 5 /.test(q)), "what the sprint closed is there too");
});

test("its task here and its PR; product gets nothing of GitHub, not even asked", async () => {
  ghCache.set("prs:acme/web", { t: Date.now() + DAY, data: [{ number: 7, title: "Pay", headRefName: "SH-3-pay", url: "https://github.com/acme/web/pull/7", statusCheckRollup: [{ conclusion: "FAILURE" }] },
    { number: 8, title: "Other", headRefName: "SH-33", url: "https://github.com/acme/web/pull/8", statusCheckRollup: [] }] });
  chats.set("c1", { id: "c1", project: "shop", jiraKey: "SH-3", updated: 2, title: "x" });
  chats.set("c2", { id: "c2", project: "shop", title: "SH-1 · y", updated: 1, delivery: { prs: [{ repo: "acme/web", number: 4, url: "https://github.com/acme/web/pull/4", state: "MERGED" }] } });
  chats.set("c3", { id: "c3", project: "shop", jiraKey: "SH-2", updated: 1, archived: true, title: "z" });
  projectTeams.set("shop", { url: "https://github.com/acme/docs/blob/main/team.md", title: "How we work", config: null, skills: [], flow: null });
  const dev = await way("dev"), of = (k) => dev.tickets.find((x) => x.key === k);
  assert.deepEqual([of("SH-3").chatId, of("SH-3").pr.number, of("SH-3").pr.checks], ["c1", 7, "fail"]);
  assert.deepEqual([of("SH-1").chatId, of("SH-1").pr.number, of("SH-1").pr.state], ["c2", 4, "MERGED"]);
  assert.deepEqual([of("SH-2").chatId, of("SH-2").pr], [null, null]);
  ghCache.clear();
  const before = ghCalls().length;
  const pm = await way("pm");
  assert.equal(ghCalls().length, before);
  assert.doesNotMatch(JSON.stringify(pm), /github/i);
  assert.ok(pm.tickets.length && pm.tickets.every((x) => !("pr" in x)));
  assert.equal(pm.tickets.find((x) => x.key === "SH-2").criteria, false, "and whether it is defined");
  chats.clear();
});

test("without Jira it still answers, and an error of Jira's says so with the document's path", async () => {
  document(DEFAULT.map((n) => [n, "", "", ""]));
  delete jiraLinks.shop;
  const off = await way("dev");
  assert.deepEqual([off.linked, off.flow, off.states.length, off.tickets.length, off.error], [null, "document", 8, 0, ""]);
  fs.rmSync(JIRA_FILE); jiraLinks.shop = "SH";
  const bare = await way("qa", "blog");
  assert.deepEqual([bare.configured, bare.linked, bare.states, bare.mine, bare.error], [false, null, [], [], ""]);
  connect(); down = "Jira is down";
  const r = await way("qa");
  assert.match(r.error, /Jira is down/); assert.doesNotMatch(JSON.stringify(r), /s3cret/);
  assert.deepEqual([r.states.length, r.mine, r.tickets], [8, ["Ready for QA", "In QA"], []]);
  assert.equal((await call("GET", "/api/camino?project=nope")).status, 400);
});

test("the table the page offers to copy is one the panel reads, in both languages", () => {
  for (const lang of ["es", "en"]) {
    const text = JSON.parse(fs.readFileSync(new URL(`../../i18n/${lang}/page.json`, import.meta.url))).camino.table_example, [title, ...body] = text.split("\n");
    const flow = parseFlow([{ role: "all", title: title.replace(/^#+ /, ""), name: "flow", body: body.join("\n") }]);
    assert.deepEqual(flow.states.map((s) => s.kind), ["todo", "progress", "review", "ready", "qa", "done"], lang);
  }
});
