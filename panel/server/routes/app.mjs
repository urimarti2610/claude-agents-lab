// The panel itself: state, setup, update, usage, ports, role, languages.
import { spawn } from "node:child_process";
import os from "node:os";
import { runningNow } from "../agents.mjs";
import { chats, chromeOn, purgeOldArchived, runtime, summary } from "../chats.mjs";
import { DEV, ROOT_FROM_ENV, panelConfig, saveConfig, tilde } from "../config.mjs";
import { editorNow, programs, setEditor } from "../editors.mjs";
import { crewBriefs } from "../crew.mjs";
import { PC_LEVELS, limitTeams, pcLevel, shareOf } from "../team-pc.mjs";
import { chatGit } from "../git-state.mjs";
import { sendJSON } from "../http.mjs";
import { L, LANGS } from "../i18n.mjs";
import { jiraConfig, jiraLinks } from "../jira-core.mjs";
import { ticketOf } from "../new-chat.mjs";
import { closePort, localPorts } from "../ports.mjs";
import { deleteProject, projectLoss } from "../project-delete.mjs";
import { invalidateGit, projectsCache, projectsNow, refreshProjects } from "../projects.mjs";
import { folderFrom, listDirs, setRoot, setupState } from "../setup.mjs";
import { history, spend } from "../spend.mjs";
import { explainSchedule, removeSchedule, schedules } from "../schedules.mjs";
import { signalsSweep } from "../signals.mjs";
import { ROLES, buildTeams, docRole, myRole, projectTeamsInfo, teamBoard, teamStatus } from "../teams.mjs";
import { BOOT, restartSelf, runUpdate, stopSelf, update, updateCheck, version, withVersions } from "../update.mjs";
import { planUsage } from "../usage-plan.mjs";
import { short, today } from "../util.mjs";
import { sharedDocs } from "../workspaces.mjs";
import { REVIEW_MODES, reviewMode } from "../../review.mjs";
import { deptReviews } from "../dept-review.mjs";

let looking = null; // the check for a new version under way
export const get = {
  async "/api/state"({ res }) {
    const projs = await projectsNow();
    // git first: what a task is doing is read at the end, all at once, or one that finishes meanwhile would stay as working.
    const gits = new Map(await Promise.all([...chats.values()].filter((c) => !c.archived).map(async (c) => [c.id, await chatGit(c)])));
    const list = [...chats.values()].filter((c) => !c.archived).map((c) => ({ ...summary(c), ...gits.get(c.id) }));
    const total = Object.values(spend).reduce((a, b) => a + b, 0);
    const archivedCount = [...chats.values()].filter((c) => c.archived).length;
    // Archived tasks opened from the right panel, so its rows can still link to them.
    const archivedLinks = [...chats.values()].filter((c) => c.archived && (c.sources?.length || ticketOf(c)))
      .map((c) => ({ id: c.id, title: c.title, project: c.project, repo: c.repo || "", updated: c.updated, archived: true, sources: c.sources || [], jiraKey: ticketOf(c), qa: c.qa || "", qaKind: c.qaKind || "", delivery: c.delivery }));
    return sendJSON(res, 200, { chats: list, projects: projs, spendToday: spend[today()] || 0, spendTotal: total, chromeDefault: chromeOn({}), archivedCount, archivedLinks, jiraSite: jiraConfig()?.site || "", jiraLinks, root: tilde(DEV), rootLocked: ROOT_FROM_ENV, onboarded: !!panelConfig.onboarded, publishLang: panelConfig.publishLang || {}, qualityAutoPr: panelConfig.qualityAutoPr || {}, role: myRole(), roleSet: ROLES.has(panelConfig.role), docRole: docRole(), projectTeams: projectTeamsInfo(), suggestNearLimit: panelConfig.suggestNearLimit === true, deptReview: reviewMode(panelConfig.deptReview), teamsPc: pcLevel(), teamsPcAt: Object.fromEntries(PC_LEVELS.map((l) => [l, shareOf(l)])), deptReviews: deptReviews(projs.map((p) => p.name)), archiveDays: panelConfig.archiveDays ?? 30, codeEditor: editorNow(), team: teamStatus(), teamBoard: teamBoard(), sharedDocs: sharedDocs(), crews: crewBriefs(), started: BOOT, version, updatePending: update.pending ? { commits: update.pending.commits } : null });
  },
  async "/api/usage"({ res }) {
    try {
      return sendJSON(res, 200, await planUsage());
    } catch (e) {
      return sendJSON(res, 200, { available: false, error: short(e.message, 200) });
    }
  },
  async "/api/ports"({ res }) {
    try { return sendJSON(res, 200, await localPorts()); }
    catch (e) { return sendJSON(res, 500, { error: L("panel.cant_read_ports") + short(e.message, 200) }); }
  },
  // The programs installed here, to choose the code editor from (Preferences → General).
  async "/api/editors"({ res }) {  return sendJSON(res, 200, { programs: programs() });
  },
  async "/api/schedules"({ res }) {
    try { return sendJSON(res, 200, await schedules()); }
    catch (e) { return sendJSON(res, 500, { error: short(e.message, 200) }); }
  },
  async "/api/setup"({ res }) {  return sendJSON(res, 200, await setupState());
  },
  async "/api/dirs"({ res, url }) {
    try { return sendJSON(res, 200, listDirs(folderFrom(url.searchParams.get("path") || DEV))); }
    catch (e) {
      // The projects folder may not exist yet: start from home.
      if (!url.searchParams.get("path")) return sendJSON(res, 200, listDirs(os.homedir()));
      return sendJSON(res, 400, { error: e.message });
    }
  },
  async "/api/spend"({ res, url }) {
    const days = [1, 7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
    try {
      return sendJSON(res, 200, await history.report(days));
    } catch (e) {
      return sendJSON(res, 500, { error: short(e.message, 300) });
    }
  },
};

export const post = {
  async "/api/setup/root"({ res, body }) {
    try { setRoot(body.path); await refreshProjects(); return sendJSON(res, 200, { ok: true, root: tilde(DEV), projects: projectsCache.data.length }); }
    catch (e) { return sendJSON(res, 400, { error: e.message }); }
  },
  async "/api/setup/done"({ res }) {
    saveConfig({ onboarded: true });
    return sendJSON(res, 200, { ok: true });
  },
  async "/api/stop"({ res, body }) {
    const busy = [...chats.values()].filter((c) => !c.archived && runtime.has(c.id) && c.status !== "idle");
    if (busy.length && !body.force) return sendJSON(res, 409, { error: L("panel.n_tasks_working_cut_off", { n: busy.length }), busy: busy.length });
    sendJSON(res, 200, { ok: true });
    setTimeout(stopSelf, 300);
    return;
  },
  // Self-update when the app opens. {apply:false}: only look; {apply:true}: pull, then restart.
  async "/api/update"({ res, body }) {
    // Several windows opened at once look at the same time: they share one look, and an update waits for it.
    if (!update.busy && !body.apply) {
      looking ||= updateCheck().then(withVersions).finally(() => { looking = null; });
      try { return sendJSON(res, 200, { ...(await looking), version }); }
      catch (e) { return sendJSON(res, 500, { error: L("panel.could_not_update") + short(e.message, 300) }); }
    }
    if (update.busy) return sendJSON(res, 409, { error: L("panel.already_updating") });
    update.busy = true;
    try {
      await looking?.catch(() => {});
      return sendJSON(res, 200, await runUpdate());
    } catch (e) {
      return sendJSON(res, 500, { error: L("panel.could_not_update") + short(e.message, 300) });
    } finally { update.busy = false; }
    return;
  },
  async "/api/restart"({ res, body }) {
    // Working tasks get cut: say so first, and only go ahead when asked again (force).
    const busy = [...chats.values()].filter((c) => !c.archived && runtime.has(c.id) && c.status !== "idle");
    if (busy.length && !body.force) return sendJSON(res, 409, { error: L("panel.n_tasks_working_cut_off", { n: busy.length }), busy: busy.length });
    sendJSON(res, 200, { ok: true, started: BOOT });
    setTimeout(restartSelf, 300);
    return;
  },
  async "/api/ports/close"({ res, body }) {
    try { return sendJSON(res, 200, await closePort(body)); }
    catch (e) { return sendJSON(res, 409, { error: e.message }); }
  },
  async "/api/schedules/explain"({ res, body }) {
    try { return sendJSON(res, 200, await explainSchedule(body)); }
    catch (e) { return sendJSON(res, 409, { error: short(e.message, 300) }); }
  },
  async "/api/schedules/remove"({ res, body }) {
    try { return sendJSON(res, 200, await removeSchedule(body)); }
    catch (e) { return sendJSON(res, 409, { error: short(e.message, 300) }); }
  },
  async "/api/open"({ res, body }) {
    let target;
    try { target = new URL(String(body.url || "")); } catch { return sendJSON(res, 400, { error: L("panel.invalid_link") }); }
    if (!["http:", "https:"].includes(target.protocol)) return sendJSON(res, 400, { error: L("panel.i_only_open_web_links") });
    spawn(process.platform === "darwin" ? "open" : "xdg-open", [target.href], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
    return sendJSON(res, 200, { ok: true });
  },
  // The program that shows code: one of /api/editors by its id, or "" for none.
  async "/api/editor"({ res, body }) {
    if (typeof body.id !== "string" || !setEditor(body.id)) return sendJSON(res, 400, { error: L("panel.invalid_value") });
    return sendJSON(res, 200, { ok: true, codeEditor: editorNow() });
  },
  // Days an archived task is kept before it is deleted by itself (0: never). Preferences → Proyectos.
  async "/api/archive-days"({ res, body }) {
    if (!Number.isInteger(body.days) || body.days < 0 || body.days > 3650) return sendJSON(res, 400, { error: L("panel.invalid_value") });
    saveConfig({ archiveDays: body.days });
    purgeOldArchived(body.days);
    return sendJSON(res, 200, { ok: true });
  },
  // Suggested next messages near the plan's limit: on or off (Preferences → Modelo).
  async "/api/suggestions"({ res, body }) {
    if (typeof body.nearLimit !== "boolean") return sendJSON(res, 400, { error: L("panel.invalid_value") });
    if (body.nearLimit !== (panelConfig.suggestNearLimit === true)) {
      saveConfig({ suggestNearLimit: body.nearLimit });
      // It is set when Claude Code starts: idle tasks start again with their next message; busy ones keep theirs until they close.
      for (const c of chats.values()) { const rt = runtime.get(c.id); if (rt && c.status === "idle" && !runningNow(c).procs) rt.input.close(); }
    }
    return sendJSON(res, 200, { ok: true, nearLimit: body.nearLimit });
  },
  // The departments' review of a Jira task's PR (Preferences → Tareas): auto, manual or off.
  async "/api/dept-review"({ res, body }) {
    if (!REVIEW_MODES.includes(body.mode)) return sendJSON(res, 400, { error: L("panel.invalid_value") });
    saveConfig({ deptReview: body.mode });
    return sendJSON(res, 200, { ok: true, mode: body.mode });
  },
  // How much of the computer the teams may use, all together (Preferences → Tareas). What is open keeps its cores until it closes.
  async "/api/teams-pc"({ res, body }) {
    if (!PC_LEVELS.includes(body.level)) return sendJSON(res, 400, { error: L("panel.invalid_value") });
    saveConfig({ teamsPc: body.level });
    await limitTeams();
    return sendJSON(res, 200, { ok: true, level: body.level });
  },
  // Who uses this panel (the select in the top bar's ⋯ menu): dev, qa, em or pm. It changes what the page puts first.
  async "/api/role"({ res, body }) {
    const role = String(body.role || "");
    // Empty: whatever the team's document says.
    if (role && !ROLES.has(role)) return sendJSON(res, 400, { error: L("panel.invalid_role") });
    const was = myRole();
    saveConfig({ role });
    // The team's skills follow the role: everyone's plus this role's.
    try { buildTeams(); } catch {}
    // Product has no GitHub: whoever stops being product gets it now, not in five minutes.
    if (was === "pm" && myRole() !== "pm") signalsSweep().catch(() => {});
    return sendJSON(res, 200, { ok: true, role: myRole(), team: teamStatus() });
  },
  // Figma: the token goes from the form to a 0600 file, checked against Figma first.
  async "/api/projects/lang"({ res, body }) {
    const project = String(body.project || ""), lang = String(body.lang || "");
    const known = async () => (await projectsNow()).some((p) => p.name === project);
    if (!(await known()) && !(invalidateGit(), await known())) return sendJSON(res, 404, { error: L("common.project_doesnt_exist") });
    if (lang && !LANGS.has(lang)) return sendJSON(res, 400, { error: L("panel.not_valid_language") });
    const map = { ...panelConfig.publishLang };
    if (lang) map[project] = lang; else delete map[project];
    saveConfig({ publishLang: map });
    return sendJSON(res, 200, { ok: true });
  },
  // Whether the quality report goes to the PR on its own in this project (it does unless told not to).
  async "/api/projects/quality-pr"({ res, body }) {
    const project = String(body.project || "");
    if (typeof body.auto !== "boolean") return sendJSON(res, 400, { error: L("panel.invalid_value") });
    if (!(await projectsNow()).some((p) => p.name === project)) return sendJSON(res, 404, { error: L("common.project_doesnt_exist") });
    const map = { ...panelConfig.qualityAutoPr };
    if (body.auto) delete map[project]; else map[project] = false;
    saveConfig({ qualityAutoPr: map });
    return sendJSON(res, 200, { ok: true });
  },
  // Reads the projects folder again now (Preferences → Proyectos).
  async "/api/projects/refresh"({ res }) {
    invalidateGit();
    return sendJSON(res, 200, { ok: true, projects: (await refreshProjects()).length });
  },
  // Deletes a project's folder. Without `seen` it only says what would be lost, for the page to ask first.
  async "/api/projects/delete"({ res, body }) {
    const project = String(body.project || "");
    try {
      if (typeof body.seen !== "string") return sendJSON(res, 200, await projectLoss(project));
      await deleteProject(project, body.seen);
      return sendJSON(res, 200, { ok: true });
    } catch (e) { return sendJSON(res, e.status || 409, { error: short(e.message, 300) }); }
  },
};
