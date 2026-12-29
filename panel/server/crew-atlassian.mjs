// Jira and Confluence for the team that works by itself, over REST with the person's own credentials (never an MCP).
// Nothing here stops the team: what can't be done is said in its diary, and the work goes on.
import { say } from "../crew.mjs";
import { report, reportPage, teamPage } from "../crew-report.mjs";
import { classify } from "../context.mjs";
import { createPages } from "../draft.mjs";
import { JIRA_KEY_RE } from "../jira.mjs";
import { L, tr, uiLang } from "./i18n.mjs";
import { jira, jiraApi, jiraCached, jiraConfig, jiraLinks } from "./jira-core.mjs";
import { sharedDoc } from "./project-context.mjs";
import { jiraMerged } from "./status-panel.mjs";
import { publishLang, teamFlow } from "./teams.mjs";
import { clip, short } from "./util.mjs";

const keyOf = (project) => { const k = jiraConfig() ? jiraLinks[project] || "" : ""; return JIRA_KEY_RE.test(k) ? k : ""; };
const docPage = (project) => { const cfg = jiraConfig(), d = cfg && classify(sharedDoc(project), cfg.site); return d?.kind === "confluence" ? String(d.id || "") : ""; };
/** What there is for this project: its Jira project, and whether its own document says where pages go. */
export const links = (project) => ({ jira: keyOf(project), confluence: !!jiraConfig(), beside: !!docPage(project) });
export const spaces = () => createPages({ L }).spaces(jiraConfig());

const failed = (c, what, e) => { say(c, "em", L("crew.atlassian_failed", { w: what, e: short(e.message, 200) }), Date.now()); };
const using = (c) => (c.jira ? keyOf(c.project) : "");

// ---- Jira ----
export async function openTickets(c) {
  const key = using(c);
  if (!key) return null;
  const r = await jiraCached(jiraConfig(), "/rest/api/3/search/jql", 60_000, { jql: `project = "${key}" AND statusCategory != Done ORDER BY rank ASC`, maxResults: 80, fields: ["summary", "status", "issuetype"] }).catch((e) => { failed(c, "Jira", e); return null; });
  return { key, open: (r?.issues || []).filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0)).map((i) => ({ key: i.key, summary: short(i.fields?.summary, 160), status: i.fields?.status?.name || "" })) };
}
// A ticket for each story that has none. `kept` saves after each one, so none is made twice.
export async function makeTickets(c, kept) {
  const key = using(c);
  if (!key) return;
  for (const s of c.stories) {
    // One of another project's, or that doesn't exist, is not this story's.
    if (s.jira && !s.known) { if (s.jira.startsWith(key + "-") && await jiraApi.issueStatus(jiraConfig(), s.jira).then(() => true, () => false)) s.known = true; else s.jira = ""; }
    if (s.jira || ["done", "dropped"].includes(s.state)) continue;
    const text = [s.detail, s.criteria.length && `${L("crew.criteria")}:\n${s.criteria.map((x) => "- " + x).join("\n")}`].filter(Boolean).join("\n\n");
    try { s.jira = (await jiraApi.create(jiraConfig(), key, { summary: short(s.title, 250), description: text })).key; s.known = true; kept(); }
    catch (e) { failed(c, "Jira", e); return; }
  }
}
// Without a workflow in the team's document the panel moves no ticket by itself. This team was told to: it goes where the
// board has a single place for it, and stays if there are several.
async function moveTo(c, key, category) {
  const cfg = jiraConfig(), list = ((await jira(cfg, "GET", `/rest/api/3/issue/${key}/transitions`)).transitions || []).filter((t) => t.to?.statusCategory?.key === category);
  if (list.length === 1) await jira(cfg, "POST", `/rest/api/3/issue/${key}/transitions`, { transition: { id: list[0].id } });
}
export async function started(c, s) {
  if (!using(c) || !s.jira) return;
  try { if (teamFlow(c.project)) await jiraApi.start(jiraConfig(), s.jira); else if ((await jiraApi.issueStatus(jiraConfig(), s.jira)).category === "new") await moveTo(c, s.jira, "indeterminate"); }
  catch (e) { failed(c, s.jira, e); }
}
export async function merged(c, s) {
  if (!using(c) || !s.jira) return;
  try {
    if (teamFlow(c.project)) await jiraMerged(c.project, s.jira); else await moveTo(c, s.jira, "done");
    const text = [s.summary, s.tested && `QA: ${s.tested}`, s.pr?.url].filter(Boolean).join("\n\n");
    await jira(jiraConfig(), "POST", `/rest/api/3/issue/${s.jira}/comment`, { body: { type: "doc", version: 1, content: text.split("\n\n").map((t) => ({ type: "paragraph", content: [{ type: "text", text: clip(t, 3000) }] })) } });
  } catch (e) { failed(c, s.jira, e); }
}
// The sprint on the project's board, when nobody has one running there: someone else's is not touched.
export async function openSprint(c, s, keys) {
  const key = using(c), cfg = jiraConfig();
  if (!key || !keys.length) return;
  try {
    const boards = (await jira(cfg, "GET", `/rest/agile/1.0/board?projectKeyOrId=${key}`)).values || [], board = boards.find((b) => b.type === "scrum") || boards.find((b) => b.type === "simple");
    if (!board) return;
    const live = await jira(cfg, "GET", `/rest/agile/1.0/board/${board.id}/sprint?state=active`).catch(() => null);
    if (!live || live.values?.length) return; // no sprints on this board, or one already running
    const now = new Date();
    const made = await jira(cfg, "POST", "/rest/agile/1.0/sprint", { name: short(`${L("crew.sprint_name", { n: s.n })} · ${c.project}`, 30), originBoardId: board.id, goal: s.goal });
    s.jiraSprint = made.id;
    await jira(cfg, "POST", `/rest/agile/1.0/sprint/${made.id}/issue`, { issues: keys.slice(0, 50) });
    await jira(cfg, "POST", `/rest/agile/1.0/sprint/${made.id}`, { state: "active", startDate: now.toISOString(), endDate: new Date(now.getTime() + 7 * 86_400_000).toISOString() });
  } catch (e) { failed(c, "Jira", e); }
}
export async function closeSprint(c, s) {
  if (!s.jiraSprint || !using(c)) return;
  try { await jira(jiraConfig(), "POST", `/rest/agile/1.0/sprint/${s.jiraSprint}`, { state: "closed" }); } catch (e) { failed(c, "Jira", e); }
}
export async function ticketStates(list) {
  const cfg = jiraConfig();
  return cfg ? Object.fromEntries((await Promise.all([...new Set(list.filter(Boolean))].slice(0, 60).map((k) => jiraApi.issueStatus(cfg, k).then((s) => [k, { status: s.name, done: s.category === "done", url: `https://${cfg.site}/browse/${k}` }], () => null)))).filter(Boolean)) : {};
}

// ---- Confluence: a page about the team's work, brought up to date after each sprint, and one with each run's summary ----
async function wiki(method, path, body) {
  const cfg = jiraConfig();
  const r = await fetch(`https://${cfg.site}${path}`, {
    method, signal: AbortSignal.timeout(20_000), body: body && JSON.stringify(body),
    headers: { Accept: "application/json", Authorization: "Basic " + Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64"), ...(body && { "Content-Type": "application/json" }) },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Confluence ${r.status}: ${(Array.isArray(j.errors) ? j.errors : []).map((e) => e.title || e.detail).filter(Boolean).join(" ") || j.message || ""}`);
  return j;
}
async function place(c) {
  const id = docPage(c.project);
  if (id) { const p = await wiki("GET", `/wiki/api/v2/pages/${id}`); return { spaceId: p.spaceId, parentId: id }; }
  return c.space ? { spaceId: c.space } : null;
}
const urlOf = (p) => { const base = `https://${jiraConfig().site}/wiki`; return p._links?.webui ? base + p._links.webui : `${base}/pages/viewpage.action?pageId=${p.id}`; };
async function write(c, id, title, value, parentId = "") {
  const body = { representation: "storage", value }, old = c.pages.find((p) => p.key === id);
  if (old) {
    const now = await wiki("GET", `/wiki/api/v2/pages/${old.id}`).catch((e) => { if (/^Confluence 404/.test(e.message)) return null; throw e; }); // deleted: another; no network: the next time
    // Someone else has written on it since: theirs stays, and the team goes on in another page.
    if (now && now.status === "current" && now.version?.number === old.version) {
      const p = await wiki("PUT", `/wiki/api/v2/pages/${old.id}`, { id: old.id, status: "current", title: old.title, body, version: { number: old.version + 1, message: "Claude Panel" } });
      return Object.assign(old, { version: p.version?.number || old.version + 1, t: Date.now(), made: false });
    }
    old.key = "";
  }
  const at = await place(c);
  if (!at) return null;
  // Two pages of a space can't share a title.
  const make = (t) => wiki("POST", "/wiki/api/v2/pages", { ...at, ...(parentId && { parentId }), status: "current", title: t, body });
  const p = await make(title).catch((e) => { if (/title/i.test(e.message)) return make(`${title} (${new Date().toISOString().slice(0, 16).replace("T", " ")})`); throw e; });
  const page = { key: id, id: String(p.id), title: p.title || title, url: urlOf(p), version: p.version?.number || 1, t: Date.now(), made: true };
  c.pages.push(page);
  return page;
}
function words(project) {
  const t = (key, vars) => tr(publishLang(project) || uiLang, key, vars), site = jiraConfig()?.site;
  return { t, ctx: {
    T: { kept: t("crew.doc_kept"), decisions: t("crew.doc_decisions"), what: t("crew.doc_what"), who: t("crew.doc_who"), why: t("crew.doc_why"), sprints: t("crew.doc_sprints"), sprint: t("crew.doc_sprint"), goal: t("crew.doc_goal"), stories: t("crew.doc_stories"), deploy: t("crew.doc_deploy"), yes: t("crew.doc_yes"), failed: t("crew.doc_failed"), closed: t("crew.doc_closed"), ticket: t("crew.doc_ticket"), tested: t("crew.doc_tested"), blocked: t("crew.doc_blocked"), needs: t("crew.doc_needs"), none: t("crew.doc_none") },
    roles: { pm: t("crew.doc_pm"), em: "EM", dev: "DEV", qa: "QA" }, ticket: (k) => (k && site ? `<a href="https://${site}/browse/${k}">${k}</a>` : ""),
  } };
}
export async function writeDocs(c, { end = false } = {}) {
  if (!c.docs || !jiraConfig() || !c.product) return;
  const { t, ctx } = words(c.project);
  try {
    const team = await write(c, "team", t("crew.doc_title", { p: c.project }), teamPage(c, ctx));
    if (team && end) { const r = report(c), day = new Date().toISOString().slice(0, 10); await write(c, `run-${r.n}`, t("crew.doc_report", { p: c.project, d: day, n: r.n }), reportPage(r, ctx), team.id); }
  } catch (e) { failed(c, "Confluence", e); }
}
