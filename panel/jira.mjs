// Jira Cloud through its REST API with the person's own API token (never an MCP): the request helper with its
// short cache, issue creation, and the project overview (blockers, epics, QA) that the Proyecto tab
// shows to QA, product and engineering managers. Kept apart from server.mjs so it can be tested with a fake fetch.

import { sourceL } from "./i18n/index.mjs";
import { AFTER_MERGE, kindOf, matchFlow, mergedState, nextStatus, reviewState, skipped, startState, stateIndex, stateOf, statusIn, statusOrder, testedState } from "./flow.mjs";

export const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;
export const JIRA_ISSUE_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
// Status names that look like QA, testing or review, in Spanish and English ("QA", "In Review", "Testing",
// "En revisión", "Pruebas", "Validación", "UAT"…). Only statuses that are not done count.
// The statuses a ticket can be for QA from, as the team defines it (its PRs decide: readiness.mjs readyForQa).
export const FOR_QA = new Set(["review", "ready"]);
export const QA_STATUS_RE = /(^|[^a-z])(qa|q\.a\.|uat|test|tests|testing|tested|review|reviewing|revisi[oó]n|revisar|pruebas?|probando|probar|verif\w*|validaci[oó]n|validation|validar|validating)([^a-z]|$)/i;
const TTL = 60_000; // overview searches: one minute, like the rest of the tab
const RECENT_DAYS = 14; // "recently done" for QA
const SOON_DAYS = 14; // an epic due within this many days with less than half done is at risk
const MAX_CHILD_PAGES = 20; // epic children: 100 per page

const short = (s, n) => (s = String(s ?? "").replace(/\s+/g, " ").trim()).length > n ? s.slice(0, n - 1) + "…" : s;
const day = (d) => (d ? String(d).slice(0, 10) : null);

// What a project covers in Jira: the tickets of the epics its shared document lists (from any Jira project), since a Jira
// project can hold several projects' epics in one sprint. With no epics listed, the whole Jira project.
export const cleanEpics = (epics = []) => [...new Set(epics)].filter((k) => JIRA_ISSUE_RE.test(k)).slice(0, 100);
export const projectScope = (key, epics) => { const list = cleanEpics(epics); return list.length ? `parent in (${list.join(", ")})` : `project = "${key}"`; };

export function createJira({ L = sourceL, configPath = "jira.json", fetchImpl = (...a) => fetch(...a), now = () => Date.now(), teamFlow = () => null } = {}) {
  const cache = new Map(); // apiPath + body -> { t, data }

  async function request(cfg, method, apiPath, body) {
    const r = await fetchImpl(`https://${cfg.site}${apiPath}`, {
      method,
      headers: {
        Authorization: "Basic " + Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64"),
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    if (r.status === 401) throw new Error(L("jira.jira_rejects_token_check_email") + configPath);
    const text = await r.text();
    const j = text ? JSON.parse(text) : {};
    if (!r.ok) throw new Error(`Jira ${r.status}: ` + short([...(j.errorMessages || []), ...Object.values(j.errors || {})].join(" ") || text, 200));
    return j;
  }

  async function cached(cfg, apiPath, ttl, body) {
    const k = apiPath + (body ? JSON.stringify(body) : "");
    const hit = cache.get(k);
    if (hit && now() - hit.t < ttl) return hit.data;
    const data = await request(cfg, body ? "POST" : "GET", apiPath, body);
    cache.set(k, { t: now(), data });
    return data;
  }
  const search = (cfg, body, ttl = TTL) => cached(cfg, "/rest/api/3/search/jql", ttl, body);

  // Open epics: the same search as the Jira tab's epic filter, so both share the cache.
  const openEpicsQuery = (key) => ({ jql: `project = "${key}" AND issuetype = Epic AND statusCategory != Done ORDER BY rank ASC`, maxResults: 50, fields: ["summary"] });
  async function openEpics(cfg, key) {
    const r = await search(cfg, openEpicsQuery(key), 300_000);
    return (r.issues || []).map((i) => ({ key: i.key, summary: i.fields?.summary || "" }));
  }

  // Types people create by hand: not sub-tasks and not epics or anything above them.
  async function issueTypes(cfg, key) {
    const types = await cached(cfg, `/rest/api/3/issue/createmeta/${encodeURIComponent(key)}/issuetypes`, 600_000);
    const list = types.issueTypes || types.values || [];
    return list.filter((t) => !t.subtask && !(t.hierarchyLevel > 0)).map((t) => ({ id: String(t.id), name: t.name }));
  }

  // Creates an issue assigned to you. Without a type: Task (Tarea), or the project's first standard type.
  // With an epic: it becomes its parent (it must be one of the project's open epics).
  async function create(cfg, key, { summary, description = "", typeId = "", epic = "" }) {
    if (!JIRA_KEY_RE.test(key)) throw new Error(L("jira.invalid_jira_project_key"));
    const types = await cached(cfg, `/rest/api/3/issue/createmeta/${encodeURIComponent(key)}/issuetypes`, 600_000);
    const list = types.issueTypes || types.values || [];
    let type;
    if (typeId) {
      type = list.find((t) => String(t.id) === typeId && !t.subtask && !(t.hierarchyLevel > 0));
      if (!type) throw new Error(L("jira.issue_type_cant_created_k", { k: key }));
    } else type = list.find((t) => !t.subtask && /^(task|tarea)$/i.test(t.name)) || list.find((t) => !t.subtask && t.hierarchyLevel === 0) || list.find((t) => !t.subtask);
    if (!type) throw new Error(L("jira.no_issue_type_create") + key);
    if (epic && !(await openEpics(cfg, key)).some((e) => e.key === epic)) throw new Error(L("jira.x_not_open_epic_k", { x: epic, k: key }));
    const me = await cached(cfg, "/rest/api/3/myself", 3_600_000);
    const fields = { project: { key }, summary, issuetype: { id: type.id }, assignee: { accountId: me.accountId } };
    if (description) fields.description = { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: description }] }] };
    if (epic) fields.parent = { key: epic };
    const made = await request(cfg, "POST", "/rest/api/3/issue", { fields });
    cache.clear();
    return { key: made.key, url: `https://${cfg.site}/browse/${made.key}` };
  }

  // ---------- the team's workflow (flow.mjs) over a project's own statuses ----------

  async function statuses(cfg, key) {
    const st = await cached(cfg, `/rest/api/3/project/${encodeURIComponent(key)}/statuses`, 600_000);
    const out = new Map();
    for (const t of Array.isArray(st) ? st : []) for (const s of t.statuses || []) out.set(String(s.id), { id: String(s.id), name: s.name || "", en: s.untranslatedName || "", category: s.statusCategory?.key || "new" });
    return [...out.values()];
  }
  // The team's workflow if this project follows it, else null.
  const flowFor = async (cfg, key) => (teamFlow(key) ? matchFlow(teamFlow(key), await statuses(cfg, key)) : null);

  // The project's status names as its board shows them, left to right. `boardIds`: the first one that has this project's
  // statuses gives the order (the team's board may belong to another project); without any, the workflow or the categories do.
  async function order(cfg, key, boardIds = []) {
    const all = await statuses(cfg, key);
    let columns = [];
    for (const id of boardIds) {
      const conf = await cached(cfg, `/rest/agile/1.0/board/${encodeURIComponent(id)}/configuration`, 600_000).catch(() => null);
      columns = (conf?.columnConfig?.columns || []).flatMap((c) => (c.statuses || []).map((s) => String(s.id)));
      if (all.some((s) => columns.includes(s.id))) break;
    }
    return statusOrder(all, columns, await flowFor(cfg, key).catch(() => null));
  }

  const projectOf = (issueKey) => String(issueKey).replace(/-\d+$/, "");
  async function issueStatus(cfg, issueKey) {
    const i = await request(cfg, "GET", `/rest/api/3/issue/${issueKey}?fields=status`);
    return { name: i.fields?.status?.name || "", category: i.fields?.status?.statusCategory?.key || "new" };
  }
  const transitionsOf = async (cfg, issueKey) => (await request(cfg, "GET", `/rest/api/3/issue/${issueKey}/transitions`)).transitions || [];
  async function go(cfg, issueKey, t) {
    await request(cfg, "POST", `/rest/api/3/issue/${issueKey}/transitions`, { transition: { id: t.id } });
    cache.clear();
    return t.to?.name || t.name;
  }
  const toState = (list, s) => list.find((t) => (s.id && String(t.to?.id) === s.id) || stateIndex({ states: [s] }, t.to?.name) === 0);

  // Someone starts an issue: to the workflow's "in progress", never backwards. Without a workflow, only from "to do",
  // and not to a later status that Jira also counts as in progress (review, QA…) when there is a plainer one.
  async function start(cfg, issueKey) {
    const [cur, flow, list] = await Promise.all([issueStatus(cfg, issueKey), flowFor(cfg, projectOf(issueKey)).catch(() => null), transitionsOf(cfg, issueKey)]);
    const target = flow && startState(flow), at = flow ? stateIndex(flow, cur.name) : -1;
    let t = null;
    if (target && at >= 0) t = at < stateIndex(flow, target.name) ? toState(list, target) : null;
    else if (cur.category === "new") {
      const open = list.filter((x) => x.to?.statusCategory?.key === "indeterminate");
      t = open.find((x) => kindOf(x.to?.name) === "progress") || open.find((x) => !kindOf(x.to?.name)) || open[0];
    }
    return { status: t ? await go(cfg, issueKey, t) : null };
  }

  // Where a ticket goes when Claude opens its PR, and who takes it there: the team's workflow says it. Without one, the
  // project's own review status, moved by the panel. `to` is null when there is no such status: it stays until the merge.
  async function reviewPlan(cfg, key) {
    const all = await statuses(cfg, key), flow = teamFlow(key) ? matchFlow(teamFlow(key), all) : null;
    const target = reviewState(flow ? flow.states.filter((s) => s.id) : all.filter((s) => s.category === "indeterminate").map((s) => ({ ...s, kind: kindOf(s.name) })));
    return { flow, target, plan: target ? { to: target.name, by: flow ? target.by || "jira" : "panel", who: target.who || "" } : { to: null, by: "", who: "" } };
  }
  // Its PR was opened: moves the ticket as planned, never backwards nor over a status. Says where it was and where it is.
  async function reviewed(cfg, issueKey) {
    const [cur, { flow, target, plan }] = await Promise.all([issueStatus(cfg, issueKey), reviewPlan(cfg, projectOf(issueKey))]);
    const stay = (note = "") => ({ from: cur.name, status: cur.name, moved: false, plan, note });
    if (!target || cur.category === "done" || stateIndex({ states: [target] }, cur.name) === 0) return stay();
    if (flow) {
      const at = stateIndex(flow, cur.name);
      if (at < 0) return stay(L("jira.k_stays_s_which_not", { k: issueKey, s: cur.name }));
      if (at >= stateIndex(flow, target.name)) return stay();
      if (plan.by !== "panel") return stay();
      const over = skipped(flow, cur.name, target.name);
      if (over.length) return stay(L("jira.k_stays_s_moving_t", { k: issueKey, s: cur.name, t: target.name, x: over.join(", ") }));
    } else if (cur.category !== "indeterminate" || !["progress", ""].includes(kindOf(cur.name))) return stay();
    const t = toState(await transitionsOf(cfg, issueKey), target);
    if (!t) return stay(L("jira.k_stays_s_jira_doesnt", { k: issueKey, s: cur.name, t: target.name }));
    return { from: cur.name, status: await go(cfg, issueKey, t), moved: true, plan, note: "" };
  }

  // Its PR was merged. With the team's workflow: the status that follows the merge, moved by the panel only when the
  // document says the panel moves it (Jira's automations usually do). Without one: "done", unless the project has statuses
  // between the merge and the end (QA, deploy…), where finishing it would skip them. `note` says why it stayed.
  async function merged(cfg, issueKey) {
    const key = projectOf(issueKey);
    const [cur, all] = await Promise.all([issueStatus(cfg, issueKey), statuses(cfg, key)]);
    if (cur.category === "done") return { status: null };
    const flow = teamFlow(key) ? matchFlow(teamFlow(key), all) : null, target = flow && mergedState(flow);
    if (target) {
      const at = stateIndex(flow, cur.name);
      if (at >= stateIndex(flow, target.name)) return { status: null };
      if (at < 0) return { status: null, note: L("jira.k_stays_s_which_not", { k: issueKey, s: cur.name }) };
      if (target.by !== "panel") return { status: null, note: target.by === "person"
        ? L("jira.k_stays_s_q_moves", { k: issueKey, s: cur.name, t: target.name, q: target.who })
        : L("jira.k_stays_s_jira_moves", { k: issueKey, s: cur.name, t: target.name }) };
      const t = toState(await transitionsOf(cfg, issueKey), target);
      if (!t) return { status: null, note: L("jira.k_stays_s_jira_doesnt", { k: issueKey, s: cur.name, t: target.name }) };
      return { status: await go(cfg, issueKey, t) };
    }
    const between = all.filter((s) => s.category !== "done" && AFTER_MERGE.has(kindOf(s.name)));
    if (between.length) return { status: null, note: L("jira.k_stays_s_project_statuses", { k: issueKey, s: cur.name, x: between.slice(0, 3).map((s) => s.name).join(", ") }) };
    const t = (await transitionsOf(cfg, issueKey)).find((x) => x.to?.statusCategory?.key === "done");
    return { status: t ? await go(cfg, issueKey, t) : null };
  }

  // Where a ticket goes when QA is done, with the project's own status names. `plan`: parseQaPlan (flow.mjs), or null.
  // ok / fail: { to }, { unknown } when this Jira has no such status, or null when nothing says it.
  async function qaPlan(cfg, key, plan) {
    const all = await statuses(cfg, key), flow = teamFlow(key) ? matchFlow(teamFlow(key), all) : null;
    const of = (text) => { if (!text) return null; const to = statusIn(text, all.map((s) => s.name)); return to ? { to } : { unknown: text.split(/[.;,(]/)[0].trim().slice(0, 60) }; };
    const next = flow && testedState(flow);
    return { title: plan?.title || "", steps: plan?.steps || [], fail: of(plan?.fail), ok: of(plan?.ok) || (next ? { to: next.name, by: next.by || "jira", who: next.who || "" } : null) };
  }
  // The person says how the test went: moves the ticket there. A ticket still in "Ready for QA" goes through "In QA" on
  // its way (that is what was just done); any other status in between is not skipped: it stays, and `note` says why.
  async function tested(cfg, issueKey, to) {
    const [cur, flow] = await Promise.all([issueStatus(cfg, issueKey), flowFor(cfg, projectOf(issueKey))]);
    const stay = (note = "") => ({ from: cur.name, status: cur.name, moved: false, note });
    if (stateIndex({ states: [{ name: to }] }, cur.name) === 0) return stay();
    const over = flow ? skipped(flow, cur.name, to).map((n) => stateOf(flow, n)) : [];
    if (over.some((s) => s.kind !== "qa")) return stay(L("jira.k_stays_s_moving_t", { k: issueKey, s: cur.name, t: to, x: over.map((s) => s.name).join(", ") }));
    let at = cur.name;
    for (const s of [...over, { name: to }]) {
      const t = toState(await transitionsOf(cfg, issueKey), s);
      if (!t) return { ...stay(L("jira.k_stays_s_jira_doesnt", { k: issueKey, s: at, t: s.name })), status: at };
      at = await go(cfg, issueKey, t);
    }
    return { from: cur.name, status: at, moved: true, note: "" };
  }

  // Where an issue can go from here, with what the team's workflow says of each status and what the move would skip.
  // `next`: the one that goes to the status right after this one, by the team's workflow or else the board's columns
  // (`boardIds`, as in order()). The "Move to …" button; a done ticket has none.
  async function transitions(cfg, issueKey, boardIds = []) {
    const key = projectOf(issueKey);
    const [raw, flow, cur] = await Promise.all([transitionsOf(cfg, issueKey), flowFor(cfg, key).catch(() => null), issueStatus(cfg, issueKey)]);
    let list = raw.map((t) => ({ id: String(t.id), name: t.name, to: t.to?.name || t.name, category: t.to?.statusCategory?.key || "new" }));
    if (flow) list = list.map((t) => { const s = stateOf(flow, t.to); return { ...t, meaning: s?.meaning || "", checks: s?.checks || [], skips: skipped(flow, cur.name, t.to) }; });
    const tos = list.map((t) => t.to).filter((n) => n !== cur.name);
    let to = cur.category === "done" ? null : flow && stateIndex(flow, cur.name) >= 0 ? nextStatus(flow.states.filter((s) => s.id).map((s) => s.name), cur.name, tos) : null;
    if (!to && cur.category !== "done") to = nextStatus(await order(cfg, key, boardIds).catch(() => []), cur.name, tos);
    const next = list.find((t) => t.to === to && !t.skips?.length) || list.find((t) => t.to === to);
    return list.map((t) => (t === next ? { ...t, next: true } : t));
  }

  // ---------- project overview: blockers, epics with progress, QA ----------

  const row = (cfg, i) => ({
    key: i.key,
    summary: i.fields?.summary || "",
    status: i.fields?.status?.name || "?",
    category: i.fields?.status?.statusCategory?.key || "new",
    type: i.fields?.issuetype?.name || "",
    assignee: i.fields?.assignee?.displayName || "",
    url: `https://${cfg.site}/browse/${i.key}`,
  });

  // Flagged and "Target end" are custom fields whose ids change per site: found once a day by their JQL name / type.
  async function fieldIds(cfg) {
    const all = await cached(cfg, "/rest/api/3/field", 86_400_000).catch(() => []);
    const list = Array.isArray(all) ? all : [];
    const flag = list.find((f) => (f.clauseNames || []).some((c) => /^flagged$/i.test(c)))?.id || null;
    const target = list.find((f) => /jpo-custom-field-baseline-end$/.test(f.schema?.custom || ""))?.id || null;
    return { flag, target };
  }

  // Flagged (Impediment) or "is blocked by" an unresolved issue. One search, with the changelog for "since when".
  async function blockers(cfg, scope, ids) {
    const fields = ["summary", "status", "issuetype", "assignee", "issuelinks", "created", ...(ids.flag ? [ids.flag] : [])];
    const q = (jql) => search(cfg, { jql, maxResults: 50, fields, expand: "changelog" });
    const base = `${scope} AND statusCategory != Done`;
    // A site without the "Blocks" link type rejects issueLinkType: then only flags count.
    const r = await q(`${base} AND (flagged is not EMPTY OR issueLinkType = "is blocked by") ORDER BY updated DESC`)
      .catch(() => q(`${base} AND flagged is not EMPTY ORDER BY updated DESC`));
    const out = [];
    for (const i of r.issues || []) {
      const f = i.fields || {};
      const by = (f.issuelinks || []).filter((l) => l.inwardIssue && /is blocked by|bloquead/i.test(l.type?.inward || "") && l.inwardIssue.fields?.status?.statusCategory?.key !== "done")
        .map((l) => ({ key: l.inwardIssue.key, summary: l.inwardIssue.fields?.summary || "", status: l.inwardIssue.fields?.status?.name || "", url: `https://${cfg.site}/browse/${l.inwardIssue.key}` }));
      // Without the Flagged field's id, an issue the search found and no open blocker explains is flagged.
      const flagged = ids.flag ? (Array.isArray(f[ids.flag]) ? f[ids.flag].length > 0 : !!f[ids.flag]) : !by.length;
      if (!flagged && !by.length) continue; // only blocked by issues that are already done
      // Since: when the flag was last set, or the oldest of the open blocking links was added.
      const hist = [...(i.changelog?.histories || [])].sort((a, b) => String(a.created).localeCompare(String(b.created)));
      let flagAt = null; const linkAt = {};
      for (const h of hist) for (const it of h.items || []) {
        if (flagged && (it.fieldId === ids.flag || /^flagged$/i.test(it.field || "")) && it.toString) flagAt = h.created;
        if (it.field === "Link" && it.to && it.toString) linkAt[it.to] = h.created;
      }
      const times = [flagAt, ...by.map((b) => linkAt[b.key])].filter(Boolean).sort();
      out.push({ ...row(cfg, i), flagged, by, since: times[0] || null });
    }
    out.sort((a, b) => String(a.since || "9").localeCompare(String(b.since || "9"))); // the longest blocked first
    return out;
  }

  // Epics with progress: their children in one search (paged), counted here. `docEpics`: the ones the project's shared
  // document lists, the only ones when there are any (from any Jira project, closed ones too, in the document's order).
  // Without them, the Jira project's open epics.
  async function epics(cfg, key, ids, docEpics = []) {
    const fields = ["summary", "status", "duedate", ...(ids.target ? [ids.target] : [])];
    let list;
    if (docEpics.length) {
      const d = await search(cfg, { jql: `key in (${docEpics.join(", ")})`, maxResults: 100, fields });
      const by = new Map((d.issues || []).map((i) => [i.key, i]));
      list = docEpics.map((k) => by.get(k)).filter(Boolean);
    } else {
      const r = await search(cfg, { jql: `project = "${key}" AND issuetype = Epic AND statusCategory != Done ORDER BY rank ASC`, maxResults: 50, fields });
      list = (r.issues || []).filter((i) => JIRA_ISSUE_RE.test(i.key));
    }
    const count = Object.fromEntries(list.map((i) => [i.key, { done: 0, total: 0 }]));
    if (list.length) {
      let token;
      for (let page = 0; page < MAX_CHILD_PAGES; page++) {
        const c = await search(cfg, { jql: `parent in (${list.map((i) => i.key).join(", ")})`, maxResults: 100, fields: ["parent", "status"], ...(token && { nextPageToken: token }) });
        for (const i of c.issues || []) {
          const n = count[i.fields?.parent?.key];
          if (!n) continue;
          n.total++;
          if (i.fields?.status?.statusCategory?.key === "done") n.done++;
        }
        token = c.nextPageToken;
        if (!token || c.isLast) break;
      }
    }
    const today = new Date(now()); today.setHours(0, 0, 0, 0);
    return list.map((i) => {
      const f = i.fields || {}, { done, total } = count[i.key];
      const due = day(f.duedate) || (ids.target ? day(f[ids.target]) : null);
      const days = due ? Math.round((new Date(due + "T00:00:00") - today) / 86_400_000) : null;
      const pct = total ? done / total : 0;
      // late: due date gone and not finished; risk: due soon with less than half done.
      const warn = days == null || f.status?.statusCategory?.key === "done" ? "" : days < 0 ? "late" : days <= SOON_DAYS && pct < 0.5 ? "risk" : "";
      return { ...row(cfg, i), done, total, due, dueKind: f.duedate ? "due" : due ? "target" : "", days, warn };
    });
  }

  // For QA, as the team defines it: the tickets in "Ready for QA" or "In code review" (the server then keeps those whose
  // PRs allow it, readiness.mjs readyForQa), and what was done lately. One search.
  // `keys`: the linked Jira project and any other the document's epics belong to, each with its own statuses.
  async function qa(cfg, keys, scope) {
    const seen = new Map();
    let mine = null;
    for (const [n, key] of keys.entries()) {
      let st;
      try { st = await statuses(cfg, key); } catch (e) { if (!n) throw e; continue; }
      const flow = teamFlow(key) ? matchFlow(teamFlow(key), st) : null;
      // With the team's workflow its own statuses, else the name says it: code review or ready for QA.
      const of = flow?.states.filter((s) => s.id && s.category !== "done" && FOR_QA.has(s.kind));
      if (!n) mine = of || null;
      for (const s of of || st) if (/^\d{1,12}$/.test(s.id) && (of || (s.category !== "done" && FOR_QA.has(kindOf(s.name))))) seen.set(s.id, s.name);
    }
    const ids = [...seen.keys()];
    const recent = `(statusCategory = Done AND statusCategoryChangedDate >= -${RECENT_DAYS}d)`;
    const jql = `${scope} AND ` + (ids.length ? `(status in (${ids.join(", ")}) OR ${recent})` : recent) + " ORDER BY updated DESC";
    const r = await search(cfg, { jql, maxResults: 100, fields: ["summary", "status", "issuetype", "assignee", "updated", "statuscategorychangedate"], ...(mine && { expand: "changelog" }) });
    const all = (r.issues || []).filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0));
    // Several statuses share Jira's "in progress" category: with the workflow, since when it is in this very one.
    const moved = (i) => (i.changelog?.histories || []).filter((h) => (h.items || []).some((it) => it.field === "status")).map((h) => h.created).sort((a, b) => Date.parse(a) - Date.parse(b)).pop();
    const pick = (i) => ({ ...row(cfg, i), since: (mine && moved(i)) || i.fields?.statuscategorychangedate || i.fields?.updated || null });
    return {
      statuses: [...new Set(seen.values())],
      ...(mine && { groups: mine.map((s) => ({ status: s.name, kind: s.kind, meaning: s.meaning })) }),
      issues: all.filter((i) => i.fields?.status?.statusCategory?.key !== "done").map(pick),
      done: all.filter((i) => i.fields?.status?.statusCategory?.key === "done").map(pick)
        .sort((a, b) => String(b.since).localeCompare(String(a.since))).slice(0, 20),
      recentDays: RECENT_DAYS,
    };
  }

  // Every section on its own: one that fails shows its error and the others still load.
  async function overview(cfg, key, { docEpics = [] } = {}) {
    if (!JIRA_KEY_RE.test(key)) throw new Error(L("jira.invalid_jira_project_key"));
    const ids = await fieldIds(cfg);
    const part = (p) => p.then((data) => ({ data }), (e) => ({ error: short(e.message, 300) }));
    docEpics = cleanEpics(docEpics);
    // The blockers and QA are the project's too: its epics' tickets, with the statuses of every Jira project they are in.
    const away = docEpics.filter((k) => projectOf(k) !== key), scope = projectScope(key, docEpics);
    const [b, e, q, t] = await Promise.all([part(blockers(cfg, scope, ids)), part(epics(cfg, key, ids, docEpics)), part(qa(cfg, [key, ...new Set(away.map(projectOf))], scope)), part(issueTypes(cfg, key))]);
    return {
      linked: key, site: cfg.site, projectUrl: `https://${cfg.site}/browse/${key}`,
      blocked: b.error ? { error: b.error, issues: [] } : { issues: b.data },
      epics: e.error ? { error: e.error, items: [] } : { items: e.data, ...(docEpics.length && { fromDoc: true }) },
      qa: q.error ? { error: q.error, statuses: [], issues: [], done: [] } : q.data,
      create: { types: t.data || [], epics: (e.data || []).filter((x) => projectOf(x.key) === key && x.category !== "done").map((x) => ({ key: x.key, summary: x.summary })), error: t.error || null },
    };
  }

  return { request, cached, cache, issueTypes, openEpics, create, overview, statuses, order, flowFor, start, reviewPlan: async (cfg, key) => (await reviewPlan(cfg, key)).plan, reviewed, issueStatus, merged, qaPlan, tested, transitions };
}
