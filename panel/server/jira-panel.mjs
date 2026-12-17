// Jira of a project: list, create, start, move, overview and triage (see ../jira.mjs and ../triage.mjs).
import { AFTER_MERGE, flowSteps, kindOf } from "../flow.mjs";
import { JIRA_ISSUE_RE, cleanEpics, projectScope } from "../jira.mjs";
import { createTriage } from "../triage.mjs";
import { TRIAGE_DIR, panelConfig } from "./config.mjs";
import { projectRepos } from "./github.mjs";
import { L } from "./i18n.mjs";
import { JIRA_CONFIG, JIRA_LINKS_FILE, jira, jiraApi, jiraCache, jiraCached, jiraConfig, jiraLinks } from "./jira-core.mjs";
import { projectContext } from "./project-context.mjs";
import { qaByPrs } from "./qa-panel.mjs";
import { boardFor, docEpics, projectTeams, team, teamFlow } from "./teams.mjs";
import { writeJSON } from "./util.mjs";

export const triage = createTriage({ jira: jiraApi, dir: TRIAGE_DIR, L });

const issueRow = (cfg, i) => ({
  key: i.key,
  summary: i.fields?.summary || "",
  status: i.fields?.status?.name || "?",
  category: i.fields?.status?.statusCategory?.key || "new", // new | indeterminate | done
  priority: i.fields?.priority?.name || "",
  type: i.fields?.issuetype?.name || "",
  assignee: i.fields?.assignee?.displayName || "",
  url: `https://${cfg.site}/browse/${i.key}`,
});

// Everything the right-hand Jira box needs for one panel project.
// Text for a JQL string literal: backslashes and quotes escaped, no line breaks.
const jqlText = (s) => String(s).replace(/[\r\n]+/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const JIRA_CAT_ID = { new: 2, indeterminate: 4, done: 3 }; // statusCategory ids: To Do, In Progress, Done (same on every site and language)
// Filters on top of the list: text (summary, description, comments, or an issue key), an epic, and a status category.
export function jiraFilters({ q = "", epic = "", cat = "" } = {}) {
  const out = [];
  const raw = String(q).trim().slice(0, 100);
  // `text ~` is a Lucene search: + - & | ! ( ) { } [ ] ^ ~ * ? \ : " would be operators (and "UM-12" a syntax error).
  const words = raw.replace(/[+\-&|!(){}[\]^~*?\\:"/]+/g, " ").replace(/\s+/g, " ").trim();
  const key = raw.toUpperCase();
  if (JIRA_ISSUE_RE.test(key)) out.push(`(key = "${key}"` + (words ? ` OR text ~ "${jqlText(words)}"` : "") + ")");
  else if (words) out.push(`text ~ "${jqlText(words)}"`);
  if (JIRA_ISSUE_RE.test(epic)) out.push(`parent = "${epic}"`);
  if (JIRA_CAT_ID[cat]) out.push(`statusCategory = ${JIRA_CAT_ID[cat]}`);
  return out;
}
export async function jiraForProject(projectName, scope, sprint, fresh, filters = {}) {
  const cfg = jiraConfig();
  if (!cfg) return { configured: false, configPath: JIRA_CONFIG };
  if (fresh) jiraCache.clear();
  const key = jiraLinks[projectName];
  if (!key) {
    const list = await jiraCached(cfg, "/rest/api/3/project/search?maxResults=100&orderBy=name", 300_000);
    return { configured: true, site: cfg.site, linked: null, projects: (list.values || []).map((p) => ({ key: p.key, name: p.name })) };
  }
  // A project can show up in several boards (other projects' boards may pull it in through their filter):
  // prefer the one that belongs to this project.
  const boards = await jiraCached(cfg, `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(key)}&maxResults=50`, 600_000).catch(() => ({}));
  const board = boards.values?.find((b) => b.location?.projectKey === key) || boards.values?.[0];
  // Current sprint = the board's active one. openSprints() would also bring the future ones.
  // Scrum and team-managed ("simple") boards can both have sprints; kanban ones answer with an error.
  let active = [];
  if (sprint) {
    const r = board && await jiraCached(cfg, `/rest/agile/1.0/board/${board.id}/sprint?state=active`, 60_000).catch(() => null);
    if (!r) throw new Error(L("common.k_board_no_sprints", { k: key }));
    active = r.values || [];
  }
  const sprintIds = active.map((x) => x.id);
  // The current sprint shows everything in it, closed included; otherwise only what is still open.
  const extra = jiraFilters(filters);
  // Outside the sprint only what is still open, unless a status was picked (Hechas included).
  // With epics in the project's document, only their tickets: the sprint can hold other projects' epics. `epic: "all"`
  // shows the whole Jira project. An epic of another Jira project (the document can list some) brings its own tickets.
  const listed = cleanEpics(docEpics(projectName));
  const away = JIRA_ISSUE_RE.test(filters.epic || "") && !filters.epic.startsWith(key + "-");
  const jql = (away ? `parent = "${filters.epic}"` : projectScope(key, filters.epic ? [] : listed)) + (sprint || JIRA_CAT_ID[filters.cat] ? "" : " AND statusCategory != Done") + (scope === "mine" ? " AND assignee = currentUser()" : "") +
    (sprint ? ` AND sprint in (${sprintIds.join(",")})` : "") + extra.map((x) => " AND " + x).join("") + " ORDER BY statusCategory DESC, rank ASC";
  // For the epic filter: the document's epics (closed or from other Jira projects too), in its order; without them, the
  // Jira project's open ones. No epics → no filter.
  const epicsP = !listed.length ? jiraApi.openEpics(cfg, key).catch(() => [])
    : jiraCached(cfg, "/rest/api/3/search/jql", 300_000, { jql: `key in (${listed.join(", ")})`, maxResults: 100, fields: ["summary"] })
      .then((r) => (r.issues || []).map((i) => ({ key: i.key, summary: i.fields?.summary || "" })).sort((a, b) => listed.indexOf(a.key) - listed.indexOf(b.key)))
      .catch(() => listed.map((k) => ({ key: k, summary: "" })));
  // The groups go in the order of the board's columns: the team's board, else the project's.
  const orderP = jiraApi.order(cfg, away ? filters.epic.replace(/-\d+$/, "") : key, [boardFor(projectName)?.id, board?.id].filter(Boolean)).catch(() => []);
  const found = sprint && !sprintIds.length ? { issues: [] } // no sprint running
    : await jiraCached(cfg, "/rest/api/3/search/jql", 30_000, { jql, maxResults: sprint ? 100 : 50, fields: ["summary", "status", "priority", "issuetype", "assignee"] });
  const base = `https://${cfg.site}/jira/software/projects/${key}`;
  return {
    configured: true, site: cfg.site, linked: key,
    boardUrl: board ? `${base}/boards/${board.id}` : `https://${cfg.site}/browse/${key}`,
    backlogUrl: board && board.type === "scrum" ? `${base}/boards/${board.id}/backlog` : null,
    // Epics (and anything above them) are containers, not work to pick up: leave them out of the list.
    issues: (found.issues || []).filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0)).map((i) => issueRow(cfg, i)),
    epics: await epicsP, fromDoc: listed.length > 0, filtered: extra.length > 0, more: !!found.nextPageToken,
    sprints: active.map((x) => ({ name: x.name, end: x.endDate || null })), order: await orderP,
  };
}

// What the page needs to link a project and to create a ticket: Jira's projects, and the types one of them takes.
export async function jiraProjects() {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("jira.connect_jira_first"));
  const list = await jiraCached(cfg, "/rest/api/3/project/search?maxResults=100&orderBy=name", 300_000);
  return (list.values || []).map((p) => ({ key: p.key, name: p.name }));
}
export async function jiraTypes(projectName) {
  const cfg = jiraConfig(), key = jiraLinks[projectName];
  if (!cfg || !key) throw new Error(L("jira.project_no_linked_jira"));
  return jiraApi.issueTypes(cfg, key);
}

// Creates an issue in the project's linked Jira project, assigned to you; optionally of a type and under an epic.
export async function jiraCreate(projectName, summary, description, { typeId = "", epic = "" } = {}) {
  const cfg = jiraConfig();
  const key = jiraLinks[projectName];
  if (!cfg || !key) throw new Error(L("jira.project_no_linked_jira"));
  return jiraApi.create(cfg, key, { summary, description, typeId, epic });
}

// The workflow the panel follows for a project, for everyone to see: its steps, where it comes from and, when there is
// none for this project, what the panel does instead.
export async function jiraFlow(projectName) {
  const cfg = jiraConfig(), key = cfg ? jiraLinks[projectName] || null : null, flow = teamFlow(projectName), own = projectTeams.get(projectName);
  const doc = own ? { url: own.url, title: own.title, checkedAt: projectContext.status(projectName).checkedAt, section: flow?.title || "" } : panelConfig.teamDoc ? { url: panelConfig.teamDoc, title: team?.url === panelConfig.teamDoc ? team.title : "", checkedAt: team?.url === panelConfig.teamDoc ? team.checkedAt : 0, section: flow?.title || "" } : null;
  if (!key) return { linked: null, doc };
  const on = flow ? await jiraApi.flowFor(cfg, key) : null;
  if (on) return { linked: key, doc, steps: flowSteps(on), missing: on.missing, extra: on.extra };
  const after = (await jiraApi.statuses(cfg, key)).filter((s) => s.category !== "done" && AFTER_MERGE.has(kindOf(s.name))).map((s) => s.name);
  return { linked: key, doc, defined: !!flow, after };
}
// A project with no Jira yet takes the one its document's epics belong to (the most common, if there are several).
export function linkJiraFromDoc(project) {
  if (jiraLinks[project] || !jiraConfig()) return;
  const n = new Map();
  for (const k of docEpics(project)) { const p = k.replace(/-\d+$/, ""); n.set(p, (n.get(p) || 0) + 1); }
  const key = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!key) return;
  jiraLinks[project] = key;
  writeJSON(JIRA_LINKS_FILE, jiraLinks);
}

// Proyecto tab: blockers, epics with progress and QA of the linked Jira project, for QA, product and EMs.
export async function jiraOverview(projectName, fresh) {
  const cfg = jiraConfig();
  if (!cfg) return { configured: false };
  const key = jiraLinks[projectName];
  if (!key) return { configured: true, linked: null };
  if (fresh) jiraCache.clear();
  const [o, repos] = await Promise.all([jiraApi.overview(cfg, key, { docEpics: docEpics(projectName) }), projectRepos(projectName)]);
  return { configured: true, ...o, qa: await qaByPrs(o.qa, repos) };
}

// Assign to me and move to "in progress" (the team's workflow decides which; never backwards).
export async function jiraStart(issueKey) {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("common.jira_not_set_up"));
  const me = await jiraCached(cfg, "/rest/api/3/myself", 3_600_000);
  await jira(cfg, "PUT", `/rest/api/3/issue/${issueKey}/assignee`, { accountId: me.accountId });
  const r = await jiraApi.start(cfg, issueKey);
  jiraCache.clear();
  // Where it goes once its PR is open, for the message that starts Claude's task.
  return { ...r, review: await jiraApi.reviewPlan(cfg, issueKey.replace(/-\d+$/, "")).catch(() => null) };
}

// The statuses an issue can move to from where it is now (Jira workflows decide which).
export async function jiraTransitions(issueKey, project = "") {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("common.jira_not_set_up"));
  // The board's columns order the statuses when the team's workflow doesn't: the team's board, else the Jira project's.
  const key = issueKey.replace(/-\d+$/, "");
  const boards = await jiraCached(cfg, `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(key)}&maxResults=50`, 600_000).catch(() => ({}));
  const own = boards.values?.find((b) => b.location?.projectKey === key) || boards.values?.[0];
  return jiraApi.transitions(cfg, issueKey, [boardFor(project)?.id, own?.id].filter(Boolean));
}
// By its id, or by the status it goes to (`to`: the "Move to …" button, which names the status, not the way there).
export async function jiraTransition(issueKey, id, to = "", project = "") {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("common.jira_not_set_up"));
  const list = await jiraTransitions(issueKey, project);
  const t = id ? list.find((x) => x.id === id) : list.find((x) => x.to === to && !x.skips?.length) || list.find((x) => x.to === to);
  if (!t) throw new Error(L("jira.status_change_no_longer_available"));
  await jira(cfg, "POST", `/rest/api/3/issue/${issueKey}/transitions`, { transition: { id: t.id } });
  jiraCache.clear();
  return { status: t.to, category: t.category };
}
