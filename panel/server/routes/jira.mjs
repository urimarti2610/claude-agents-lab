// Jira, QA, triage and project status.
import fs from "node:fs";
import path from "node:path";
import { JIRA_ISSUE_RE, JIRA_KEY_RE } from "../../jira.mjs";
import { QA_MODES } from "../../qa.mjs";
import { compact as readyCompact } from "../../readiness.mjs";
import { ESTADO_ACTIONS } from "../../status.mjs";
import { BOARD_ID_RE } from "../../triage.mjs";
import { saveConfig } from "../config.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { JIRA_CONFIG, JIRA_LINKS_FILE, jira, jiraCache, jiraCached, jiraConfig, jiraLinks } from "../jira-core.mjs";
import { jiraCreate, jiraFlow, jiraForProject, jiraOverview, jiraProjects, jiraStart, jiraTransition, jiraTransitions, jiraTypes, triage } from "../jira-panel.mjs";
import { projects } from "../projects.mjs";
import { jiraDod, jiraQa, jiraReady, jiraTicket, qaSetup, ticketDescription } from "../qa-panel.mjs";
import { bugReport, prepareStatus, projectStatus, readyCheck, sprintHealth, statusForPage } from "../status-panel.mjs";
import { boardFor, loadMe, setJiraMe, teamRules, triageSkill } from "../teams.mjs";
import { short, writeJSON } from "../util.mjs";

export const get = {
  async "/api/jira/status"({ res }) {
    const cfg = jiraConfig();
    return sendJSON(res, 200, cfg ? { configured: true, site: cfg.site, email: cfg.email } : { configured: false });
  },
  async "/api/jira/projects"({ res }) {
    try { return sendJSON(res, 200, { projects: await jiraProjects() }); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/jira/types"({ res, url }) {
    try { return sendJSON(res, 200, { types: await jiraTypes(String(url.searchParams.get("project") || "")) }); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  // Triage of the team's board: its backlog with what each ticket is missing; the boards to pick it from.
  async "/api/triage"({ res, url }) {
    const project = url.searchParams.get("project") || "", cfg = jiraConfig(), b = boardFor(project);
    if (!cfg) return sendJSON(res, 200, { configured: false });
    if (!b) return sendJSON(res, 200, { configured: true, board: null });
    try { return sendJSON(res, 200, { configured: true, ...(await triage.load(cfg, b.id, { fresh: url.searchParams.has("fresh"), dor: teamRules(project).dor })), skill: triageSkill(project) }); }
    catch (e) { return sendJSON(res, 200, { configured: true, board: b, error: short(e.message, 300) }); }
  },
  async "/api/triage/boards"({ res, url }) {
    const cfg = jiraConfig();
    if (!cfg) return sendJSON(res, 200, { boards: [] });
    try { return sendJSON(res, 200, { boards: await triage.boards(cfg, url.searchParams.get("q") || "") }); }
    catch (e) { return sendJSON(res, 200, { boards: [], error: short(e.message, 300) }); }
  },
  async "/api/estado"({ res, url }) {
    const project = String(url.searchParams.get("project") || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
    try { return sendJSON(res, 200, statusForPage(await projectStatus(project, url.searchParams.has("fresh"), url.searchParams.has("light")))); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  // Sprint health (a sprint by id, the running one by default) and the ready check: what the page shows of them.
  async "/api/estado/health"({ res, url }) {
    const project = String(url.searchParams.get("project") || ""), sprint = String(url.searchParams.get("sprint") || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
    if (sprint && !/^\d{1,12}$/.test(sprint)) return sendJSON(res, 400, { error: L("common.invalid_sprint") });
    try { return sendJSON(res, 200, await sprintHealth(project, sprint)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/estado/bugs"({ res, url }) {
    const project = String(url.searchParams.get("project") || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
    try { return sendJSON(res, 200, await bugReport(project)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/estado/ready"({ res, url }) {
    const project = String(url.searchParams.get("project") || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
    try { return sendJSON(res, 200, await readyCheck(project)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/jira/flow"({ res, url }) {
    const project = String(url.searchParams.get("project") || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
    try { return sendJSON(res, 200, await jiraFlow(project)); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/jira/overview"({ res, url }) {
    const project = String(url.searchParams.get("project") || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
    try { return sendJSON(res, 200, await jiraOverview(project, url.searchParams.has("fresh"))); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  // "Listo para probar" of the tickets on screen (keys=A-1,A-2…), or one ticket in full (key=A-1) with the dev's checks.
  async "/api/jira/ready"({ res, url }) {
    const project = String(url.searchParams.get("project") || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
    const one = url.pathname === "/api/jira/ticket";
    const keys = one ? [String(url.searchParams.get("key") || "")] : String(url.searchParams.get("keys") || "").split(",").slice(0, 60);
    if (!keys.length || !keys.every((k) => JIRA_ISSUE_RE.test(k))) return sendJSON(res, 400, { error: L("common.invalid_issue") });
    try {
      if (one) return sendJSON(res, 200, (await jiraTicket(project, keys[0], url.searchParams.has("fresh"))) || { error: L("common.invalid_issue") });
      const got = await jiraReady(project, keys, url.searchParams.has("fresh"));
      return sendJSON(res, 200, { items: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, readyCompact(v)])) });
    } catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  // One ticket's description, apart from its PRs: Jira answers it quickly, GitHub can take seconds.
  // A ticket's Definition of Done: what is still missing, read from Jira and GitHub.
  async "/api/jira/dod"({ res, url }) {
    const project = String(url.searchParams.get("project") || ""), key = String(url.searchParams.get("key") || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
    if (!JIRA_ISSUE_RE.test(key)) return sendJSON(res, 400, { error: L("common.invalid_issue") });
    try { return sendJSON(res, 200, await jiraDod(project, key, url.searchParams.has("fresh"))); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/jira/description"({ res, url }) {
    const key = String(url.searchParams.get("key") || "");
    if (!JIRA_ISSUE_RE.test(key)) return sendJSON(res, 400, { error: L("common.invalid_issue") });
    try { return sendJSON(res, 200, { description: await ticketDescription(key, url.searchParams.has("fresh")) }); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/qa/setup"({ res, url }) {
    try { return sendJSON(res, 200, await qaSetup(String(url.searchParams.get("project") || ""))); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  async "/api/jira"({ res, url }) {
    const project = String(url.searchParams.get("project") || "");
    const scope = url.searchParams.get("scope") === "mine" ? "mine" : "open";
    try {
      const filters = { q: url.searchParams.get("q") || "", epic: url.searchParams.get("epic") || "", cat: url.searchParams.get("cat") || "" };
      return sendJSON(res, 200, await jiraForProject(project, scope, url.searchParams.get("sprint") === "1", url.searchParams.has("fresh"), filters));
    } catch (e) {
      return sendJSON(res, 200, { configured: true, linked: jiraLinks[project] || null, error: short(e.message, 300), issues: [] });
    }
  },
};

export const post = {
  // Triage: pick the team's board, change one ticket, or prepare the files for Claude to propose the triage.
  async "/api/triage/board"({ res, body }) {
    const id = String(body.id ?? "");
    if (!id) { saveConfig({ teamBoard: null }); return sendJSON(res, 200, { ok: true, board: null }); }
    const cfg = jiraConfig();
    if (!cfg) return sendJSON(res, 400, { error: L("jira.connect_jira_first") });
    if (!BOARD_ID_RE.test(id)) return sendJSON(res, 400, { error: L("common.invalid_board") });
    try {
      const b = await jiraCached(cfg, `/rest/agile/1.0/board/${id}`, 600_000);
      const board = { id: String(b.id), name: String(b.name || "").slice(0, 120), type: b.type };
      saveConfig({ teamBoard: board });
      return sendJSON(res, 200, { ok: true, board });
    } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  async "/api/triage/act"({ res, body }) {
    const cfg = jiraConfig();
    if (!cfg) return sendJSON(res, 400, { error: L("jira.connect_jira_first") });
    try { await triage.act(cfg, { key: body.key, action: String(body.action || ""), value: body.value }); return sendJSON(res, 200, { ok: true }); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  },
  async "/api/triage/claude"({ res, body }) {
    const project = String(body.project || ""), cfg = jiraConfig(), b = boardFor(project);
    if (!cfg || !b) return sendJSON(res, 400, { error: L("jira.pick_teams_board_first_preferences") });
    try {
      const data = await triage.load(cfg, b.id, { dor: teamRules(project).dor });
      if (!data.issues.length) return sendJSON(res, 400, { error: L("jira.nothing_waiting_triage_b", { b: data.board.name }) });
      const r = triage.prepare(data, triageSkill(project));
      return sendJSON(res, 200, { id: r.id, text: r.text, count: data.issues.length, board: data.board.name });
    } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
  // "Estado del proyecto" → a Claude action: the panel writes the data, the page then starts the task with { estado: id }.
  },
  async "/api/estado/prepare"({ res, body }) {
    const project = String(body.project || ""), action = String(body.action || "");
    if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
    if (!Object.hasOwn(ESTADO_ACTIONS, action)) return sendJSON(res, 400, { error: L("common.invalid_action") });
    const sprint = String(body.sprint || "");
    if (sprint && !/^\d{1,12}$/.test(sprint)) return sendJSON(res, 400, { error: L("common.invalid_sprint") });
    const input = String(body.input || "");
    if (input.length > 2000) return sendJSON(res, 400, { error: L("status.input_too_long") });
    if (ESTADO_ACTIONS[action].input && !input.trim()) return sendJSON(res, 400, { error: L("status.input_needed") });
    try { return sendJSON(res, 200, await prepareStatus(project, action, { sprint, input })); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 300) }); }
  },
  async "/api/jira/*"({ res, parts, body }) {
    try {
      const project = String(body.project || "");
      // Connect from the page: the token goes from the form to a 0600 file, checked against Jira first.
      if (parts[2] === "config") {
        const site = String(body.site || "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
        const email = String(body.email || "").trim();
        const token = String(body.token || "").trim();
        if (!/^[A-Za-z0-9.-]+\.atlassian\.net$/.test(site)) return sendJSON(res, 400, { error: L("jira.site_looks_like_site_atlassian") });
        if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 200) return sendJSON(res, 400, { error: L("jira.invalid_email") });
        if (!token || token.length > 1000 || /\s/.test(token)) return sendJSON(res, 400, { error: L("jira.paste_whole_api_token") });
        let me;
        try {
          me = await jira({ site, email, token }, "GET", "/rest/api/3/myself");
        } catch {
          return sendJSON(res, 400, { error: L("jira.jira_does_not_accept_email") });
        }
        fs.mkdirSync(path.dirname(JIRA_CONFIG), { recursive: true, mode: 0o700 });
        fs.writeFileSync(JIRA_CONFIG, JSON.stringify({ site, email, token }), { mode: 0o600 });
        fs.chmodSync(JIRA_CONFIG, 0o600);
        jiraCache.clear();
        loadMe().catch(() => {});
        return sendJSON(res, 200, { ok: true, site, name: me.displayName || email });
      }
      if (parts[2] === "disconnect") {
        fs.rmSync(JIRA_CONFIG, { force: true });
        jiraCache.clear();
        setJiraMe({});
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "link") {
        if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
        const key = String(body.key || "").trim().toUpperCase();
        if (key && !JIRA_KEY_RE.test(key)) return sendJSON(res, 400, { error: L("jira.invalid_jira_project_key") });
        if (key) jiraLinks[project] = key; else delete jiraLinks[project];
        writeJSON(JIRA_LINKS_FILE, jiraLinks);
        return sendJSON(res, 200, { ok: true });
      }
      if (parts[2] === "create") {
        const summary = short(body.summary, 250);
        if (!summary) return sendJSON(res, 400, { error: L("common.give_title") });
        const typeId = String(body.type || ""), epic = String(body.epic || "");
        if (typeId && !/^\d{1,10}$/.test(typeId)) return sendJSON(res, 400, { error: L("jira.invalid_issue_type") });
        if (epic && !JIRA_ISSUE_RE.test(epic)) return sendJSON(res, 400, { error: L("common.invalid_epic") });
        return sendJSON(res, 200, await jiraCreate(project, summary, short(body.description, 5000), { typeId, epic }));
      }
      if (parts[2] === "transitions" || parts[2] === "transition") {
        const key = String(body.key || "");
        if (!JIRA_ISSUE_RE.test(key)) return sendJSON(res, 400, { error: L("common.invalid_issue") });
        if (parts[2] === "transitions") return sendJSON(res, 200, { transitions: await jiraTransitions(key, project) });
        const id = String(body.id || ""), to = String(body.to || "");
        if (id ? !/^\d{1,10}$/.test(id) : !to || to.length > 100) return sendJSON(res, 400, { error: L("jira.invalid_status") });
        return sendJSON(res, 200, await jiraTransition(key, id, to, project));
      }
      if (parts[2] === "qa") {
        const key = String(body.key || "");
        if (!JIRA_ISSUE_RE.test(key)) return sendJSON(res, 400, { error: L("common.invalid_issue") });
        if (!projects().some((p) => p.name === project)) return sendJSON(res, 400, { error: L("common.unknown_project") });
        const mode = String(body.mode || "qa");
        if (!QA_MODES.has(mode)) return sendJSON(res, 400, { error: L("common.invalid_task_type") });
        const g = await jiraQa(project, String(body.repo || ""), key, mode);
        return sendJSON(res, 200, { id: g.id, mode: g.mode, text: g.text, issue: g.issue, prs: g.prs, comments: g.comments });
      }
      if (parts[2] === "start") {
        const key = String(body.key || "");
        if (!JIRA_ISSUE_RE.test(key)) return sendJSON(res, 400, { error: L("common.invalid_issue") });
        return sendJSON(res, 200, await jiraStart(key));
      }
    } catch (e) {
      return sendJSON(res, 502, { error: short(e.message, 300) });
    }
    return sendJSON(res, 404, { error: "not found" });
  },
};
get["/api/jira/ticket"] = get["/api/jira/ready"];
