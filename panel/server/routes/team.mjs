// The team's document and each project's shared context, with Figma.
import fs from "node:fs";
import path from "node:path";
import * as quality from "../../quality.mjs";
import { skillChanges } from "../../team.mjs";
import { DEV, panelConfig, saveConfig, tilde } from "../config.mjs";
import { FIGMA_CONFIG, figmaConfig } from "../figma.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { linkJiraFromDoc } from "../jira-panel.mjs";
import { projectContext, sharedDoc } from "../project-context.mjs";
import { invalidateGit, projectsNow } from "../projects.mjs";
import { TEAM_DIR, briefSkip, globalTeam, projectTeams, refreshProjectTeam, refreshProjectTeams, setTeam, setTeamError, team, teamSkillsOn, teamStatus, teamSync } from "../teams.mjs";
import { short } from "../util.mjs";
import { FOLDER_RE, GH_REPO_RE, addRepo, clonedRepos, freeFolderName, missingRepos, projectOfPath, repoDest, setupBusy, sharedInfo, skipRepos } from "../workspaces.mjs";

export const get = {
  async "/api/figma/status"({ res }) {
    const c = figmaConfig();
    return sendJSON(res, 200, c ? { configured: true, handle: c.handle || "" } : { configured: false });
  },
};

export const post = {
  // The team's document: link (or unlink with url ""), check it now, or read one skill.
  async "/api/team"({ res, body }) {
    const action = String(body.action || "");
    try {
      if (action === "link") {
        const link = String(body.url || "").trim();
        if (link.length > 2000) return sendJSON(res, 400, { error: L("team.link_too_long") });
        if (!link) {
          saveConfig({ teamDoc: "" });
          setTeam(null); setTeamError("");
          fs.rmSync(TEAM_DIR, { recursive: true, force: true });
          refreshProjectTeams();
          return sendJSON(res, 200, { ok: true, team: null });
        }
        // Saved only once it could be read.
        const prev = panelConfig.teamDoc;
        saveConfig({ teamDoc: link });
        try { await teamSync(true); } catch (e) { saveConfig({ teamDoc: prev || "" }); setTeamError(""); throw e; }
        if (!team.skills.length) return sendJSON(res, 200, { ok: true, team: teamStatus(), warning: L("team.document_no_sections_give_each") });
      } else if (action === "sync") {
        if (!panelConfig.teamDoc) return sendJSON(res, 400, { error: L("team.no_team_document_yet") });
        await teamSync(true);
      } else if (action === "project") {
        const t = teamStatus(String(body.project || "-"));
        return t ? sendJSON(res, 200, t) : sendJSON(res, 404, { error: L("common.project_doesnt_exist") });
      } else if (action === "skill") {
        const project = String(body.project || "");
        const s = (project ? projectTeams.get(project) : globalTeam())?.skills.find((x) => x.name === String(body.name || ""));
        if (!s) return sendJSON(res, 404, { error: L("team.skill_doesnt_exist") });
        return sendJSON(res, 200, { name: s.name, title: s.title, role: s.role, body: s.body });
      } else return sendJSON(res, 400, { error: "action" });
    } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    return sendJSON(res, 200, { ok: true, team: teamStatus() });
  },
  // Set up a workspace from a shared document: first what it would take (plan), then do it (setup):
  // a folder in the projects folder, each repo the document lists cloned inside, and the document linked to it.
  async "/api/context/plan"({ res, body }) {
    const link = String(body.url || "").trim();
    if (!link || link.length > 2000) return sendJSON(res, 400, { error: L("team.paste_link_document") });
    let doc;
    try { doc = await projectContext.preview(link); } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    const name = freeFolderName(doc.title);
    const list = doc.repos.filter((r) => GH_REPO_RE.test(r));
    const local = await clonedRepos(list);
    const repos = list.map((r) => { const at = local.get(r.toLowerCase()) || ""; return { repo: r, elsewhere: at ? tilde(at) : "", project: at ? projectOfPath(at) : "" }; });
    // Every repo already lives in one project of the panel: link the document there instead of a second copy.
    const owners = new Set(repos.map((r) => r.project));
    const only = repos.length && owners.size === 1 && !owners.has("") ? [...owners][0] : "";
    // So is a project that already has this very document, even if the document has grown: its context view offers the rest.
    const mine = only || (await projectsNow()).find((p) => panelConfig.sharedDoc?.[p.name] === link)?.name || "";
    const existing = mine ? { name: mine, linked: panelConfig.sharedDoc?.[mine] || "", missing: repos.filter((r) => r.project !== mine && missingRepos(mine).some((m) => m.repo === r.repo)).length } : null;
    return sendJSON(res, 200, { title: doc.title, url: doc.url, links: doc.links, name, root: tilde(DEV), repos, existing });
  },
  async "/api/context/setup"({ res, body }) {
    const link = String(body.url || "").trim(), name = String(body.name || "").trim();
    // Each repo is cloned, or, with how "link", the copy you already have is linked in (a symbolic link: same folder,
    // same branches; the panel looks it up again here, a path never comes from the page).
    const repos = (Array.isArray(body.repos) ? body.repos : []).map((r) => (typeof r === "string" ? { repo: r, how: "clone" } : { repo: String(r?.repo || ""), how: r?.how === "link" ? "link" : "clone" }))
      .filter((r) => GH_REPO_RE.test(r.repo)).slice(0, 30);
    if (!link || link.length > 2000) return sendJSON(res, 400, { error: L("team.paste_link_document") });
    if (!FOLDER_RE.test(name)) return sendJSON(res, 400, { error: L("team.folder_name_can_only_letters") });
    const dir = path.join(DEV, name);
    let existing = [];
    try { existing = fs.readdirSync(dir); } catch {}
    if (fs.existsSync(dir) && (!fs.statSync(dir).isDirectory() || existing.some((f) => !f.startsWith(".")))) return sendJSON(res, 409, { error: L("team.there_already_folder_n_things", { n: name }) });
    if (setupBusy.has(name)) return sendJSON(res, 409, { error: L("team.n_already_being_set_up", { n: name }) });
    setupBusy.add(name);
    try {
      // The document must be readable before anything is created.
      let doc;
      try { doc = await projectContext.preview(link); } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
      fs.mkdirSync(dir, { recursive: true });
      const results = [];
      const local = repos.some((r) => r.how === "link") ? await clonedRepos(repos.filter((r) => r.how === "link").map((r) => r.repo)) : new Map();
      for (const { repo: r, how } of repos) {
        if (fs.existsSync(repoDest(dir, r))) { results.push({ repo: r, ok: true, note: L("team.already_there") }); continue; }
        try { results.push({ repo: r, ok: true, note: await addRepo(dir, r, how, local) }); }
        catch (e) { results.push({ repo: r, ok: false, error: short(e.message, 300) }); }
      }
      // What was left out on purpose is not announced as missing later.
      skipRepos(name, doc.repos.filter((r) => !repos.some((x) => x.repo === r)));
      const map = { ...panelConfig.sharedDoc, [name]: link };
      saveConfig({ sharedDoc: map });
      invalidateGit();
      let syncError = "";
      try { await projectContext.sync(name, link, { force: true }); linkJiraFromDoc(name); } catch (e) { syncError = short(e.message, 300); }
      return sendJSON(res, 200, { ok: true, name, path: tilde(dir), results, syncError });
    } finally { setupBusy.delete(name); }
  },
  // Repos the document lists and the project doesn't have: the list (with the copy you may already have somewhere else),
  // adding one (link to that copy, or clone), or leaving it out.
  async "/api/context/missing"({ res, url, body }) {
    const project = String(body.project || "");
    const proj = (await projectsNow()).find((p) => p.name === project);
    if (!proj || !sharedDoc(project)) return sendJSON(res, 404, { error: L("team.project_no_shared_document") });
    const missing = missingRepos(project);
    if (url.pathname === "/api/context/missing") {
      const local = await clonedRepos(missing.map((r) => r.repo));
      // A project that is one repo can't hold others inside: those need a folder for all of them.
      return sendJSON(res, 200, { workspace: !!proj.workspace, url: sharedDoc(project), repos: missing.map((r) => ({ ...r, elsewhere: local.has(r.repo.toLowerCase()) ? tilde(local.get(r.repo.toLowerCase())) : "" })) });
    }
    const repo = String(body.repo || ""), how = String(body.how || "");
    if (!missing.some((r) => r.repo === repo)) return sendJSON(res, 404, { error: L("team.p_not_missing_repo", { p: project }) });
    if (!["link", "clone", "skip"].includes(how)) return sendJSON(res, 400, { error: "how" });
    const others = (panelConfig.skipRepos?.[project] || []).filter((r) => r !== repo);
    if (how === "skip") { skipRepos(project, [...others, repo]); return sendJSON(res, 200, { ok: true }); }
    if (!proj.workspace) return sendJSON(res, 400, { error: L("team.p_single_repo_set_up", { p: project }) });
    if (setupBusy.has(project)) return sendJSON(res, 409, { error: L("team.n_already_being_set_up", { n: project }) });
    if (fs.existsSync(repoDest(proj.path, repo))) return sendJSON(res, 409, { error: L("team.there_already_folder_n_p", { n: path.basename(repoDest(proj.path, repo)), p: project }) });
    setupBusy.add(project);
    try { await addRepo(proj.path, repo, how, how === "link" ? await clonedRepos([repo]) : new Map()); }
    catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    finally { setupBusy.delete(project); }
    skipRepos(project, others);
    invalidateGit();
    await projectsNow();
    return sendJSON(res, 200, { ok: true });
  },
  // The local copy of a project's context, to look at it: the list of files, or one of them.
  async "/api/context/files"({ res, url, body }) {
    const project = String(body.project || "");
    if (!panelConfig.sharedDoc?.[project]) return sendJSON(res, 404, { error: L("team.project_no_shared_document") });
    const list = projectContext.files(project);
    if (!list) return sendJSON(res, 404, { error: L("common.no_local_copy_yet_press") });
    if (url.pathname === "/api/context/files") return sendJSON(res, 200, { ...list, folder: tilde(list.folder), status: projectContext.status(project), review: projectContext.review(project, briefSkip(project)) });
    try { return sendJSON(res, 200, { file: String(body.file || ""), content: projectContext.read(project, String(body.file || "")) }); }
    catch (e) { return sendJSON(res, 404, { error: short(e.message, 300) }); }
  },
  // Shared project context: link (or unlink, with url "") a team document, check it now, or forget the local copy.
  async "/api/context"({ res, body }) {
    const project = String(body.project || ""), action = String(body.action || "");
    const known = async () => (await projectsNow()).some((p) => p.name === project);
    if (!(await known()) && !(invalidateGit(), await known())) return sendJSON(res, 404, { error: L("common.project_doesnt_exist") });
    const map = { ...panelConfig.sharedDoc };
    const before = teamSkillsOn(project);
    try {
      if (action === "link") {
        const link = String(body.url || "").trim();
        if (link.length > 2000) return sendJSON(res, 400, { error: L("team.link_too_long") });
        if (!link) {
          delete map[project];
          saveConfig({ sharedDoc: map });
          projectContext.clear(project); refreshProjectTeam(project);
          return sendJSON(res, 200, { ok: true, shared: null });
        }
        // Saved only once the document could be read: a typo or a page without access is said right away.
        await projectContext.sync(project, link, { force: link !== map[project] });
        map[project] = link;
        saveConfig({ sharedDoc: map });
        refreshProjectTeam(project);
        linkJiraFromDoc(project);
      } else if (action === "sync") {
        if (!map[project]) return sendJSON(res, 400, { error: L("team.project_no_shared_document") });
        await projectContext.sync(project, map[project]);
        // Its skills may come, all or some, from the document in Preferences → Equipo.
        const own = projectTeams.get(project), base = globalTeam();
        if (panelConfig.teamDoc && (!own || !base || own.url === base.url)) await teamSync().catch(() => {});
      } else if (action === "clear") {
        projectContext.clear(project); refreshProjectTeam(project);
      } else return sendJSON(res, 400, { error: "action" });
    } catch (e) {
      return sendJSON(res, 400, { error: short(e.message, 300) });
    }
    return sendJSON(res, 200, { ok: true, shared: map[project] ? sharedInfo(project) : null, skills: skillChanges(before, teamSkillsOn(project)) });
  },
  async "/api/figma/config"({ res, body }) {
    const token = String(body.token || "").trim();
    if (!token || token.length > 500 || /\s/.test(token)) return sendJSON(res, 400, { error: L("team.paste_whole_token") });
    let me;
    try { me = await quality.figmaMe(token, L); } catch (e) { return sendJSON(res, 400, { error: short(e.message, 300) }); }
    fs.mkdirSync(path.dirname(FIGMA_CONFIG), { recursive: true, mode: 0o700 });
    fs.writeFileSync(FIGMA_CONFIG, JSON.stringify({ token, handle: me.handle || me.email || "" }), { mode: 0o600 });
    fs.chmodSync(FIGMA_CONFIG, 0o600);
    return sendJSON(res, 200, { ok: true, handle: me.handle || me.email || "" });
  },
  async "/api/figma/disconnect"({ res }) {
    fs.rmSync(FIGMA_CONFIG, { force: true });
    return sendJSON(res, 200, { ok: true });
  },
};
post["/api/context/repo"] = post["/api/context/missing"];
post["/api/context/file"] = post["/api/context/files"];
