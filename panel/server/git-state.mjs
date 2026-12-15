// Branch, changes and git actions of a task, and the bar with every repo it works in.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { branchPr, parseStatus } from "../repos.mjs";
import { chats, runtime, touch } from "./chats.mjs";
import { DEV } from "./config.mjs";
import { checkSummary, ghCached, ghJSON, openPrs } from "./gh.mjs";
import { git, gitLong, gitStateCache } from "./git.mjs";
import { projectRepo } from "./github.mjs";
import { sendJSON } from "./http.mjs";
import { L } from "./i18n.mjs";
import { invalidateGit, locate, projectTarget, projects, projectsNow } from "./projects.mjs";
import { NO_RUN, homeRepo, qualityScopes, qualityState, repoDir } from "./quality-state.mjs";
import { short } from "./util.mjs";

async function readGitState(cwd) {
  const inside = await git(cwd, "rev-parse", "--is-inside-work-tree");
  if (!inside.ok || inside.out !== "true") return { isRepo: false, branch: "" };
  const b = await git(cwd, "branch", "--show-current");
  return { isRepo: true, branch: b.ok ? b.out : "" };
}
function gitState(cwd, fresh = false) {
  let c = gitStateCache.get(cwd);
  if (!c) gitStateCache.set(cwd, (c = { t: 0, data: null, inflight: null }));
  if (fresh || (!c.inflight && Date.now() - c.t > 15_000)) {
    const p = readGitState(cwd).then((data) => {
      if (c.inflight === p) { c.data = data; c.t = Date.now(); c.inflight = null; }
      return data;
    });
    c.inflight = p;
    if (fresh || !c.data) return p;
  }
  return c.data ? Promise.resolve(c.data) : c.inflight;
}
export async function chatGit(chat, fresh = false) {
  const { repo } = locate(chat.cwd);
  const g = await gitState(chat.cwd, fresh);
  if (!g.isRepo) {
    // Offer `git init` only in a project folder directly under ~/dev, never in ~/dev itself,
    // and never at the root of a workspace: a repo there would wrap the repos inside it.
    const ws = projects().some((p) => p.workspace && p.path === chat.cwd);
    return { branch: "", isRepo: false, repo, canInit: !ws && path.dirname(chat.cwd) === DEV && fs.existsSync(chat.cwd) };
  }
  return { branch: g.branch, isRepo: true, repo, canInit: false };
}

// Git from the header: status, fetch, pull (fast-forward only), push (never forced), switch or create a branch.
// `where` gives the folder: one of the repos of a task (`chat`), or of a project open with no task.
export async function gitAction(res, body, where, chat = null) {
  let cwd;
  try { cwd = where(); } catch (e) { return sendJSON(res, 400, { error: e.message }); }
  const op = String(body.op || "status");
  const g = (...a) => gitLong(cwd, ...a);
  const st = async () => {
    const [br, up, dirty, list] = await Promise.all([
      git(cwd, "branch", "--show-current"),
      git(cwd, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"),
      // Only tracked files: untracked ones (e.g. .claude/worktrees/) don't stop a switch; git itself refuses if one would be overwritten.
      git(cwd, "status", "--porcelain", "--untracked-files=no"),
      git(cwd, "for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"),
    ]);
    if (!br.ok) throw new Error(L("common.there_no_git_repository_here"));
    let ahead = 0, behind = 0;
    if (up.ok) {
      const c = await git(cwd, "rev-list", "--left-right", "--count", "HEAD...@{u}");
      if (c.ok) [ahead, behind] = c.out.split(/\s+/).map(Number);
    }
    return { branch: br.out, upstream: up.ok ? up.out : "", ahead, behind, changes: dirty.ok && dirty.out ? dirty.out.split("\n").length : 0, branches: list.ok ? list.out.split("\n").filter(Boolean).slice(0, 30) : [] };
  };
  try {
    if (op === "status") {
      const s = await st();
      // Git moved on outside the panel (Claude, the terminal): the cached branch of the task list is stale.
      if (gitStateCache.get(cwd)?.data?.branch !== s.branch) gitStateCache.delete(cwd);
      return sendJSON(res, 200, s);
    }
        if (chat && runtime.has(chat.id) && chat.status !== "idle") return sendJSON(res, 409, { error: L("common.working_wait_finish_stop") });
    const before = await st();
    let note;
    if (op === "fetch") { await g("fetch", "--prune"); note = L("git_state.fetched"); }
    else if (op === "pull") {
      if (!before.upstream) throw new Error(L("git_state.branch_b_does_not_track", { b: before.branch }));
      await g("pull", "--ff-only"); note = L("git_state.pulled_u", { u: before.upstream });
    } else if (op === "push") {
      if (!before.branch) throw new Error(L("git_state.not_branch"));
      await (before.upstream ? g("push") : g("push", "-u", "origin", before.branch)); note = L("git_state.pushed_b", { b: before.branch });
    } else if (op === "switch" || op === "create") {
      const b = String(body.branch || "").trim();
      if (!b || b.startsWith("-") || !(await git(cwd, "check-ref-format", "--branch", b)).ok) throw new Error(L("common.invalid_branch_name"));
      // Uncommitted changes: the person chooses to take them along (plain git switch, which refuses on conflict) or to stash them.
      const keep = before.changes ? String(body.with || "") : "";
      if (before.changes && !["carry", "stash", "discard"].includes(keep)) throw new Error(L("git_state.there_n_uncommitted_changes_choose", { n: before.changes }));
      // Another task working in the same folder would have its files changed under it.
      const busy = [...chats.values()].some((c) => c.id !== chat?.id && !c.archived && (c.cwd === cwd || Object.values(c.repoWork || {}).some((w) => w.dir === cwd)) && runtime.has(c.id) && c.status !== "idle");
      if (busy) throw new Error(L("git_state.another_task_working_folder_wait"));
      // A switch that can't work must fail before stashing or discarding anything.
      const exists = !!(await git(cwd, "for-each-ref", "--count=1", `refs/heads/${b}`, ...(op === "switch" ? [`refs/remotes/*/${b}`] : []))).out;
      if (exists !== (op === "switch")) throw new Error(L(op === "switch" ? "git_state.no_branch_b" : "git_state.branch_b_already_exists", { b }));
      // A branch can only be in one folder at a time (git worktrees): say where, before stashing or discarding anything.
      if (op === "switch") {
        const wl = (await git(cwd, "worktree", "list", "--porcelain")).out.split("\n\n");
        const other = wl.map((blk) => ({ dir: (blk.match(/^worktree (.+)$/m) || [])[1], br: (blk.match(/^branch refs\/heads\/(.+)$/m) || [])[1] }))
          .find((w) => w.br === b && w.dir && path.resolve(w.dir) !== path.resolve(cwd));
        if (other) throw new Error(L("git_state.b_already_open_another_folder", { b, d: other.dir.replace(os.homedir(), "~") }));
      }
      if (keep === "stash") await g("stash", "push", "-m", `panel: ${before.branch || "HEAD"} antes de ir a ${b}`);
      // Discard: only tracked files go back to the last commit; untracked files are left alone.
      if (keep === "discard") await g("reset", "--hard", "HEAD");
      try { await (op === "create" ? g("switch", "-c", b) : g("switch", b)); }
      catch (e) { if (keep === "stash") await g("stash", "pop").catch(() => {}); throw e; }
      note = keep === "stash" ? L("git_state.now_b_changes_stash_git", { b })
        : keep === "carry" ? L("git_state.now_b_uncommitted_changes", { b })
        : keep === "discard" ? L("git_state.changes_discarded_now_b", { b }) : L("git_state.now_b", { b });
      invalidateGit();
    } else return sendJSON(res, 400, { error: "op" });
    if (chat) touch(chat, { t: "system", icon: "git-branch", text: String(body.repo || "") ? `${body.repo}: ${note}` : note });
    return sendJSON(res, 200, { ok: true, note, ...(await st()) });
  } catch (e) {
    return sendJSON(res, 409, { error: "git: " + short(e.message, 400) });
  }
}
export async function repoBar(project, chat, picked, full) {
  const proj = (await projectsNow()).find((p) => p.name === project);
  if (!proj) throw new Error(L("common.unknown_project"));
  const names = proj.workspace ? proj.repos.map((r) => r.name) : [""], known = (n) => !!n && names.includes(n);
  if (chat) qualityScopes(chat); // a task from before this existed: finds where it worked
  const home = chat ? homeRepo(chat) : "";
  const working = [home, ...Object.keys(chat?.repoWork || {})].filter((n, i, all) => known(n) && all.indexOf(n) === i);
  const active = !proj.workspace ? "" : [chat?.activeRepo, working[0], picked, names[0]].find(known) || "";
  const shown = !proj.workspace ? [""] : known(active) && !working.includes(active) ? [...working, active] : working;
  const one = async (name) => {
    const cwd = chat ? repoDir(chat, name) : projectTarget(project, name).target?.path || proj.path;
    const st = await git(cwd, "status", "--porcelain=v2", "--branch", "--untracked-files=no");
    const out = { name, label: name || proj.name, isRepo: st.ok, working: !proj.workspace || working.includes(name), ...parseStatus(st.ok ? st.out : ""), standards: 0,
      copy: cwd !== (proj.workspace ? proj.repos.find((r) => r.name === name)?.path : proj.path) };
    try {
      const q = qualityState({ cwd, touched: [], mine: [], at: "" });
      out.standards = q.all.length;
      // Commands nobody approved yet: the page asks before the task starts, not when it ends.
      if (!q.trusted) out.untrusted = { hash: q.repo.hash, standards: q.repo.standards.filter((s) => !NO_RUN.has(s.kind)).map((s) => ({ name: s.name, run: s.run || s.start || s.url || "" })) };
    } catch {}
    if (!full || !st.ok) return out;
    try {
      const r = await projectRepo(project, name);
      if (!r) return { ...out, github: null };
      const open = await openPrs(r.repo);
      let pr = open.find((p) => p.headRefName === out.branch);
      if (pr) pr = { ...pr, state: "OPEN" };
      else if (out.branch && out.branch !== r.defaultBranch)
        pr = branchPr(await ghCached(`prb:${r.repo}:${out.branch}`, 60_000, () => ghJSON(["pr", "list", "-R", r.repo, "--head", out.branch, "--state", "all", "--limit", "5", "--json", "number,title,url,state,isDraft,reviewDecision,mergeStateStatus"])));
      return { ...out, github: { repo: r.repo, defaultBranch: r.defaultBranch, open: open.length }, pr: pr && {
        number: pr.number, title: pr.title, url: pr.url, state: pr.state, draft: pr.isDraft, review: pr.reviewDecision || "", merge: pr.mergeStateStatus || "", checks: checkSummary(pr.statusCheckRollup || undefined) } };
    } catch (e) { return { ...out, ghError: short(e.message, 200) }; }
  };
  return { project, workspace: !!proj.workspace, home, active, repos: await Promise.all(shown.map(one)),
    all: proj.workspace ? proj.repos.map((r) => ({ name: r.name, branch: r.branch })) : [] };
}
