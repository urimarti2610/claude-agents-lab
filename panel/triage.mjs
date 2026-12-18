// Triage of the team's board (Preferences → Equipo → Tablero del equipo): what is waiting in its backlog, not in any
// sprint, with what each ticket is missing (epic, estimate, acceptance criteria, description, someone on it), the
// quick changes an EM makes there (priority, epic, sprint, assignee, a comment asking for what is missing), and the
// files a task gets when Claude is asked to propose the triage (the panel never changes Jira on its own).
import { sourceL } from "./i18n/index.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const BOARD_ID_RE = /^\d{1,9}$/;
const ISSUE_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
const TRIAGE_ID_RE = /^\d{1,9}-[0-9a-f]{8}$/;
const NEW_DAYS = 7, MAX = 100;
const AC_RE = /(criterios? de aceptaci[oó]n|acceptance criteria|\bAC\s*[:.-]|definition of done|\bdado\b[\s\S]{0,200}\bcuando\b[\s\S]{0,200}\bentonces\b|\bgiven\b[\s\S]{0,200}\bwhen\b[\s\S]{0,200}\bthen\b)/i;

// Plain text of an Atlassian document (description, comments).
export function adfText(n) {
  if (!n) return "";
  if (typeof n === "string") return n;
  if (Array.isArray(n)) return n.map(adfText).join("");
  const own = n.type === "text" ? n.text || "" : n.type === "hardBreak" ? "\n" : "";
  const kids = adfText(n.content || []);
  return own + kids + (["paragraph", "heading", "listItem", "codeBlock", "blockquote", "tableRow"].includes(n.type) ? "\n" : "");
}

// What the triage can tell from a backlog ticket's fields: the items of the team's Definition of Ready (rules.mjs) about an
// epic, an estimate, a description, acceptance criteria or someone on it. The rest of the list needs a person or more of Jira.
export const TRIAGE_CHECKS = ["epic", "estimate", "description", "criteria", "assignee"];
/**
 * What a backlog ticket is missing, from its fields, of what the team's Definition of Ready asks (`dor`, its items; nothing
 * without one). `est` is the board's estimation field (story points…), if any.
 */
export function gaps(f, est, now = Date.now(), dor = null) {
  const desc = adfText(f.description).trim();
  const want = new Set((dor?.items || []).map((x) => x.check).filter((c) => TRIAGE_CHECKS.includes(c)));
  const lacks = { epic: !f.parent, estimate: !!est && (f[est] === null || f[est] === undefined), description: !desc, criteria: !AC_RE.test(desc), assignee: !f.assignee };
  const out = TRIAGE_CHECKS.filter((c) => want.has(c) && lacks[c] && !(c === "criteria" && want.has("description") && !desc));
  const days = Math.floor((now - new Date(f.created || now)) / 86_400_000);
  return { gaps: out, days, isNew: days <= NEW_DAYS };
}

export function row(site, i, est, now, dor = null) {
  const f = i.fields || {};
  return {
    key: i.key, url: `https://${site}/browse/${i.key}`, summary: f.summary || "", type: f.issuetype?.name || "",
    status: f.status?.name || "", priority: f.priority?.name || "", priorityId: f.priority?.id || "",
    assignee: f.assignee?.displayName || "", reporter: f.reporter?.displayName || "",
    epic: f.parent ? { key: f.parent.key, summary: f.parent.fields?.summary || "" } : null,
    estimate: est ? f[est] ?? null : undefined, labels: f.labels || [], created: f.created || "",
    ...gaps(f, est, now, dor),
  };
}

// Most to fix first, then the oldest.
export const order = (a, b) => b.gaps.length - a.gaps.length || new Date(a.created) - new Date(b.created);

// A Markdown table cell: backslashes first, so a trailing "\\" can't swallow the "|" escape; one line.
export const cell = (v) => String(v ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\s*[\r\n]+\s*/g, " ").trim() || "—";

export function createTriage({ jira, dir, L = sourceL, now = () => Date.now() }) {
  const { request, cached } = jira;

  async function boards(cfg, q = "") {
    const name = String(q).trim().slice(0, 60);
    const r = await cached(cfg, `/rest/agile/1.0/board?maxResults=50${name ? "&name=" + encodeURIComponent(name) : ""}`, 300_000);
    return (r.values || []).map((b) => ({ id: b.id, name: b.name, type: b.type, project: b.location?.projectKey || "" }));
  }

  // `dor`: the team's Definition of Ready (rules.mjs), what a ticket is checked against; without one, nothing is "missing".
  async function load(cfg, boardId, { fresh = false, dor = null } = {}) {
    if (!BOARD_ID_RE.test(String(boardId))) throw new Error(L("common.invalid_board"));
    const ttl = fresh ? 0 : 60_000;
    const [board, conf] = await Promise.all([
      cached(cfg, `/rest/agile/1.0/board/${boardId}`, 600_000),
      cached(cfg, `/rest/agile/1.0/board/${boardId}/configuration`, 600_000).catch(() => ({})),
    ]);
    const est = conf.estimation?.field?.fieldId || "";
    const fields = ["summary", "status", "priority", "issuetype", "assignee", "reporter", "created", "parent", "labels", "description", ...(est ? [est] : [])].join(",");
    // Boards with sprints (scrum, and team-managed "simple" ones with sprints on): the backlog, in no sprint.
    // The rest (kanban, or no sprints): what is still to do.
    const sprints = board.type === "kanban" ? {} : await cached(cfg, `/rest/agile/1.0/board/${boardId}/sprint?state=active,future&maxResults=20`, ttl || 60_000).catch(() => ({}));
    const withSprints = !!sprints.values?.length;
    const q = (jql) => `jql=${encodeURIComponent(jql)}&fields=${fields}&maxResults=${MAX}`;
    const backlog = `/rest/agile/1.0/board/${boardId}/backlog?${q("statusCategory != Done")}`, todo = `/rest/agile/1.0/board/${boardId}/issue?${q("statusCategory = 2")}`;
    const [issues, epics, prios] = await Promise.all([
      withSprints ? cached(cfg, backlog, ttl).catch(() => cached(cfg, todo, ttl)) : cached(cfg, todo, ttl),
      cached(cfg, `/rest/agile/1.0/board/${boardId}/epic?done=false&maxResults=50`, 300_000).catch(() => ({})),
      cached(cfg, "/rest/api/3/priority", 3_600_000).catch(() => []),
    ]);
    const t = now();
    // Epics (and anything above) are containers, not tickets to triage.
    const rows = (issues.issues || []).filter((i) => !(i.fields?.issuetype?.hierarchyLevel > 0) && !/^(epic|épica)$/i.test(i.fields?.issuetype?.name || "")).map((i) => row(cfg.site, i, est, t, dor)).sort(order);
    return {
      board: { id: board.id, name: board.name, type: board.type, withSprints, url: board.location?.projectKey ? `https://${cfg.site}/jira/software/projects/${board.location.projectKey}/boards/${board.id}${withSprints ? "/backlog" : ""}` : `https://${cfg.site}/secure/RapidBoard.jspa?rapidView=${board.id}` },
      estimateField: est, total: issues.total ?? rows.length, issues: rows,
      checks: TRIAGE_CHECKS.filter((c) => (dor?.items || []).some((x) => x.check === c)), dor: !!dor?.items?.length,
      sprints: (sprints.values || []).map((s) => ({ id: s.id, name: s.name, state: s.state })),
      epics: (epics.values || []).map((e) => ({ key: e.key, summary: e.summary || e.name || "" })),
      priorities: (Array.isArray(prios) ? prios : prios.values || []).map((p) => ({ id: String(p.id), name: p.name })),
    };
  }

  // One quick change on one ticket. Every value is checked here; the page only sends ids and keys.
  async function act(cfg, { key, action, value }) {
    key = String(key || "");
    if (!ISSUE_RE.test(key)) throw new Error(L("triage.invalid_issue"));
    const v = String(value ?? "");
    if (action === "priority") {
      if (!/^\d{1,9}$/.test(v)) throw new Error(L("triage.invalid_priority"));
      await request(cfg, "PUT", `/rest/api/3/issue/${key}`, { fields: { priority: { id: v } } });
    } else if (action === "epic") {
      if (v && !ISSUE_RE.test(v)) throw new Error(L("common.invalid_epic"));
      await request(cfg, "PUT", `/rest/api/3/issue/${key}`, { fields: { parent: v ? { key: v } : null } });
    } else if (action === "sprint") {
      if (!/^\d{1,9}$/.test(v)) throw new Error(L("common.invalid_sprint"));
      await request(cfg, "POST", `/rest/agile/1.0/sprint/${v}/issue`, { issues: [key] });
    } else if (action === "assign") {
      let id = v;
      if (v === "me") id = (await cached(cfg, "/rest/api/3/myself", 3_600_000)).accountId;
      if (id && !/^[A-Za-z0-9:_-]{1,128}$/.test(id)) throw new Error(L("triage.invalid_person"));
      await request(cfg, "PUT", `/rest/api/3/issue/${key}/assignee`, { accountId: id || null });
    } else if (action === "comment") {
      const text = v.trim().slice(0, 5000);
      if (!text) throw new Error(L("triage.comment_empty"));
      const content = text.split(/\n{2,}/).map((p) => ({ type: "paragraph", content: p.split("\n").flatMap((l, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(l ? [{ type: "text", text: l }] : [])]) }));
      await request(cfg, "POST", `/rest/api/3/issue/${key}/comment`, { body: { type: "doc", version: 1, content } });
    } else throw new Error(L("common.invalid_action"));
    jira.cache.clear();
  }

  // The material for "Que Claude haga el triaje": the backlog as JSON and as a short table, in a folder of its own.
  function prepare(data, skill = "") {
    // Material from older triages goes after a week.
    try { for (const n of fs.readdirSync(dir)) { const f = path.join(dir, n); if (TRIAGE_ID_RE.test(n) && now() - fs.statSync(f).mtimeMs > 7 * 86_400_000) fs.rmSync(f, { recursive: true, force: true }); } } catch {}
    const id = `${data.board.id}-${crypto.randomBytes(4).toString("hex")}`;
    const folder = path.join(dir, id);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "backlog.json"), JSON.stringify(data, null, 1));
    const gapName = { epic: L("triage.no_epic"), estimate: L("triage.not_estimated"), criteria: L("triage.no_acceptance_criteria"), description: L("triage.no_description"), assignee: L("triage.unassigned") };
    const lines = data.issues.map((i) => `| ${i.key} | ${cell(i.type)} | ${cell(i.summary)} | ${cell(i.priority)} | ${i.epic?.key || "—"} | ${i.days} d | ${i.gaps.map((g) => gapName[g]).join(", ") || "—"} |`);
    fs.writeFileSync(path.join(folder, "BACKLOG.md"), `# ${L("triage.triage_b", { b: data.board.name })}\n\n${L("triage.n_issues_backlog_no_sprint", { n: data.issues.length, s: data.sprints.map((x) => `${x.name} (${x.id})`).join(", ") || "—", e: data.epics.map((x) => x.key).join(", ") || "—" })}\n\n| ${L("triage.issue")} | ${L("common.type")} | ${L("common.title")} | ${L("triage.priority")} | ${L("common.epic")} | ${L("triage.age")} | ${L("triage.missing")} |\n|---|---|---|---|---|---|---|\n${lines.join("\n")}\n\n${L("triage.each_issue_detail_description_included")}\n`);
    const text = L("triage.triage_backlog_b_board_n", { b: data.board.name, n: data.issues.length, f: folder, s: skill ? L("triage.follow_teams_k_skill", { k: skill }) : "" });
    return { id, folder, text };
  }
  const folderOf = (id) => {
    if (!TRIAGE_ID_RE.test(String(id || ""))) return null;
    const f = path.join(dir, id);
    return fs.existsSync(path.join(f, "BACKLOG.md")) ? f : null;
  };
  return { boards, load, act, prepare, folderOf };
}
