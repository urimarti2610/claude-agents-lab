// Jira Cloud through its REST API with the person's own API token (never an MCP): the request helper with its
// short cache, issue creation, and the project overview ("Vista del proyecto": blockers, epics, QA) that the Jira tab
// opens for QA, product and engineering managers. Kept apart from server.mjs so it can be tested with a fake fetch.

export const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;
export const JIRA_ISSUE_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
// Status names that look like QA, testing or review, in Spanish and English ("QA", "In Review", "Testing",
// "En revisión", "Pruebas", "Validación", "UAT"…). Only statuses that are not done count.
export const QA_STATUS_RE = /(^|[^a-z])(qa|q\.a\.|uat|test|tests|testing|tested|review|reviewing|revisi[oó]n|revisar|pruebas?|probando|probar|verif\w*|validaci[oó]n|validation|validar|validating)([^a-z]|$)/i;
const TTL = 60_000; // overview searches: one minute, like the rest of the tab
const RECENT_DAYS = 14; // "recently done" for QA
const SOON_DAYS = 14; // an epic due within this many days with less than half done is at risk
const MAX_CHILD_PAGES = 20; // epic children: 100 per page

const short = (s, n) => (s = String(s ?? "").replace(/\s+/g, " ").trim()).length > n ? s.slice(0, n - 1) + "…" : s;
const day = (d) => (d ? String(d).slice(0, 10) : null);

export function createJira({ L = (s, v) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "") : s), configPath = "jira.json", fetchImpl = (...a) => fetch(...a), now = () => Date.now() } = {}) {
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
    if (r.status === 401) throw new Error(L("Jira rechaza el token. Revisa email y token en ") + configPath);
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
    if (!JIRA_KEY_RE.test(key)) throw new Error(L("Clave de proyecto Jira no válida"));
    const types = await cached(cfg, `/rest/api/3/issue/createmeta/${encodeURIComponent(key)}/issuetypes`, 600_000);
    const list = types.issueTypes || types.values || [];
    let type;
    if (typeId) {
      type = list.find((t) => String(t.id) === typeId && !t.subtask && !(t.hierarchyLevel > 0));
      if (!type) throw new Error(L("Ese tipo de incidencia no se puede crear en {k}", { k: key }));
    } else type = list.find((t) => !t.subtask && /^(task|tarea)$/i.test(t.name)) || list.find((t) => !t.subtask && t.hierarchyLevel === 0) || list.find((t) => !t.subtask);
    if (!type) throw new Error(L("No encuentro un tipo de incidencia para crear en ") + key);
    if (epic && !(await openEpics(cfg, key)).some((e) => e.key === epic)) throw new Error(L("{x} no es una épica abierta de {k}", { x: epic, k: key }));
    const me = await cached(cfg, "/rest/api/3/myself", 3_600_000);
    const fields = { project: { key }, summary, issuetype: { id: type.id }, assignee: { accountId: me.accountId } };
    if (description) fields.description = { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: description }] }] };
    if (epic) fields.parent = { key: epic };
    const made = await request(cfg, "POST", "/rest/api/3/issue", { fields });
    cache.clear();
    return { key: made.key, url: `https://${cfg.site}/browse/${made.key}` };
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
  async function blockers(cfg, key, ids) {
    const fields = ["summary", "status", "issuetype", "assignee", "issuelinks", "created", ...(ids.flag ? [ids.flag] : [])];
    const q = (jql) => search(cfg, { jql, maxResults: 50, fields, expand: "changelog" });
    const base = `project = "${key}" AND statusCategory != Done`;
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

  // Open epics with progress: their children in one search (paged), counted here.
  async function epics(cfg, key, ids) {
    const fields = ["summary", "status", "duedate", ...(ids.target ? [ids.target] : [])];
    const r = await search(cfg, { jql: `project = "${key}" AND issuetype = Epic AND statusCategory != Done ORDER BY rank ASC`, maxResults: 50, fields });
    const list = (r.issues || []).filter((i) => JIRA_ISSUE_RE.test(i.key));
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
      const warn = days == null ? "" : days < 0 ? "late" : days <= SOON_DAYS && pct < 0.5 ? "risk" : "";
      return { ...row(cfg, i), done, total, due, dueKind: f.duedate ? "due" : due ? "target" : "", days, warn };
    });
  }

  // QA: issues in a status that looks like QA / testing / review, and what was done lately. One search.
  async function qa(cfg, key) {
    const st = await cached(cfg, `/rest/api/3/project/${encodeURIComponent(key)}/statuses`, 600_000);
    const seen = new Map();
    for (const t of Array.isArray(st) ? st : []) for (const s of t.statuses || []) {
      if (/^\d{1,12}$/.test(String(s.id)) && s.statusCategory?.key !== "done" && QA_STATUS_RE.test(s.name || "")) seen.set(String(s.id), s.name);
    }
    const ids = [...seen.keys()];
    const recent = `(statusCategory = Done AND statusCategoryChangedDate >= -${RECENT_DAYS}d)`;
    const jql = `project = "${key}" AND ` + (ids.length ? `(status in (${ids.join(", ")}) OR ${recent})` : recent) + " ORDER BY updated DESC";
    const r = await search(cfg, { jql, maxResults: 100, fields: ["summary", "status", "issuetype", "assignee", "updated", "statuscategorychangedate"] });
    const all = (r.issues || []).filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0));
    const pick = (i) => ({ ...row(cfg, i), since: i.fields?.statuscategorychangedate || i.fields?.updated || null });
    return {
      statuses: [...new Set(seen.values())],
      issues: all.filter((i) => i.fields?.status?.statusCategory?.key !== "done").map(pick),
      done: all.filter((i) => i.fields?.status?.statusCategory?.key === "done").map(pick)
        .sort((a, b) => String(b.since).localeCompare(String(a.since))).slice(0, 20),
      recentDays: RECENT_DAYS,
    };
  }

  // Every section on its own: one that fails shows its error and the others still load.
  async function overview(cfg, key) {
    if (!JIRA_KEY_RE.test(key)) throw new Error(L("Clave de proyecto Jira no válida"));
    const ids = await fieldIds(cfg);
    const part = (p) => p.then((data) => ({ data }), (e) => ({ error: short(e.message, 300) }));
    const [b, e, q, t] = await Promise.all([part(blockers(cfg, key, ids)), part(epics(cfg, key, ids)), part(qa(cfg, key)), part(issueTypes(cfg, key))]);
    return {
      linked: key, site: cfg.site, projectUrl: `https://${cfg.site}/browse/${key}`,
      blocked: b.error ? { error: b.error, issues: [] } : { issues: b.data },
      epics: e.error ? { error: e.error, items: [] } : { items: e.data },
      qa: q.error ? { error: q.error, statuses: [], issues: [], done: [] } : q.data,
      create: { types: t.data || [], epics: (e.data || []).map((x) => ({ key: x.key, summary: x.summary })), error: t.error || null },
    };
  }

  return { request, cached, cache, issueTypes, openEpics, create, overview };
}
