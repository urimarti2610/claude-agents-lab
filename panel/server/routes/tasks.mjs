// Creating, importing and reading tasks.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chats, runtime, save, summary } from "../chats.mjs";
import { listCommands, listModels } from "../claude-info.mjs";
import { archivedWorktrees, copyDir, deleteArchived, inRepoQueue, openIn, purgeWorktrees, removeCopy } from "../copies.mjs";
import { handOver, planQa, qaTask } from "../delivery-flow.mjs";
import { broadcast } from "../events.mjs";
import { purgeUploads } from "../files.mjs";
import { chatGit, gitAction } from "../git-state.mjs";
import { BRANCH_RE, git, gitRun } from "../git.mjs";
import { sendJSON } from "../http.mjs";
import { L } from "../i18n.mjs";
import { draftOf, startWith } from "../messages.mjs";
import { createChat, estadoOf, jiraOf, qaOf, triageOf } from "../new-chat.mjs";
import { modelOf, sourcesOf } from "../options.mjs";
import { invalidateGit, locate, projectTarget, projects } from "../projects.mjs";
import { SID_RE, importSession, terminalSessions } from "../sessions.mjs";
import { termOpen } from "../terminal.mjs";
import { short } from "../util.mjs";

export const get = {
  async "/api/commands"({ res, url }) {
    const chat = chats.get(url.searchParams.get("chat") || "");
    const proj = !chat && projects().find((p) => p.name === url.searchParams.get("project"));
    const cwd = chat?.cwd || proj?.path;
    if (!cwd) return sendJSON(res, 404, { error: L("new_task.i_cant_find_project") });
    try { return sendJSON(res, 200, { commands: await listCommands(cwd) }); }
    catch (e) { return sendJSON(res, 502, { error: short(e.message, 200) }); }
  },
  async "/api/models"({ res }) {
    try { return sendJSON(res, 200, { models: await listModels() }); }
    catch (e) { return sendJSON(res, 502, { error: L("new_task.could_not_read_list_models") + short(e.message, 200) }); }
  },
  async "/api/chats/:id"({ res, url, parts }) {
    const c = chats.get(parts[2]);
    if (!c) return sendJSON(res, 404, { error: L("new_task.does_not_exist") });
    // ?tail=N: only the last N entries, so opening a long task does not ship and paint all of it.
    // logTotal and msgCount describe the whole log; the page asks for the rest when you want it.
    const tail = Number(url.searchParams.get("tail")) || 0;
    if (c.delivery?.prs?.length && Date.now() - (c.delivery.t || 0) > 60_000) handOver(c); // merged meanwhile? (answers later, as an event)
    if (qaTask(c) && !c.archived && Date.now() - (c.delivery?.ticket?.t || 0) > 60_000) planQa(c);
    const log = tail > 0 ? c.log.slice(-tail) : c.log;
    const msgCount = c.log.reduce((n, e) => n + (e.t === "user" || e.t === "claude" ? 1 : 0), 0);
    return sendJSON(res, 200, { ...summary(c), draft: c.draft || null, agents: c.agents, ...(await chatGit(c)), log, logTotal: c.log.length, msgCount });
  },
  async "/api/sessions"({ res }) {
    try {
      return sendJSON(res, 200, { sessions: await terminalSessions() });
    } catch (e) {
      return sendJSON(res, 500, { error: L("new_task.cant_read_sessions") + short(e.message, 200) });
    }
  },
  async "/api/archived"({ res }) {
    const list = [...chats.values()].filter((c) => c.archived).sort((a, b) => b.updated - a.updated)
      .map((c) => ({ id: c.id, title: c.title, project: c.project, repo: locate(c.cwd).repo || "", updated: c.updated, turns: c.turns || 0 }));
    const worktrees = archivedWorktrees().map(({ path: p, branch, project }) => ({ path: p, branch, project }));
    return sendJSON(res, 200, { chats: list, worktrees });
  },
  async "/api/chats/:id/term"({ req, res, parts }) {
    const c = chats.get(parts[2]);
    if (!c) return sendJSON(res, 404, { error: L("new_task.does_not_exist") });
    const t = termOpen(c);
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify({ d: t.backlog.join("") })}\n\n`);
    t.clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      t.clients.delete(res);
    });
    return;
  },
};

export const post = {
  async "/api/purge-worktrees"({ res, body }) {
    // One copy in the way of a new task ({project, repo, branch}): only when no open task uses it.
    if (body.branch) {
      let proj;
      try { ({ target: proj } = projectTarget(String(body.project || ""), String(body.repo || ""))); }
      catch (e) { return sendJSON(res, 400, { error: e.message }); }
      const branch = String(body.branch);
      if (!proj || !BRANCH_RE.test(branch)) return sendJSON(res, 400, { error: L("common.invalid_branch_name") });
      const dir = copyDir(proj.path, branch);
      const err = await inRepoQueue(proj.path, async () => {
        if (!fs.existsSync(dir)) return "";
        if (openIn(dir)) return L("new_task.open_task_uses_copy");
        try { await removeCopy(dir); } catch (e) { return L("new_task.not_deleted") + short(e.message, 160); }
        for (const c of chats.values()) if (c.worktree?.path === dir) { c.worktree = { ...c.worktree, repo: proj.path, removed: true }; save(c); }
        return "";
      });
      invalidateGit();
      return err ? sendJSON(res, 409, { error: err }) : sendJSON(res, 200, { ok: true });
    }
    try { return sendJSON(res, 200, await purgeWorktrees()); }
    catch (e) { return sendJSON(res, 500, { error: short(e.message, 300) }); }
  },
  // Deletes for good the archived tasks the person had on screen ({ids}); one archived or reactivated since then stays.
  async "/api/delete-archived"({ res, body }) {
    if (!Array.isArray(body.ids)) return sendJSON(res, 400, { error: L("panel.invalid_value") });
    let deleted = 0;
    const kept = new Map();
    for (const id of body.ids) {
      const chat = chats.get(id);
      if (!chat?.archived) continue;
      const r = await deleteArchived(chat);
      if (r.deleted) deleted++;
      for (const k of r.kept) kept.set(k.path, k);
    }
    purgeUploads();
    return sendJSON(res, 200, { deleted, kept: [...kept.values()] });
  },
  // New task
  async "/api/chats"({ res, body }) {
    invalidateGit();
    let ws, proj;
    try { ({ proj: ws, target: proj } = projectTarget(body.project, String(body.repo || ""))); }
    catch (e) { return sendJSON(res, 400, { error: e.message }); }
    let branch = String(body.branch || "").trim();
    // Workspace root: Claude sees every repo, but there is no git there to branch or copy.
    if (!proj) {
      if (body.worktree || branch) return sendJSON(res, 400, { error: L("new_task.there_no_git_root_p", { p: ws.name }) });
      const seen = ws.repos.some((r) => r.name === body.activeRepo) ? { activeRepo: body.activeRepo } : {}; // the one selected in the page
      const chat = createChat(ws, short(body.title, 80), body.mode, { ...seen, ...jiraOf(body), ...qaOf(body), ...triageOf(body), ...estadoOf(body), ...sourcesOf(body), ...modelOf(body), ...draftOf(body), ...(typeof body.chrome === "boolean" && { chrome: body.chrome }) });
      startWith(chat, body);
      return sendJSON(res, 200, { id: chat.id });
    }
    const where = { name: ws.name, path: proj.path };
    // Another agent in the same project: its own git worktree (own folder, own branch), so they never share files.
    if (body.worktree) {
      if (!branch) branch = `agent/${new Date().toISOString().slice(5, 10)}-${crypto.randomBytes(2).toString("hex")}`;
      if (!BRANCH_RE.test(branch)) return sendJSON(res, 400, { error: L("common.invalid_branch_name") });
      if (branch === proj.branch) return sendJSON(res, 409, { error: L("new_task.b_already_main_folder_use", { b: branch }) });
      const dir = copyDir(proj.path, branch);
      // The page that asked shows how far the checkout is ("Preparando workspace… 12%"), by its own token.
      const prepare = /^[a-z0-9]{8,32}$/.test(String(body.prepare || "")) ? String(body.prepare) : "";
      let shown = -1;
      const progress = prepare ? (chunk) => {
        for (const m of String(chunk).matchAll(/Updating files:\s+(\d{1,3})%/g)) {
          const pct = Math.min(100, Number(m[1]));
          if (pct !== shown) { shown = pct; broadcast({ type: "prepare", token: prepare, pct }); }
        }
      } : null;
      // Two `git worktree add` at once in the same repo fight over .git/config.lock and one fails:
      // queue them per repo (several "Que lo arregle Claude" clicks in a row).
      const err = await inRepoQueue(proj.path, async () => {
        if (fs.existsSync(dir)) return openIn(dir) ? L("new_task.there_already_separate_copy_branch")
          : { error: L("new_task.there_already_separate_copy_branch_but"), purge: { project: ws.name, repo: proj.name, branch } };
        const exists = (await git(proj.path, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)).ok;
        // gitLong: checking out a big repo takes well over git()'s 4 s, and a killed checkout leaves a half-made copy.
        try { await gitRun(proj.path, ["worktree", "add", ...(prepare ? [] : ["--quiet"]), ...(exists ? [dir, branch] : ["-b", branch, dir])], progress); return ""; }
        catch (e) { return "git: " + short(e.message, 300); }
      });
      if (err) return sendJSON(res, 409, typeof err === "string" ? { error: err } : err);
      try {
        const local = path.join(proj.path, ".claude", "settings.local.json");
        if (fs.existsSync(local)) { fs.mkdirSync(path.join(dir, ".claude"), { recursive: true }); fs.copyFileSync(local, path.join(dir, ".claude", "settings.local.json")); }
      } catch {}
      // Keep the copies out of `git status` without touching the project's .gitignore.
      const exclude = path.join((await git(proj.path, "rev-parse", "--git-common-dir")).out, "info", "exclude");
      const abs = path.isAbsolute(exclude) ? exclude : path.join(proj.path, exclude);
      try {
        const cur = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
        if (!cur.split("\n").includes("/.claude/worktrees/")) {
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.appendFileSync(abs, (cur && !cur.endsWith("\n") ? "\n" : "") + "/.claude/worktrees/\n");
        }
      } catch {}
      const chat = createChat(where, short(body.title, 80), body.mode, { cwd: dir, worktree: { path: dir, branch }, ...jiraOf(body), ...qaOf(body), ...triageOf(body), ...estadoOf(body), ...sourcesOf(body), ...modelOf(body), ...draftOf(body), ...(typeof body.chrome === "boolean" && { chrome: body.chrome }) });
      startWith(chat, body);
      return sendJSON(res, 200, { id: chat.id });
    }
    if (branch && branch !== proj.branch) {
      if (!BRANCH_RE.test(branch)) return sendJSON(res, 400, { error: L("common.invalid_branch_name") });
      const busy = [...chats.values()].some((c) => c.cwd === proj.path && runtime.has(c.id));
      if (busy) return sendJSON(res, 409, { error: L("new_task.another_task_open_p_switching", { p: proj.name, b: proj.branch }) });
      const exists = (await git(proj.path, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)).ok;
      const r = await (exists ? git(proj.path, "switch", branch) : git(proj.path, "switch", "-c", branch));
      if (!r.ok) return sendJSON(res, 409, { error: "git: " + r.out });
      invalidateGit();
    }
    const chat = createChat(where, short(body.title, 80), body.mode, { ...jiraOf(body), ...qaOf(body), ...triageOf(body), ...estadoOf(body), ...sourcesOf(body), ...modelOf(body), ...draftOf(body), ...(typeof body.chrome === "boolean" && { chrome: body.chrome }) });
    startWith(chat, body);
    return sendJSON(res, 200, { id: chat.id });
  },
  // Git in a project open with no task, from the header.
  async "/api/projects/git"({ res, body }) {
    return gitAction(res, body, () => {
      const { target } = projectTarget(String(body.project || ""), String(body.repo || ""));
      if (!target) throw new Error(L("common.there_no_git_repository_here"));
      return target.path;
    });
  },
  async "/api/import"({ res, body }) {
    const sid = String(body.sessionId || "");
    if (!SID_RE.test(sid)) return sendJSON(res, 400, { error: L("new_task.invalid_session_id") });
    if ([...chats.values()].some((c) => c.sdkSessionId === sid)) return sendJSON(res, 409, { error: L("new_task.session_already_panel") });
    try {
      const chat = await importSession(sid);
      return sendJSON(res, 200, { id: chat.id });
    } catch (e) {
      return sendJSON(res, 400, { error: short(e.message, 300) });
    }
  },
};
