// Sprint health (EM) and the ready check (PM), measured against the team's own numbers.
//
// The numbers come from a "Targets" table in the team document (Key | Value | Source): delivered vs committed, carry-over,
// scope added mid-sprint, tech debt share, the velocity window, the ready buffer, the largest estimate before a split.
// Without a row, a metric is still shown, with no target and no verdict: the panel never makes a threshold up.
//
// Sprint health rebuilds each ticket's sprint membership and status at the sprint's start and end from its changelog,
// so a closed sprint gives the same numbers today as on the day it closed. Read only: Jira is only asked.
import { ticketReadiness } from "./status.mjs";
import { adfToMarkdown } from "./context.mjs";
import { projectScope } from "./jira.mjs";

const DAY = 86_400_000;
const GRACE = 10 * 60_000; // created or moved in within 10 minutes of the start counts as planned (as in status.mjs)
const ms = (d) => (d ? Date.parse(d) : NaN);
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const MAX_TARGETS = 50, MAX_PAGES = 5, CLOSED_LISTED = 6;
export const SPRINT_ID_RE = /^\d{1,12}$/;

// ---------- the Targets table ----------

export const TARGETS_RE = /^(targets?|objetivos?|umbrales|thresholds|metas|team targets|n[uú]meros del equipo)\b/i;
export const targetKey = (s) => fold(String(s).replace(/[*`]/g, "")).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
/** A value as written ("80%", "1–1.5 sprints", "last 3 sprints", "5% (28 days)"): its first number, a range's end, and whether it is a share. */
export function targetValue(raw) {
  const text = String(raw ?? "").replace(/[*_`]/g, "").trim();
  const range = text.match(/(\d+(?:[.,]\d+)?)\s*%?\s*(?:[–—-]|to|a)\s*(\d+(?:[.,]\d+)?)/i);
  const first = text.match(/\d+(?:[.,]\d+)?/);
  const n = (s) => Number(String(s).replace(",", "."));
  return { raw: text.slice(0, 200), num: first ? n(first[0]) : null, max: range ? n(range[2]) : null, pct: /%/.test(text) };
}
/**
 * The team document's Targets section: { key: { raw, num, max, pct, source } }, keys as snake_case ("delivered_vs_committed_min").
 * A table (Key | Value | Source, its header and separator skipped) or "key: value" lines, under a heading named Targets.
 */
export function parseTargets(markdown) {
  const out = {}, lines = String(markdown || "").split("\n");
  let level = 0, fence = false, count = 0;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) { fence = !fence; continue; }
    const h = !fence && l.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h) {
      if (level && h[1].length <= level) level = 0;
      if (!level && TARGETS_RE.test(h[2].replace(/^[^\p{L}\p{N}]+/u, "").replace(/[*_`]/g, ""))) level = h[1].length;
      continue;
    }
    if (!level || fence || !l.trim() || count >= MAX_TARGETS) continue;
    let key, value, source = "";
    if (/^\s*\|/.test(l)) {
      const cells = l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c) || !c)) continue; // the separator
      [key, value, source = ""] = cells;
      if (/^(key|clave|metric|m[eé]trica|name|nombre)$/i.test(fold(key)) && /^(value|valor)$/i.test(fold(value))) continue; // the header
    } else {
      const m = l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").match(/^([^:]{2,80}):\s*(.+)$/);
      if (!m) continue;
      [, key, value] = m;
    }
    const k = targetKey(key);
    if (!k || !value || out[k]) continue;
    out[k] = { ...targetValue(value), source: String(source).replace(/[*_`]/g, "").slice(0, 120) };
    count++;
  }
  return out;
}

// ---------- sprint health ----------

const ids = (s) => String(s || "").split(/\s*,\s*/).filter(Boolean);
// The changes of one field, oldest first.
function changes(issue, re) {
  const out = [];
  for (const h of issue.changelog?.histories || []) for (const it of h.items || []) if (re.test(it.field || "")) out.push({ at: ms(h.created), from: it.from, to: it.to, fromString: it.fromString });
  return out.sort((a, b) => a.at - b.at);
}
// Was it in the sprint at `t`? The first change after t says what it was before; without one, it is what it is now (in it:
// the search only returns tickets in the sprint).
export function memberAt(issue, sprintId, t) {
  if (ms(issue.fields?.created) > t) return false;
  const next = changes(issue, /^sprint$/i).find((c) => c.at > t);
  return next ? ids(next.from).includes(String(sprintId)) : true;
}
// Its status category at `t`, the same way. `categories`: status id (and name, folded) -> new | indeterminate | done.
export function categoryAt(issue, t, categories = {}) {
  const next = changes(issue, /^status$/i).find((c) => c.at > t);
  if (!next) return issue.fields?.status?.statusCategory?.key || "new";
  return categories[String(next.from)] || categories[fold(next.fromString)] || "new";
}
function pointsOf(f, spFields) {
  for (const id of spFields) if (typeof f?.[id] === "number" && Number.isFinite(f[id])) return f[id];
  return null;
}
const pctOf = (part, whole) => (whole > 0 ? Math.round((1000 * part) / whole) / 10 : null);
// OK or drifting against a target, or null without one (or while the sprint runs, for what only its end decides).
function verdict(value, target, dir) {
  if (value == null || target?.num == null) return null;
  return (dir === "min" ? value >= target.num : value <= target.num) ? "ok" : "drifting";
}

/**
 * One sprint, as Jira's search returns its tickets (with `expand: changelog`). Pure.
 * committed: in it at the start. added: came in after. delivered: committed and done at the end. carry-over: in it at the
 * end and not done. All by story points when the tickets have them, else by tickets; each as % of what was committed.
 */
export function sprintHealth({ sprint, issues = [], categories = {}, spFields = [], sprintField = "", targets = {}, site = "", now = Date.now() }) {
  const id = String(sprint.id), closed = sprint.state === "closed";
  const start = ms(sprint.activatedDate || sprint.startDate), end = closed ? ms(sprint.completeDate || sprint.endDate) : now;
  const rows = [];
  for (const i of issues) {
    const f = i.fields || {};
    if (f.issuetype?.hierarchyLevel > 0 || f.issuetype?.subtask) continue; // epics hold tickets; sub-tasks are their ticket's
    const committed = Number.isFinite(start) && memberAt(i, id, start + GRACE), atEnd = memberAt(i, id, end);
    if (!committed && !atEnd) continue;
    rows.push({
      key: i.key, summary: f.summary || "", status: f.status?.name || "?", category: f.status?.statusCategory?.key || "new", type: f.issuetype?.name || "",
      points: pointsOf(f, spFields), labels: Array.isArray(f.labels) ? f.labels : [], url: site ? `https://${site}/browse/${i.key}` : "",
      // The sprints it is in now, other than this one and not closed: where carried-over work went.
      nowIn: (Array.isArray(f[sprintField]) ? f[sprintField] : []).filter((x) => x && String(x.id) !== id && x.state !== "closed").map((x) => String(x.name || "")).filter(Boolean),
      committed, added: !committed && atEnd, removed: committed && !atEnd, atEnd, doneAtEnd: atEnd && categoryAt(i, end, categories) === "done",
    });
  }
  const byPoints = rows.some((r) => r.points != null), size = (r) => (byPoints ? r.points || 0 : 1);
  const sum = (list) => list.reduce((s, r) => s + size(r), 0);
  const ticket = ({ key, summary, status, category, type, points, url }) => ({ key, summary, status, category, type, points, url });
  const carried = (r) => ({ ...ticket(r), nowIn: r.nowIn });
  const committed = rows.filter((r) => r.committed), delivered = committed.filter((r) => r.doneAtEnd);
  const added = rows.filter((r) => r.added), carry = rows.filter((r) => r.atEnd && !r.doneAtEnd), atEnd = rows.filter((r) => r.atEnd);
  const C = sum(committed);
  const metric = (key, list, target, dir, running) => {
    const value = sum(list), pct = pctOf(value, C);
    return { key, value, pct, target: target ? { raw: target.raw, num: target.num } : null, dir, verdict: running ? null : verdict(pct, target, dir), tickets: list.map(ticket) };
  };
  const t = targets || {};
  const metrics = [
    { key: "committed", value: C, pct: C ? 100 : null, target: null, dir: "", verdict: null, tickets: committed.map(ticket) },
    metric("delivered", delivered, t.delivered_vs_committed_min, "min", !closed),
    { ...metric("carry_over", carry, t.carry_over_max, "max", !closed), tickets: carry.map(carried) },
    metric("added", added, t.added_mid_sprint_max, "max", false),
  ];
  // Tech debt: only once the team says how it is marked in Jira (a label); otherwise "unavailable", never zero.
  const label = fold(t.tech_debt_label?.raw || "");
  const debt = label ? atEnd.filter((r) => r.labels.some((x) => fold(x) === label)) : null;
  const techDebt = debt ? { label: t.tech_debt_label.raw, value: sum(debt), pct: pctOf(sum(debt), sum(atEnd)), target: t.tech_debt_share ? { raw: t.tech_debt_share.raw, num: t.tech_debt_share.num } : null, tickets: debt.map(ticket) }
    : { unavailable: true, target: t.tech_debt_share ? { raw: t.tech_debt_share.raw, num: t.tech_debt_share.num } : null };
  return {
    id: sprint.id, name: sprint.name || "", goal: sprint.goal || "", state: closed ? "closed" : "active",
    start: sprint.activatedDate || sprint.startDate || null, end: closed ? sprint.completeDate || sprint.endDate || null : sprint.endDate || null,
    unit: byPoints ? "points" : "issues", unestimated: byPoints ? rows.filter((r) => r.points == null).length : 0,
    deliveredAll: sum(atEnd.filter((r) => r.doneAtEnd)), removed: rows.filter((r) => r.removed).map(ticket),
    metrics, techDebt, tickets: rows.length,
  };
}

/** The average delivered (done at the end, added work included) of the last closed sprints, in one unit. */
export function velocityOf(healths = []) {
  const list = healths.filter(Boolean);
  if (!list.length) return null;
  const unit = list.every((h) => h.unit === "points") ? "points" : list.every((h) => h.unit === "issues") ? "issues" : "";
  if (!unit) return { unit: "", value: null, sprints: list.map((h) => ({ id: h.id, name: h.name, delivered: h.deliveredAll, unit: h.unit })) };
  return { unit, value: Math.round((10 * list.reduce((s, h) => s + h.deliveredAll, 0)) / list.length) / 10, sprints: list.map((h) => ({ id: h.id, name: h.name, delivered: h.deliveredAll })) };
}

// ---------- ready check ----------

const CONTEXT_RE = /^(context|contexto|context panel|background|antecedentes)$/i;
// A "Context" section in the description (a heading or a bold / "Context:" line with something under it), or an info panel.
function hasContext(f, contextFields = {}) {
  for (const [id] of Object.entries(contextFields)) {
    const v = f[id];
    if (v == null) continue;
    const t = typeof v === "string" ? v : v?.type === "doc" ? adfToMarkdown(v) : JSON.stringify(v);
    if (String(t).trim() && t !== "null") return true;
  }
  const panel = (n) => !!n && typeof n === "object" && (n.type === "panel" || (n.content || []).some(panel));
  if (f.description && typeof f.description === "object" && panel(f.description)) return true;
  const lines = String(adfToMarkdown(f.description) || (typeof f.description === "string" ? f.description : "")).split("\n");
  const at = lines.findIndex((l) => CONTEXT_RE.test(l.replace(/^\s*#{1,6}\s*|[*_:]/g, "").trim()));
  return at >= 0 && lines.slice(at + 1).some((l) => l.trim() && !/^#{1,6} /.test(l));
}
const DEP_RE = /blocked by|depends on|depende de|bloquead[oa] por|is caused by/i;
/**
 * The team's Definition of Ready (rules.mjs), per ticket: each item of its document's list, pass | fail | check | unknown, by what
 * the item says (context, acceptance criteria, whether QA reviewed them — not readable yet —, design, an estimate under the split
 * size, dependencies with an owner, epic, someone on it, a description); "check" for what the panel can't tell. Without a list,
 * no verdict: `ready` is null. `owners`: linked ticket key -> its assignee's name ("" when nobody). Pure.
 */
export function readyCheck({ issues = [], spFields = [], acNames = {}, contextFields = {}, owners = {}, targets = {}, velocity = null, site = "", dor = null }) {
  const split = targets.max_estimate_before_split?.num ?? null, rules = dor?.items || [];
  const tickets = issues.filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0) && !i.fields?.issuetype?.subtask).map((i) => {
    const f = i.fields || {}, r = ticketReadiness(i, acNames), points = pointsOf(f, spFields);
    const deps = (f.issuelinks || []).filter((l) => l.inwardIssue && DEP_RE.test(l.type?.inward || "")).map((l) => l.inwardIssue)
      .filter((x) => x.fields?.status?.statusCategory?.key !== "done").map((x) => ({ key: x.key, owner: owners[x.key] ?? null }));
    const desc = String(adfToMarkdown(f.description) || (typeof f.description === "string" ? f.description : "")).trim();
    const state = (check) => ({
      context: () => (hasContext(f, contextFields) ? "pass" : "fail"),
      criteria: () => (r.criteria ? "pass" : "fail"),
      qa_reviewed: () => "unknown",
      design: () => (r.design ? "pass" : "check"),
      estimate: () => (points == null ? "fail" : split != null && points >= split ? "fail" : "pass"),
      dependencies: () => (deps.some((d) => !d.owner) ? "fail" : "pass"),
      epic: () => (f.parent ? "pass" : "fail"),
      assignee: () => (f.assignee ? "pass" : "fail"),
      description: () => (desc ? "pass" : "fail"),
    })[check]?.() || "check";
    const items = rules.map((it) => ({ text: it.text, check: it.check || "", state: state(it.check) }));
    return {
      key: i.key, summary: f.summary || "", status: f.status?.name || "", category: f.status?.statusCategory?.key || "new", type: f.issuetype?.name || "",
      assignee: f.assignee?.displayName || "", points, deps, items, ready: rules.length ? !items.some((x) => x.state === "fail") : null, url: site ? `https://${site}/browse/${i.key}` : "",
    };
  });
  // Is Ready holding enough work: its estimate against the average velocity, in sprints.
  const byPoints = velocity?.unit === "points", total = byPoints ? tickets.reduce((s, t) => s + (t.points || 0), 0) : tickets.length;
  const sprints = velocity?.value ? Math.round((10 * total) / velocity.value) / 10 : null, want = targets.ready_buffer;
  const low = want?.num, high = want?.max ?? want?.num;
  return {
    tickets, defined: !!rules.length, title: dor?.title || "", ready: tickets.filter((t) => t.ready).length, split,
    buffer: { total, unit: velocity?.unit || (tickets.some((t) => t.points != null) ? "points" : "issues"), velocity: velocity?.value ?? null, sprints,
      target: want ? { raw: want.raw, num: low, max: high } : null, verdict: sprints == null || low == null ? null : sprints < low ? "low" : sprints > high ? "high" : "ok" },
  };
}

/**
 * A proposal for the next sprint (rule 2): the top of Ready, in its order, while it fits the average velocity. Tickets without an
 * owner or an estimate are flagged; one without an estimate can't be sized, so it stays out. It stops at the first that doesn't
 * fit, to keep the order. Only a proposal: the refinement owner and the EM change Jira. Pure.
 */
export function nextSprint(tickets = [], velocity = null) {
  const byPoints = velocity?.unit === "points", capacity = velocity?.value ?? null;
  const size = (t) => (byPoints ? t.points : 1), pick = [], noEstimate = [], noOwner = [];
  let used = 0, next = null;
  for (const t of tickets) {
    if (!t.assignee) noOwner.push(t.key);
    if (byPoints && t.points == null) { noEstimate.push(t.key); continue; }
    if (next) continue;
    if (capacity != null && used + size(t) > capacity) { next = t.key; continue; }
    pick.push(t.key); used += size(t);
  }
  return { capacity, unit: velocity?.unit || "", used, tickets: capacity == null ? [] : pick, next, noEstimate, noOwner,
    notReady: capacity == null ? [] : pick.filter((k) => tickets.find((t) => t.key === k)?.ready === false) };
}

// ---------- reading Jira ----------

const withPlan = (r, v) => ({ ...r, plan: nextSprint(r.tickets, v) });
/** jira: jira.mjs's client (its `cached`). status: status.mjs's (its `fields`). */
export function createHealth({ jira, status, L, now = () => Date.now() }) {
  const get = (cfg, p, ttl) => jira.cached(cfg, p, ttl);
  const search = (cfg, body, ttl) => jira.cached(cfg, "/rest/api/3/search/jql", ttl, body);
  async function categories(cfg) {
    const list = await get(cfg, "/rest/api/3/status", DAY).catch(() => []);
    const out = {};
    for (const s of Array.isArray(list) ? list : []) { const k = s.statusCategory?.key; if (k) { out[String(s.id)] = k; out[fold(s.name)] = k; } }
    return out;
  }
  // The board: the team's (its document), else the Jira project's own.
  async function boardOf(cfg, key, board) {
    if (board && SPRINT_ID_RE.test(String(board))) return String(board);
    const boards = await get(cfg, `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(key)}&maxResults=50`, 600_000).catch(() => ({}));
    const b = boards.values?.find((x) => x.location?.projectKey === key) || boards.values?.[0];
    if (!b) throw new Error(L("status.k_no_board", { k: key }));
    return String(b.id);
  }
  async function sprintsOf(cfg, board, state) {
    const out = [];
    for (let page = 0, at = 0; page < 10; page++) {
      const r = await get(cfg, `/rest/agile/1.0/board/${board}/sprint?state=${state}&maxResults=50&startAt=${at}`, 300_000).catch(() => null);
      out.push(...(r?.values || []));
      if (!r || r.isLast !== false || !(r.values || []).length) break;
      at += r.values.length;
    }
    return out;
  }
  const byEnd = (s) => ms(s.completeDate || s.endDate) || 0;
  async function issuesOf(cfg, sprintId, key, epics, fields, ttl) {
    const issues = [];
    let token;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await search(cfg, { jql: `sprint = ${sprintId}${epics.length ? ` AND ${projectScope(key, epics)}` : ""} ORDER BY rank ASC`, maxResults: 100, fields, expand: "changelog", ...(token && { nextPageToken: token }) }, ttl);
      issues.push(...(r.issues || []));
      token = r.isLast ? null : r.nextPageToken;
      if (!token) break;
    }
    return issues;
  }
  async function one(cfg, sprint, key, epics, targets) {
    if (!SPRINT_ID_RE.test(String(sprint.id))) throw new Error(L("common.invalid_sprint"));
    const [f, cats] = await Promise.all([status.fields(cfg), categories(cfg)]);
    // A closed sprint no longer changes: kept an hour.
    const all = await get(cfg, "/rest/api/3/field", DAY).catch(() => []);
    const sprintField = (Array.isArray(all) ? all : []).find((x) => /gh-sprint$/.test(x.schema?.custom || "") && /^customfield_\d+$/.test(x.id))?.id || "";
    const issues = await issuesOf(cfg, sprint.id, key, epics, ["summary", "status", "issuetype", "created", "labels", ...f.sp, ...(sprintField ? [sprintField] : [])], sprint.state === "closed" ? 3_600_000 : 60_000);
    return sprintHealth({ sprint, issues, categories: cats, spFields: f.sp, sprintField, targets, site: cfg.site, now: now() });
  }
  async function velocity(cfg, board, key, epics, targets, closed) {
    const n = Math.min(6, Math.max(1, Math.round(targets.velocity_window?.num || 3)));
    const last = (closed || (await sprintsOf(cfg, board, "closed"))).sort((a, b) => byEnd(b) - byEnd(a)).slice(0, n);
    return { window: n, ...(velocityOf(await Promise.all(last.map((s) => one(cfg, s, key, epics, targets).catch(() => null)))) || { unit: "", value: null, sprints: [] }) };
  }
  return {
    /** A sprint's health (the active one by default, else the last closed), the sprints to pick from, and the velocity. */
    // `sprintId` "last": the last closed one (a sprint close summary).
    async health(cfg, { key, board, epics = [], targets = {}, sprintId = "" }) {
      const b = await boardOf(cfg, key, board);
      const [active, closed] = await Promise.all([sprintsOf(cfg, b, "active"), sprintsOf(cfg, b, "closed")]);
      closed.sort((x, y) => byEnd(y) - byEnd(x));
      const list = [...active, ...closed.slice(0, CLOSED_LISTED)];
      const pick = (sprintId === "last" && closed[0]) || (sprintId && list.find((s) => String(s.id) === String(sprintId))) || active[0] || closed[0];
      if (!pick) return { none: L("common.k_board_no_sprints", { k: key }), sprints: [] };
      const [h, v] = await Promise.all([one(cfg, pick, key, epics, targets), velocity(cfg, b, key, epics, targets, closed)]);
      return { board: b, sprint: h, velocity: v, sprints: list.map((s) => ({ id: s.id, name: s.name || "", state: s.state })), targets: Object.keys(targets).length };
    },
    /** The tickets waiting in the team's Ready sprint (its ready_sprint Target), checked against its Definition of Ready. */
    async ready(cfg, { key, board, epics = [], targets = {}, dor = null }) {
      const want = fold(targets.ready_sprint?.raw || "");
      if (!want) return { none: L("health.no_ready_sprint_target"), sprints: [] };
      const b = await boardOf(cfg, key, board);
      const future = await sprintsOf(cfg, b, "future");
      const bucket = future.find((s) => fold(s.name) === want);
      if (!bucket) return { none: L("health.no_ready_sprint", { s: targets.ready_sprint.raw }), sprints: future.map((s) => s.name) };
      const f = await status.fields(cfg);
      const all = await get(cfg, "/rest/api/3/field", DAY).catch(() => []);
      const contextFields = Object.fromEntries((Array.isArray(all) ? all : []).filter((x) => /^customfield_\d+$/.test(x.id) && /^context\b/i.test(x.name || "")).slice(0, 4).map((x) => [x.id, x.name]));
      const fields = ["summary", "status", "issuetype", "assignee", "parent", "description", "attachment", "issuelinks", ...f.ac, ...f.sp, ...Object.keys(contextFields)];
      const r = await search(cfg, { jql: `sprint = ${bucket.id}${epics.length ? ` AND ${projectScope(key, epics)}` : ""} ORDER BY rank ASC`, maxResults: 100, fields }, 60_000);
      const issues = r.issues || [];
      // Who owns each open dependency: one search for all of them.
      const deps = [...new Set(issues.flatMap((i) => (i.fields?.issuelinks || []).filter((l) => l.inwardIssue && DEP_RE.test(l.type?.inward || "")).map((l) => l.inwardIssue.key)))].filter((k) => /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(k)).slice(0, 100);
      const owners = {};
      if (deps.length) {
        const o = await search(cfg, { jql: `key in (${deps.join(", ")})`, maxResults: 100, fields: ["assignee"] }, 60_000).catch(() => ({ issues: [] }));
        for (const i of o.issues || []) owners[i.key] = i.fields?.assignee?.displayName || "";
      }
      const v = await velocity(cfg, b, key, epics, targets).catch(() => null);
      return { board: b, sprint: { id: bucket.id, name: bucket.name }, more: !r.isLast && !!r.nextPageToken, velocity: v,
        ...withPlan(readyCheck({ issues, spFields: f.sp, acNames: f.names, contextFields, owners, targets, velocity: v, site: cfg.site, dor }), v) };
    },
  };
}
