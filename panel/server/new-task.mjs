// Making a task from what the page (or a quick message, quick.mjs) asks for: where it works, its branch and its own copy.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chats, runtime } from "./chats.mjs";
import { copyDir, inRepoQueue, openIn } from "./copies.mjs";
import { broadcast } from "./events.mjs";
import { BRANCH_RE, git, gitRun } from "./git.mjs";
import { L } from "./i18n.mjs";
import { draftOf, startWith } from "./messages.mjs";
import { createChat, estadoOf, jiraOf, qaOf, triageOf } from "./new-chat.mjs";
import { modelOf, sourcesOf } from "./options.mjs";
import { invalidateGit, projectTarget } from "./projects.mjs";
import { short } from "./util.mjs";

// The answer, as [HTTP status, what to say]. `own`: what the panel itself notes on the task, never from the page.
// `base`, also only the panel's: the commit its own copy starts from, on a branch made (or made again) there.
export async function newTask(body, own = {}, { base = "" } = {}) {
  invalidateGit();
  let ws, proj;
  try { ({ proj: ws, target: proj } = projectTarget(body.project, String(body.repo || ""))); }
  catch (e) { return [400, { error: e.message }]; }
  let branch = String(body.branch || "").trim();
  // Workspace root: Claude sees every repo, but there is no git there to branch or copy.
  if (!proj) {
    if (body.worktree || branch) return [400, { error: L("new_task.there_no_git_root_p", { p: ws.name }) }];
    const seen = ws.repos.some((r) => r.name === body.activeRepo) ? { activeRepo: body.activeRepo } : {}; // the one selected in the page
    const chat = createChat(ws, short(body.title, 80), body.mode, { ...seen, ...jiraOf(body), ...qaOf(body), ...triageOf(body), ...estadoOf(body), ...sourcesOf(body), ...modelOf(body), ...draftOf(body), ...own, ...(typeof body.chrome === "boolean" && { chrome: body.chrome }) });
    startWith(chat, body);
    return [200, { id: chat.id }];
  }
  const where = { name: ws.name, path: proj.path };
  // Another agent in the same project: its own git worktree (own folder, own branch), so they never share files.
  if (body.worktree) {
    if (!branch) branch = `agent/${new Date().toISOString().slice(5, 10)}-${crypto.randomBytes(2).toString("hex")}`;
    if (!BRANCH_RE.test(branch)) return [400, { error: L("common.invalid_branch_name") }];
    if (branch === proj.branch) return [409, { error: L("new_task.b_already_main_folder_use", { b: branch }) }];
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
      try { await gitRun(proj.path, ["worktree", "add", ...(prepare ? [] : ["--quiet"]), ...(base ? ["--no-track", "-B", branch, dir, base] : exists ? [dir, branch] : ["-b", branch, dir])], progress); return ""; }
      catch (e) { return "git: " + short(e.message, 300); }
    });
    if (err) return [409, typeof err === "string" ? { error: err } : err];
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
    const chat = createChat(where, short(body.title, 80), body.mode, { cwd: dir, worktree: { path: dir, branch }, ...jiraOf(body), ...qaOf(body), ...triageOf(body), ...estadoOf(body), ...sourcesOf(body), ...modelOf(body), ...draftOf(body), ...own, ...(typeof body.chrome === "boolean" && { chrome: body.chrome }) });
    startWith(chat, body);
    return [200, { id: chat.id }];
  }
  if (branch && branch !== proj.branch) {
    if (!BRANCH_RE.test(branch)) return [400, { error: L("common.invalid_branch_name") }];
    const busy = [...chats.values()].some((c) => c.cwd === proj.path && runtime.has(c.id));
    if (busy) return [409, { error: L("new_task.another_task_open_p_switching", { p: proj.name, b: proj.branch }) }];
    const exists = (await git(proj.path, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)).ok;
    const r = await (exists ? git(proj.path, "switch", branch) : git(proj.path, "switch", "-c", branch));
    if (!r.ok) return [409, { error: "git: " + r.out }];
    invalidateGit();
  }
  const chat = createChat(where, short(body.title, 80), body.mode, { ...jiraOf(body), ...qaOf(body), ...triageOf(body), ...estadoOf(body), ...sourcesOf(body), ...modelOf(body), ...draftOf(body), ...own, ...(typeof body.chrome === "boolean" && { chrome: body.chrome }) });
  startWith(chat, body);
  return [200, { id: chat.id }];
}
