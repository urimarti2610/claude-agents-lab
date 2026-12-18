// "Estado del proyecto": what EMs and PMs see in the Proyecto tab, and the Claude
// actions it offers (reports, daily, retro, release notes, missing documentation…).
//
// The panel gathers everything itself, through Jira's REST API with the person's token and the `gh` CLI (never an
// MCP, so no AI tokens): the active sprint with its progress and the scope added after it started, open PRs that are
// old or have no review, and whether the shared document mentions the open epics. An action writes that data as
// files in the data folder (`estado/<project>-<hex>/`) and the task's first message only says what to produce and
// where the files are: the owner's rule is that tasks never get big context inline.
//
// Read only: Jira and GitHub are only asked. Whatever goes outward is drafted in the folder, never published.
import { sourceL } from "./i18n/index.mjs";
import { stateOf } from "./flow.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { adfToMarkdown } from "./context.mjs";
import { projectScope } from "./jira.mjs";

const DAY = 86_400_000;
// How many days make a ticket "stopped" (stuck_days) or an open PR old (pr_old_days) are the team's: its document's Targets
// table. Without a row, nothing is flagged for it.
const MAX_PAGES = 5; // sprint issues: 100 per page
const WAY_PAGES = 3, WAY_DONE_DAYS = 14; // the path: up to 300 open tickets, and what was closed these days when there is no sprint
const GRACE = 10 * 60_000; // created or moved in within 10 minutes of the start counts as planned, not added
const MAX_TEXT = 4 << 20; // context text read to look for epics
// One folder per action: <project>-<8 hex>. The page sends it back when it creates the task, so it is checked again.
export const ESTADO_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,39}-[0-9a-f]{8}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const AC_RE = /(acceptance criteria|criterios? de aceptaci[oó]n|crit[eè]ris d'acceptaci[oó]|hecho cuando|done when|definition of done)/i;
const DESIGN_RE = /figma\.com|zeplin\.io|invisionapp|\bmockups?\b|\bwireframes?\b|\bmaquetas?\b|\bdise[ñn]os?\b|\bdesigns?\b/i;
const SP_NAME_RE = /^(story points?|story point estimate|puntos de historia|estimaci[oó]n de puntos de historia)$/i;

const day = (d) => (d ? String(d).slice(0, 10) : null);
const ms = (d) => (d ? Date.parse(d) : NaN);
const cats = () => ({ new: { issues: 0, points: 0 }, indeterminate: { issues: 0, points: 0 }, done: { issues: 0, points: 0 } });

// The Claude actions of the screen, in two groups. PM sees "product" first, EM sees "team" first; both see both.
// `out`: the draft's file name in the folder. `needs`: extra data gathered only for that action.
export const ESTADO_ACTIONS = {
  stakeholders: { group: "product", title: "status.stakeholder_report", out: "informe-stakeholders.md" },
  release: { group: "product", title: "status.release_notes", out: "notas-release.md", needs: ["merged"] },
  readiness: { group: "product", title: "status.tickets_without_acceptance_criteria_design", out: "tickets-sin-criterios.md", needs: ["tickets"] },
  docs: { group: "product", title: "status.missing_documentation", out: "documentacion-que-falta.md" },
  sprint: { group: "team", title: "status.sprint_report", out: "informe-sprint.md" },
  daily: { group: "team", title: "status.prepare_daily", out: "daily.md" },
  retro: { group: "team", title: "status.prepare_retro", out: "retro.md" },
  stuck: { group: "team", title: "status.what_been_stuck_days_why", out: "parado.md" },
  message: { group: "team", title: "status.message_team", out: "mensaje-equipo.md" },
  health: { group: "team", title: "status.sprint_health", out: "salud-sprint.md", needs: ["health"] },
  ready: { group: "product", title: "status.ready_check", out: "ready-check.md", needs: ["ready"] },
  close: { group: "team", title: "status.sprint_close", out: "cierre-sprint.md", needs: ["health"], sprint: "last" },
  bugs: { group: "quality", title: "status.bug_labels", out: "etiquetas-bugs.md", needs: ["bugs"] },
  quality: { group: "quality", title: "status.quality_review", out: "revision-calidad.md", needs: ["bugs"] },
  next: { group: "team", title: "status.next_sprint", out: "proximo-sprint.md", needs: ["ready"] },
  epic: { group: "product", title: "status.epic_draft", out: "epica.md", input: "brief" },
  biweekly: { group: "product", title: "status.biweekly", out: "actualizacion-quincenal.md", needs: ["merged", "done"] },
};
// What each action asks for. Short: the data is in the files.
export const WHAT = {
  stakeholders: "status.write_stakeholder_report_p_epic",
  release: "status.draft_release_notes_p_what",
  readiness: "status.review_open_tickets_p_without",
  docs: "status.find_documentation_p_missing_epics",
  sprint: "status.write_sprint_report_p_progress",
  daily: "status.prepare_daily_p_per_person",
  retro: "status.prepare_sprint_retro_p_what",
  stuck: "status.find_out_what_been_stuck",
  message: "status.draft_message_p_team_about",
  health: "status.sprint_health_p",
  ready: "status.ready_check_p",
  close: "status.sprint_close_p",
  bugs: "status.bug_labels_p",
  quality: "status.quality_review_p",
  next: "status.next_sprint_p",
  epic: "status.epic_draft_p",
  biweekly: "status.biweekly_p",
};
export const TAIL = "status.panel_already_gathered_data_dir";

/** The task's first message: what to produce and where the files are, a few hundred characters. */
// `input`: what the person gave the action (an epic's brief: a link or a few lines), at the end, as theirs.
export function actionMessage(action, { project, folder, input = "", L = sourceL }) {
  const a = ESTADO_ACTIONS[action];
  if (!a) throw new Error(L("common.invalid_action"));
  const given = a.input && String(input).trim() ? "\n\n" + L("status.input_x", { x: String(input).trim().slice(0, 2000) }) : "";
  return L(WHAT[action], { p: String(project).slice(0, 60) }) + " " + L(TAIL, { dir: folder, out: a.out }) + given;
}

// When an issue got to its current status (the changelog), or when it was created if it never moved.
function statusSince(i) {
  const at = (i.changelog?.histories || []).filter((h) => (h.items || []).some((it) => it.field === "status")).map((h) => h.created).sort((a, b) => ms(a) - ms(b)).pop();
  return at || i.fields?.created || null;
}

// The story points of an issue: the first numeric value among the site's story point fields.
function pointsOf(f, spFields) {
  for (const id of spFields) if (typeof f?.[id] === "number" && Number.isFinite(f[id])) return f[id];
  return null;
}

/**
 * The active sprint from its issues (as Jira's search returns them, with `expand: changelog`).
 * Pure: everything it needs comes in, so it can be tested with fake data.
 */
export function computeSprint({ sprint, issues = [], spFields = [], blockedKeys = [], site = "", now = Date.now(), staleDays = null, flow = null }) {
  const start = ms(sprint.activatedDate || sprint.startDate), end = ms(sprint.endDate);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const endDay = Number.isFinite(end) ? new Date(end) : null; endDay?.setHours(0, 0, 0, 0);
  const daysLeft = endDay ? Math.round((endDay - today) / DAY) : null;
  const totalDays = Number.isFinite(start) && Number.isFinite(end) ? Math.max(1, Math.round((end - start) / DAY)) : null;
  const elapsed = totalDays ? Math.min(100, Math.max(0, Math.round((100 * (now - start)) / (end - start)))) : null;
  const totals = cats(), blocked = new Set(blockedKeys);
  const list = [], added = [], stale = [], people = new Map();
  let anyPoints = false;
  for (const i of issues) {
    const f = i.fields || {};
    if (f.issuetype?.hierarchyLevel > 0) continue; // epics are containers
    const cat = ["new", "indeterminate", "done"].includes(f.status?.statusCategory?.key) ? f.status.statusCategory.key : "new";
    const points = pointsOf(f, spFields);
    if (points != null) anyPoints = true;
    totals[cat].issues++; totals[cat].points += points || 0;
    const row = {
      key: i.key, summary: f.summary || "", status: f.status?.name || "?", category: cat, type: f.issuetype?.name || "",
      assignee: f.assignee?.displayName || "", points, created: f.created || null, updated: f.updated || null,
      inStatusSince: f.statuscategorychangedate || null, statusSince: statusSince(i), blocked: blocked.has(i.key), url: site ? `https://${site}/browse/${i.key}` : "",
    };
    list.push(row);
    const who = row.assignee || "—";
    if (!people.has(who)) people.set(who, { name: who, ...Object.fromEntries(["new", "indeterminate", "done"].map((k) => [k, 0])) });
    people.get(who)[cat]++;
    // Added after the start: created later, or moved into this sprint later (the changelog's Sprint field).
    if (Number.isFinite(start)) {
      let at = null, how = "";
      if (ms(f.created) > start + GRACE) { at = f.created; how = "created"; }
      else {
        const id = String(sprint.id);
        const ids = (s) => String(s || "").split(/\s*,\s*/).filter(Boolean);
        for (const h of i.changelog?.histories || []) {
          if (!(ms(h.created) > start + GRACE)) continue;
          for (const it of h.items || []) {
            if (!/^sprint$/i.test(it.field || "")) continue;
            if (ids(it.to).includes(id) && !ids(it.from).includes(id) && (!at || ms(h.created) < ms(at))) { at = h.created; how = "moved"; }
          }
        }
      }
      if (at) added.push({ key: row.key, summary: row.summary, status: row.status, category: cat, points, at, how, url: row.url });
    }
    // Stopped: in progress and nothing changed for days.
    if (cat === "indeterminate") {
      const last = ms(f.updated), since = ms(f.statuscategorychangedate);
      const idle = Number.isFinite(last) ? Math.floor((now - last) / DAY) : null;
      const inStatus = Number.isFinite(since) ? Math.floor((now - since) / DAY) : null;
      if (idle != null && staleDays != null && idle >= staleDays) stale.push({ key: row.key, summary: row.summary, status: row.status, assignee: row.assignee, idleDays: idle, inStatusDays: inStatus, blocked: row.blocked, url: row.url });
    }
  }
  // The sprint along the team's workflow: how many tickets in each status and which has been there the longest.
  const steps = flow?.states.filter((s) => s.id).map((s) => {
    const of = list.filter((r) => stateOf({ states: [s] }, r.status)).map((r) => ({ ...r, days: Number.isFinite(ms(r.statusSince)) ? Math.floor((now - ms(r.statusSince)) / DAY) : null }))
      .sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
    const open = s.category !== "done";
    return { status: s.name, kind: s.kind, meaning: s.meaning, who: s.who, category: s.category, count: of.length, oldest: open ? of[0]?.days ?? null : null,
      blocked: open ? of.filter((r) => r.blocked).length : 0,
      tickets: open ? of.slice(0, 20).map(({ key, summary, status, category, assignee, days, blocked, url }) => ({ key, summary, status, category, assignee, days, blocked, url })) : [] };
  });
  // Waiting for QA: in the step before QA (the team's "Ready for QA"), the longest first.
  const waitingQa = flow ? list.filter((r) => r.category !== "done" && stateOf(flow, r.status)?.kind === "ready").map((r) => ({ key: r.key, summary: r.summary, status: r.status, category: r.category, type: r.type, assignee: r.assignee,
    days: Number.isFinite(ms(r.statusSince)) ? Math.floor((now - ms(r.statusSince)) / DAY) : null, url: r.url })).sort((a, b) => (b.days ?? -1) - (a.days ?? -1)) : [];
  added.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  stale.sort((a, b) => b.idleDays - a.idleDays);
  const all = totals.new.issues + totals.indeterminate.issues + totals.done.issues;
  return {
    id: sprint.id, name: sprint.name || "", goal: sprint.goal || "", start: sprint.activatedDate || sprint.startDate || null, end: sprint.endDate || null,
    daysLeft, totalDays, elapsedPct: elapsed,
    issues: all, points: anyPoints ? totals.new.points + totals.indeterminate.points + totals.done.points : null, hasPoints: anyPoints,
    totals, donePct: all ? Math.round((100 * totals.done.issues) / all) : 0,
    added, addedPoints: anyPoints ? added.reduce((s, a) => s + (a.points || 0), 0) : null,
    blockers: list.filter((r) => r.blocked && r.category !== "done").length,
    ...(steps && { flow: { steps, missing: flow.missing, outside: list.filter((r) => !stateOf(flow, r.status)).length } }),
    stale, staleDays, waitingQa, people: [...people.values()].sort((a, b) => (a.name === "—") - (b.name === "—") || a.name.localeCompare(b.name)), list,
  };
}

/** Open PRs (as `gh pr list --json` returns them) that are old or have no review yet. */
export function prHealth(prs = [], { repo = "", now = Date.now(), days = null, jiraKey = "" } = {}) {
  return prs.map((p) => {
    const age = Math.floor((now - ms(p.createdAt)) / DAY), idle = Math.floor((now - ms(p.updatedAt)) / DAY);
    const reviewed = (p.latestReviews || []).some((r) => r.state && r.state !== "PENDING") || ["APPROVED", "CHANGES_REQUESTED"].includes(p.reviewDecision);
    const review = p.reviewDecision === "APPROVED" ? "approved" : p.reviewDecision === "CHANGES_REQUESTED" ? "changes" : reviewed ? "commented" : "none";
    return {
      repo: p.repo || repo, number: p.number, title: p.title || "", url: p.url || "", author: p.author?.login || "", draft: !!p.isDraft,
      branch: p.headRefName || "", ageDays: Number.isFinite(age) ? age : null, idleDays: Number.isFinite(idle) ? idle : null,
      review, old: days != null && age >= days, noReview: review === "none" && !p.isDraft, ...prHygiene(p, jiraKey),
    };
  });
}
/**
 * PR hygiene: does its title start with a Jira key ("CBNVX-12: …", "[CBNVX-12] …") of the project's Jira project? `key`: the
 * ticket it names there (title, else branch), to check in Jira that it exists. Without a Jira project, nothing to say.
 */
export function prHygiene(p, jiraKey = "") {
  if (!jiraKey) return { ticket: "", noKey: false };
  const lead = String(p.title || "").match(/^\s*\[?([A-Z][A-Z0-9_]{0,19}-\d{1,9})\b/)?.[1] || "";
  const any = lead || String(p.headRefName || "").match(/(?:^|[/_-])([A-Z][A-Z0-9_]{0,19}-\d{1,9})(?:\b|_|$)/i)?.[1]?.toUpperCase() || "";
  return { ticket: any.startsWith(jiraKey + "-") ? any : "", noKey: !lead.startsWith(jiraKey + "-") && !p.isDraft };
}

/** Which open epics the shared document (and what it links, downloaded locally) never mentions, by key or title. */
export function epicsNotInDoc(epics = [], text = "") {
  const low = String(text).toLowerCase().replace(/\s+/g, " ");
  return epics.filter((e) => {
    if (new RegExp(`(^|[^A-Z0-9_-])${e.key}([^0-9]|$)`).test(text)) return false;
    const s = String(e.summary || "").toLowerCase().replace(/\s+/g, " ").trim();
    return !(s.length >= 6 && low.includes(s));
  }).map((e) => ({ key: e.key, summary: e.summary, url: e.url || "" }));
}

/** Whether a ticket has acceptance criteria and a design reference. `names`: field id → name, from `expand=names`. */
export function ticketReadiness(issue, names = {}) {
  const f = issue.fields || {};
  const desc = adfToMarkdown(f.description) || (typeof f.description === "string" ? f.description : "");
  let criteria = false;
  for (const [id, name] of Object.entries(names)) {
    if (!AC_RE.test(name) || f[id] == null) continue;
    const v = f[id], t = typeof v === "string" ? v : v?.type === "doc" ? adfToMarkdown(v) : JSON.stringify(v);
    if (String(t).trim() && t !== "null") { criteria = true; break; }
  }
  if (!criteria) criteria = descriptionHasCriteria(desc);
  const design = DESIGN_RE.test(desc) || (f.attachment || []).some((a) => /^image\//.test(a.mimeType || "") || /\.(fig|sketch|xd)$/i.test(a.filename || ""))
    || (f.issuelinks || []).some((l) => DESIGN_RE.test(l.type?.name || ""));
  return { criteria, design };
}
// A heading or a bold / "label:" line that names the criteria, with something under it.
function descriptionHasCriteria(md) {
  const lines = String(md || "").split("\n");
  const at = lines.findIndex((l) => AC_RE.test(l.slice(0, 80)) && /^(\s*#{1,6} |\s*[*_]{1,2}|[^:]{0,60}:)/.test(l));
  if (at < 0) return false;
  const rest = lines[at].replace(AC_RE, "").replace(/[#*_:\s]/g, "");
  return !!rest || lines.slice(at + 1).some((l) => l.trim() && !/^#{1,6} /.test(l));
}

/**
 * jira: the jira.mjs client (its `cached`, shared with the Jira tab). gh(args) → stdout, run with execFile.
 * dir: where each action's folder goes.
 */
export function createStatus({ jira, gh, dir, L = sourceL, now = () => Date.now() }) {
  const search = (cfg, body, ttl = 60_000) => jira.cached(cfg, "/rest/api/3/search/jql", ttl, body);

  async function fields(cfg) {
    const all = await jira.cached(cfg, "/rest/api/3/field", DAY).catch(() => []);
    const list = Array.isArray(all) ? all : [];
    const sp = list.filter((f) => /jsw-story-points$/.test(f.schema?.custom || "") || SP_NAME_RE.test(f.name || "")).map((f) => f.id).filter((id) => /^[\w-]{1,40}$/.test(id));
    const ac = list.filter((f) => AC_RE.test(f.name || "") && /^customfield_\d+$/.test(f.id)).map((f) => f.id);
    const flag = list.find((f) => (f.clauseNames || []).some((c) => /^flagged$/i.test(c)))?.id || "";
    return { flag, sp: [...new Set(sp)].slice(0, 4), ac: ac.slice(0, 4), names: Object.fromEntries(list.filter((f) => ac.includes(f.id)).map((f) => [f.id, f.name])) };
  }

  // The board of the Jira project (the same request as the Jira tab, so they share the cache) and its active sprint.
  async function activeSprint(cfg, key) {
    const boards = await jira.cached(cfg, `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(key)}&maxResults=50`, 600_000).catch(() => ({}));
    const board = boards.values?.find((b) => b.location?.projectKey === key) || boards.values?.[0];
    if (!board) return { none: L("status.k_no_board", { k: key }) };
    const r = await jira.cached(cfg, `/rest/agile/1.0/board/${board.id}/sprint?state=active`, 60_000).catch(() => null);
    if (!r) return { none: L("common.k_board_no_sprints", { k: key }) };
    const list = (r.values || []).sort((a, b) => String(a.endDate).localeCompare(String(b.endDate)));
    if (!list.length) return { none: L("common.no_sprint_running") };
    return { sprint: list[0], others: list.slice(1).map((s) => s.name), board: board.id };
  }

  // The active sprint with its issues (paged, with the changelog for the scope added), computed.
  // `epics`: the ones the project's document lists; then only their tickets count, not the other projects' in the sprint.
  // `staleDays`: the team's (Targets, stuck_days), else none.
  async function sprint(cfg, key, blockedKeys = [], epics = [], { staleDays = null } = {}) {
    const a = await activeSprint(cfg, key);
    if (a.none) return { none: a.none };
    if (!/^\d{1,12}$/.test(String(a.sprint.id))) throw new Error(L("common.invalid_sprint"));
    const f = await fields(cfg);
    const want = ["summary", "status", "issuetype", "assignee", "created", "updated", "statuscategorychangedate", ...f.sp];
    const issues = [];
    let token;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await search(cfg, { jql: `sprint = ${a.sprint.id}${epics.length ? ` AND ${projectScope(key, epics)}` : ""} ORDER BY rank ASC`, maxResults: 100, fields: want, expand: "changelog", ...(token && { nextPageToken: token }) });
      issues.push(...(r.issues || []));
      token = r.nextPageToken;
      if (!token || r.isLast) break;
    }
    // The blockers come from the overview, gathered at the same time: `blockedKeys` may be a promise.
    return { ...computeSprint({ sprint: a.sprint, issues, spFields: f.sp, blockedKeys: await blockedKeys, site: cfg.site, now: now(), staleDays, flow: await Promise.resolve(jira.flowFor?.(cfg, key)).catch(() => null) }), others: a.others };
  }

  // The tickets of the team's path: every open one, plus the running sprint's closed ones (without a sprint, the ones closed
  // lately). `me`: the account of who looks. `ready`: also whether each one to do is defined (criteria and design).
  async function way(cfg, key, epics = [], { me = "", ready = false } = {}) {
    const [a, f] = await Promise.all([activeSprint(cfg, key), fields(cfg)]), scope = projectScope(key, epics), at = now();
    if (a.sprint && !/^\d{1,12}$/.test(String(a.sprint.id))) throw new Error(L("common.invalid_sprint"));
    const want = ["summary", "status", "issuetype", "assignee", "parent", "created", "issuelinks", "priority", ...f.sp, ...(f.flag ? [f.flag] : []), ...(ready ? ["description", "attachment", ...f.ac] : [])];
    async function all(jql) {
      const issues = [];
      let token;
      for (let page = 0; page < WAY_PAGES; page++) {
        const r = await search(cfg, { jql: jql + " ORDER BY rank ASC", maxResults: 100, fields: want, expand: "changelog", ...(token && { nextPageToken: token }) });
        issues.push(...(r.issues || []));
        token = r.isLast ? null : r.nextPageToken;
        if (!token) break;
      }
      return { issues, more: !!token };
    }
    const [open, rest] = await Promise.all([all(`${scope} AND statusCategory != Done`),
      all(a.sprint ? `${scope} AND sprint = ${a.sprint.id}` : `${scope} AND statusCategory = Done AND statusCategoryChangedDate >= -${WAY_DONE_DAYS}d`).catch(() => ({ issues: [], more: false }))]);
    const inSprint = new Set(a.sprint ? rest.issues.map((i) => i.key) : []), by = new Map([...open.issues, ...rest.issues].map((i) => [i.key, i]));
    const tickets = [...by.values()].filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0)).map((i) => {
      const x = i.fields || {}, done = x.status?.statusCategory?.key === "done", since = ms(statusSince(i)), flag = f.flag && x[f.flag];
      return {
        key: i.key, summary: x.summary || "", type: x.issuetype?.name || "", status: x.status?.name || "?", category: x.status?.statusCategory?.key || "new",
        assignee: x.assignee?.displayName || "", mine: !!me && x.assignee?.accountId === me, days: Number.isFinite(since) ? Math.max(0, Math.floor((at - since) / DAY)) : null,
        epic: x.parent?.key ? { key: x.parent.key, summary: x.parent.fields?.summary || "" } : null, priority: x.priority?.name || "", points: pointsOf(x, f.sp), sprint: inSprint.has(i.key), url: `https://${cfg.site}/browse/${i.key}`,
        // Flagged, or waiting for another ticket that is still open.
        blocked: !done && ((Array.isArray(flag) ? flag.length > 0 : !!flag) || (x.issuelinks || []).some((l) => l.inwardIssue && /is blocked by|bloquead/i.test(l.type?.inward || "") && l.inwardIssue.fields?.status?.statusCategory?.key !== "done")),
        ...(ready && ticketReadiness(i, f.names)),
      };
    });
    const end = new Date(a.sprint?.endDate || NaN).setHours(0, 0, 0, 0);
    return { sprint: a.sprint ? { name: a.sprint.name || "", goal: a.sprint.goal || "", daysLeft: Number.isFinite(end) ? Math.round((end - new Date(at).setHours(0, 0, 0, 0)) / DAY) : null } : null,
      board: a.board || null, tickets, more: open.more };
  }

  // Open tickets (of the sprint, else of the project) with whether they have criteria and design. Only for that action.
  async function tickets(cfg, key, sprintId, epics = []) {
    const f = await fields(cfg);
    const scope = /^\d{1,12}$/.test(String(sprintId || "")) ? `sprint = ${sprintId}${epics.length ? ` AND ${projectScope(key, epics)}` : ""}` : projectScope(key, epics);
    const r = await search(cfg, { jql: `${scope} AND statusCategory != Done ORDER BY rank ASC`, maxResults: 100,
      fields: ["summary", "status", "issuetype", "assignee", "description", "attachment", "issuelinks", ...f.ac] });
    return (r.issues || []).filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0)).map((i) => ({
      key: i.key, summary: i.fields?.summary || "", type: i.fields?.issuetype?.name || "", status: i.fields?.status?.name || "",
      assignee: i.fields?.assignee?.displayName || "", url: `https://${cfg.site}/browse/${i.key}`, ...ticketReadiness(i, f.names),
    }));
  }

  // Open PRs of each repo, one `gh pr list` per repo, in parallel.
  // `cfg`, `jiraKey`: the project's Jira, to check each PR's ticket exists (one bulk fetch); missing: `noTicket`.
  // `days`: the team's pr_old_days (Targets), else no PR is "old".
  async function prs(repos = [], days = null, { cfg = null, jiraKey = "" } = {}) {
    const list = [...new Set(repos)].filter((r) => REPO_RE.test(r)).slice(0, 20);
    const notes = [], out = [];
    await Promise.all(list.map(async (repo) => {
      try {
        const raw = JSON.parse((await gh(["pr", "list", "--repo", repo, "--state", "open", "--limit", "100", "--json", "number,title,url,author,createdAt,updatedAt,isDraft,reviewDecision,latestReviews,headRefName"])) || "[]");
        out.push(...prHealth(raw, { repo, now: now(), days, jiraKey }));
      } catch (e) { notes.push(`${repo}: ${String(e.message).slice(0, 200)}`); }
    }));
    out.sort((a, b) => (b.ageDays ?? 0) - (a.ageDays ?? 0));
    const keys = [...new Set(out.map((p) => p.ticket).filter(Boolean))].slice(0, 100);
    if (cfg && keys.length) {
      const got = await jira.cached(cfg, "/rest/api/3/issue/bulkfetch", 300_000, { issueIdsOrKeys: keys, fields: ["summary"] }).catch(() => null);
      if (got) { const found = new Set((got.issues || []).map((i) => i.key)); for (const p of out) if (p.ticket && !found.has(p.ticket)) p.noTicket = true; }
    }
    for (const p of out) if (jiraKey && !p.ticket && !p.draft) p.noTicket = true;
    return { repos: list, days, open: out.length, flagged: out.filter((p) => p.old || p.noReview || p.noKey || p.noTicket), all: out, notes, jiraKey };
  }

  // Tickets finished in the last `days` days (not epics), with their epic: for the bi-weekly update.
  async function done(cfg, key, epics = [], days = 14) {
    const r = await search(cfg, { jql: `${projectScope(key, epics)} AND statusCategory = Done AND statusCategoryChangedDate >= -${days}d ORDER BY statusCategoryChangedDate DESC`, maxResults: 100,
      fields: ["summary", "status", "issuetype", "parent", "assignee", "statuscategorychangedate"] });
    return (r.issues || []).filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0)).map((i) => ({ key: i.key, summary: i.fields?.summary || "", type: i.fields?.issuetype?.name || "",
      epic: i.fields?.parent?.key ? { key: i.fields.parent.key, summary: i.fields.parent.fields?.summary || "" } : null, assignee: i.fields?.assignee?.displayName || "",
      doneAt: i.fields?.statuscategorychangedate || null, url: `https://${cfg.site}/browse/${i.key}` }));
  }

  // PRs merged in the last `days` days, for release notes. Only for that action.
  async function merged(repos = [], days = 14) {
    const since = new Date(now() - days * DAY).toISOString().slice(0, 10);
    const out = [];
    await Promise.all([...new Set(repos)].filter((r) => REPO_RE.test(r)).slice(0, 20).map(async (repo) => {
      const raw = JSON.parse((await gh(["pr", "list", "--repo", repo, "--state", "merged", "--limit", "100", "--search", `merged:>=${since}`, "--json", "number,title,url,author,mergedAt,headRefName"]).catch(() => "[]")) || "[]");
      out.push(...raw.map((p) => ({ repo, number: p.number, title: p.title, url: p.url, author: p.author?.login || "", mergedAt: p.mergedAt, branch: p.headRefName })));
    }));
    return out.sort((a, b) => String(b.mergedAt).localeCompare(String(a.mergedAt)));
  }

  // The text of the local copy of the shared document (Markdown files), to look for the epics in it.
  function contextText(folder) {
    let text = "", size = 0;
    const walk = (d, depth) => {
      let names = [];
      try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const n of names) {
        if (size > MAX_TEXT) return;
        const p = path.join(d, n.name);
        if (n.isDirectory() && depth < 3) walk(p, depth + 1);
        else if (n.isFile() && n.name.endsWith(".md")) { try { const t = fs.readFileSync(p, "utf8"); size += t.length; text += "\n" + t; } catch {} }
      }
    };
    if (folder) walk(folder, 0);
    return text;
  }

  // ---------- an action's folder ----------
  const fileOf = (name, v) => [name, JSON.stringify(v, null, 1)];
  function estadoMd(project, data, action, folder) {
    const s = data.sprint || {}, t = s.totals, ctx = data.context || {}, pr = data.prs || {};
    const n = (x, unit) => (x == null ? "" : ` (${x} ${unit})`);
    const sprintLines = s.name ? [
      `- ${s.name}: ${day(s.start) || "?"} → ${day(s.end) || "?"}` + (s.daysLeft == null ? "" : s.daysLeft >= 0 ? `, quedan ${s.daysLeft} días` : `, terminó hace ${-s.daysLeft} días`),
      ...(s.goal ? [`- Objetivo: ${s.goal}`] : []),
      `- ${s.issues} tickets${s.hasPoints ? `, ${s.points} puntos` : ""}: por hacer ${t.new.issues}${s.hasPoints ? n(t.new.points, "pt") : ""} · en curso ${t.indeterminate.issues}${s.hasPoints ? n(t.indeterminate.points, "pt") : ""} · hechos ${t.done.issues}${s.hasPoints ? n(t.done.points, "pt") : ""}`,
      `- Añadido después de empezar: ${s.added.length} tickets${s.hasPoints ? n(s.addedPoints, "pt") : ""}`,
      `- Bloqueados: ${s.blockers}` + (s.staleDays != null ? ` · Parados ${s.staleDays}+ días: ${s.stale.length}` : ""),
    ] : [`- ${s.none || s.error || "Sin sprint"}`];
    const flowLines = (s.flow?.steps || []).map((x, n) => `${n + 1}. ${x.status}${x.meaning ? `: ${x.meaning}` : ""} — ${x.count} tickets${x.oldest != null ? `, el que más lleva ${x.oldest} días` : ""}${x.blocked ? `, ${x.blocked} bloqueados` : ""}`);
    const ep = data.epics || [], late = ep.filter((e) => e.warn).length;
    const files = [
      ["sprint.json", "el sprint activo: fechas, totales por estado, alcance añadido, parados, por persona y la lista de tickets"],
      ["blockers.json", "tickets bloqueados o con impedimento, con desde cuándo"],
      ["epics.json", "épicas con su avance y fecha: las que lista el documento del proyecto (cerradas incluidas) o, si no lista ninguna, las abiertas en Jira"],
      ["qa.json", "cola de QA y lo terminado hace poco"],
      ["context.json", "el documento compartido: si está, errores, enlaces que fallan y épicas que no menciona"],
      ["prs.json", `PRs abiertos de los repos, marcados si ${pr.days != null ? `tienen ${pr.days}+ días o ` : ""}no tienen revisión`],
      ...(data.tickets ? [["tickets.json", "tickets abiertos con si tienen criterios de aceptación y diseño"]] : []),
      ...(data.merged ? [["merged.json", "PRs fusionados en los últimos 14 días"]] : []),
      ...(data.health ? [["health.json", "salud del sprint: comprometido, entregado, arrastrado y añadido (cada uno en % de lo comprometido, con sus tickets), frente a los objetivos del equipo; deuda técnica y velocidad"]] : []),
      ...(data.done ? [["done.json", "tickets terminados en los últimos 14 días, con su épica"]] : []),
      ...(data.bugs ? [["bugs.json", "bugs del proyecto: los que no cumplen las reglas de etiquetas del documento del equipo (qué falta o sobra; vacío si no tiene), las etiquetas de esas reglas que ya usa el equipo, y las métricas de calidad de los últimos días (escapados, reabiertos, recurrencia; lo que no tiene fuente o regla sale como no disponible)"]] : []),
      ...(data.ready ? [["ready.json", "Definition of Ready de los tickets del sprint «Ready»: cada punto pass/fail/check/unknown por ticket, y cuántos sprints de trabajo hay listos"]] : []),
    ];
    return [
      `# Estado de ${project}`, "",
      `Reunido por el panel el ${new Date(now()).toISOString().slice(0, 16).replace("T", " ")} (solo lectura de Jira y GitHub)` + (data.jiraKey ? `; proyecto de Jira ${data.jiraKey}.` : "; sin Jira vinculado."), "",
      "## Sprint", "", ...sprintLines, "",
      ...(flowLines.length ? ["## Flujo de Jira del equipo (el sprint por estado)", "", ...flowLines, ""] : []),
      "## Resumen", "",
      `- Épicas: ${ep.length}, ${ep.filter((e) => e.category === "done").length} cerradas${late ? ` (${late} vencidas o en riesgo)` : ""}`,
      `- Cola de QA: ${data.qa?.issues?.length ?? 0}`,
      `- Documento compartido: ${ctx.linked ? `«${ctx.title || ctx.url}»` + (ctx.failing?.length ? `, ${ctx.failing.length} enlaces fallan` : "") + (ctx.missingEpics?.length ? `, no menciona ${ctx.missingEpics.length} épicas` : "") : "no hay"}`,
      `- PRs abiertos: ${pr.open ?? 0}, ${pr.flagged?.length ?? 0} viejos o sin revisión`, "",
      "## Ficheros", "", ...files.map(([f, what]) => `- ${f} — ${what}`), "- drafts/ — deja aquí tus borradores", "",
      "## Reglas", "",
      "- Todo lo que vaya fuera (comentarios en Jira, páginas de Confluence, mensajes, correos) es un borrador en drafts/: pregunta antes de publicar nada.",
      "- No cambies tickets, PRs ni código salvo que te lo pidan.",
      ...(ctx.linked && ctx.folder ? [`- El contexto del proyecto está en ${ctx.folder} (empieza por INDEX.md).`] : []),
      "", `Encargo: ${ESTADO_ACTIONS[action] ? `drafts/${ESTADO_ACTIONS[action].out}` : ""}`, `Carpeta: ${folder}`, "",
    ].join("\n");
  }

  return {
    sprint, tickets, way, prs, merged, done, contextText, fields,
    /** Writes the gathered data for one action and returns its id, folder and Claude's first message. */
    write(project, action, data) {
      const a = ESTADO_ACTIONS[action];
      if (!a) throw new Error(L("common.invalid_action"));
      const slug = String(project).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "").slice(0, 40) || "proyecto";
      const id = `${slug}-${crypto.randomBytes(4).toString("hex")}`;
      const folder = path.join(dir, id);
      fs.mkdirSync(path.join(folder, "drafts"), { recursive: true });
      const files = Object.fromEntries([
        fileOf("sprint.json", data.sprint || null), fileOf("blockers.json", data.blocked || []), fileOf("epics.json", data.epics || []),
        fileOf("qa.json", data.qa || null), fileOf("context.json", data.context || null), fileOf("prs.json", data.prs || null),
        ...(data.tickets ? [fileOf("tickets.json", data.tickets)] : []), ...(data.merged ? [fileOf("merged.json", data.merged)] : []),
        ...(data.health ? [fileOf("health.json", data.health)] : []), ...(data.ready ? [fileOf("ready.json", data.ready)] : []),
        ...(data.bugs ? [fileOf("bugs.json", data.bugs)] : []), ...(data.done ? [fileOf("done.json", data.done)] : []),
      ]);
      files["ESTADO.md"] = estadoMd(project, data, action, folder);
      for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), text);
      return { id, folder, files: Object.keys(files), text: actionMessage(action, { project, folder, input: data.input, L }) };
    },
    /** The folder of an id, if the panel wrote it (never a path from the page). */
    folderOf(id) {
      if (!ESTADO_ID_RE.test(String(id || ""))) return null;
      const f = path.join(dir, id);
      return fs.existsSync(path.join(f, "ESTADO.md")) ? f : null;
    },
  };
}
