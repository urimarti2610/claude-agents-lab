// Project status: sprint, epics, context health, PRs and QA (see ../status.mjs).
import { JIRA_ISSUE_RE } from "../jira.mjs";
import { ESTADO_ACTIONS, createStatus, epicsNotInDoc } from "../status.mjs";
import { ESTADO_DIR, tilde } from "./config.mjs";
import { gh } from "./gh.mjs";
import { projectRepos } from "./github.mjs";
import { L } from "./i18n.mjs";
import { jiraApi, jiraCache, jiraConfig, jiraLinks } from "./jira-core.mjs";
import { projectContext, sharedDoc } from "./project-context.mjs";
import { jiraReady, qaByPrs } from "./qa-panel.mjs";
import { createBugs } from "../bugs.mjs";
import { createHealth } from "../health.mjs";
import { boardFor, docEpics, targetDays, teamPrTitle, teamRules, teamTargets } from "./teams.mjs";
import { short } from "./util.mjs";

export const statusApi = createStatus({ jira: jiraApi, gh: (args) => gh(args), dir: ESTADO_DIR, L });
export const healthApi = createHealth({ jira: jiraApi, status: statusApi, L });
// Sprint health and the ready check, against the team's Targets: on their own request, as they read closed sprints too.
const healthArgs = (project) => ({ key: jiraLinks[project], board: boardFor(project)?.id || "", epics: docEpics(project), targets: teamTargets(project) });
export function sprintHealth(project, sprintId = "") {
  const cfg = jiraConfig();
  if (!cfg || !jiraLinks[project]) return Promise.resolve({ none: L(cfg ? "health.no_jira_project" : "jira.connect_jira_first"), sprints: [] });
  return healthApi.health(cfg, { ...healthArgs(project), sprintId });
}
export const bugsApi = createBugs({ jira: jiraApi, L });
// The project's bugs: label rules (the team's quality-* labels) and the quality metrics. Only what Jira says.
export function bugReport(project) {
  const cfg = jiraConfig();
  if (!cfg || !jiraLinks[project]) return Promise.resolve({ none: L(cfg ? "health.no_jira_project" : "jira.connect_jira_first") });
  return bugsApi.report(cfg, { key: jiraLinks[project], targets: teamTargets(project), rules: teamRules(project).bugLabels });
}
export function readyCheck(project) {
  const cfg = jiraConfig();
  if (!cfg || !jiraLinks[project]) return Promise.resolve({ none: L(cfg ? "health.no_jira_project" : "jira.connect_jira_first") });
  return healthApi.ready(cfg, { ...healthArgs(project), dor: teamRules(project).dor });
}
const estadoCache = new Map(); // project (with "dev:" before for the light one) -> { t, data, inflight }
// Every section on its own: one that fails shows its error and the others still load. Cached a minute per project.
// `light`: what a DEV sees (sprint, blockers, epics), from Jira alone: the PRs are in their GitHub tab.
async function gatherStatus(project, light) {
  const cfg = jiraConfig(), key = cfg ? jiraLinks[project] || null : null;
  const part = (p) => p.then((data) => ({ data }), (e) => ({ error: short(e.message, 300) }));
  // The team's numbers (Targets): days to call a ticket stopped, a PR old and an epic at risk. Without a row, no flag.
  const listed = docEpics(project), stuck = { staleDays: targetDays(project, "stuck_days") };
  const ovP = cfg && key ? part(jiraApi.overview(cfg, key, { docEpics: listed, epicRiskDays: targetDays(project, "epic_risk_days") })) : Promise.resolve({ data: null });
  const reposP = light ? Promise.resolve([]) : projectRepos(project);
  const [ov, sp, pr] = await Promise.all([
    ovP,
    cfg && key ? part(statusApi.sprint(cfg, key, ovP.then((r) => (r.data?.blocked?.issues || []).map((i) => i.key)), listed, stuck)) : Promise.resolve({ data: null }),
    part(reposP.then((repos) => statusApi.prs(repos, targetDays(project, "pr_old_days"), { cfg, jiraKey: teamPrTitle(project) === "key" ? key || "" : "" }))),
  ]);
  const qa = light ? null : await qaByPrs(ov.data?.qa || null, await reposP);
  const url = sharedDoc(project), st = url ? projectContext.status(project) : null;
  const epics = ov.data?.epics?.items || [];
  const context = {
    linked: !!url, url, title: st?.title || "", checkedAt: st?.checkedAt || 0, error: st?.error || "", failing: st?.failing || [],
    folder: url ? projectContext.folder(project) : "",
    // Only once there is a local copy and the epics could be read.
    // With epics of its own, the document says which count: the rest of the open ones are other projects'.
    missingEpics: url && st?.checkedAt && !ov.data?.epics?.error ? ov.data?.epics?.fromDoc ? [] : epicsNotInDoc(epics, statusApi.contextText(projectContext.folder(project))) : null,
    epicsChecked: epics.length,
  };
  const o = ov.data;
  return {
    project, at: Date.now(),
    jira: { configured: !!cfg, linked: key, site: cfg?.site || "", projectUrl: o?.projectUrl || "", error: ov.error || "" },
    sprint: sp.error ? { error: sp.error } : sp.data,
    overview: o ? { linked: o.linked, site: o.site, blocked: o.blocked, epics: o.epics, qa, create: o.create } : null,
    context, prs: pr.error ? { error: pr.error, flagged: [], all: [], open: 0 } : pr.data,
  };
}
export function projectStatus(project, fresh, light = false) {
  const id = (light ? "dev:" : "") + project, hit = estadoCache.get(id);
  if (fresh) { jiraCache.clear(); estadoCache.delete(id); }
  else if (hit?.inflight) return hit.inflight;
  else if (hit && Date.now() - hit.t < 60_000) return Promise.resolve(hit.data);
  const run = gatherStatus(project, light).then((data) => { estadoCache.set(id, { t: Date.now(), data }); return data; })
    .catch((e) => { estadoCache.delete(id); throw e; });
  estadoCache.set(id, { ...(hit || {}), inflight: run });
  return run;
}
// What the page shows: the sprint without its full ticket list.
export const statusForPage = (d) => ({ ...d, sprint: d.sprint?.list ? { ...d.sprint, list: undefined } : d.sprint, context: { ...d.context, folder: d.context.folder ? tilde(d.context.folder) : "" } });
// A Claude action: writes what was gathered (plus what only that action needs) and returns its first message.
// `opts.sprint`: the sprint the page had picked (health, close), else the action's own default.
export async function prepareStatus(project, action, opts = {}) {
  const a = ESTADO_ACTIONS[action];
  const d = await projectStatus(project, false);
  const cfg = jiraConfig(), key = d.jira.linked;
  const ov = d.overview;
  const extra = {};
  if (a.needs?.includes("tickets") && cfg && key) extra.tickets = await statusApi.tickets(cfg, key, d.sprint?.id, docEpics(project)).catch((e) => ({ error: short(e.message, 300) }));
  if (a.needs?.includes("merged")) extra.merged = await statusApi.merged(d.prs?.repos || []).catch(() => []);
  if (a.needs?.includes("health")) extra.health = { targets: teamTargets(project), ...(await sprintHealth(project, opts.sprint || a.sprint || "").catch((e) => ({ error: short(e.message, 300) }))) };
  if (a.needs?.includes("done") && cfg && key) extra.done = await statusApi.done(cfg, key, docEpics(project)).catch((e) => ({ error: short(e.message, 300) }));
  if (a.input) extra.input = String(opts.input || "").slice(0, 2000);
  if (a.needs?.includes("bugs")) extra.bugs = await bugReport(project).catch((e) => ({ error: short(e.message, 300) }));
  if (a.needs?.includes("ready")) extra.ready = { targets: teamTargets(project), ...(await readyCheck(project).catch((e) => ({ error: short(e.message, 300) }))) };
  const w = statusApi.write(project, action, {
    jiraKey: key, sprint: d.sprint, blocked: ov?.blocked?.issues || [], epics: ov?.epics?.items || [], qa: ov?.qa || null,
    context: d.context, prs: d.prs, ...extra,
  });
  return { id: w.id, text: w.text, title: short(`${L(a.title)} · ${project}`, 80) };
}

// A PR of the issue was merged from the panel: once none of its PRs is still open, the issue goes where the team's
// workflow says, or stays with a note (jira.mjs, merged). Its PRs unknown (GitHub down): as before, by the one merged.
export async function jiraMerged(project, issueKey) {
  const cfg = jiraConfig();
  if (!cfg || !JIRA_ISSUE_RE.test(issueKey)) return {};
  const open = ((await jiraReady(project, [issueKey], true).catch(() => ({})))[issueKey]?.prs || []).filter((p) => p.state === "OPEN");
  if (open.length) return { status: null, note: L("jira.k_waits_prs", { k: issueKey, p: open.map((p) => `${String(p.repo).split("/").pop()}#${p.number}`).join(", ") }) };
  return jiraApi.merged(cfg, issueKey);
}
