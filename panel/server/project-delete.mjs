// Deleting a project from Preferences: what would be lost with its folder, and deleting it.
import fs from "node:fs";
import path from "node:path";
import { chats, runtime } from "./chats.mjs";
import { DEV, HERE, panelConfig, saveConfig, tilde } from "./config.mjs";
import { broadcast } from "./events.mjs";
import { ghJSON } from "./gh.mjs";
import { git, gitLong } from "./git.mjs";
import { L } from "./i18n.mjs";
import { JIRA_LINKS_FILE, jiraLinks } from "./jira-core.mjs";
import { projectContext } from "./project-context.mjs";
import { invalidateGit, refreshProjects } from "./projects.mjs";
import { refreshProjectTeam } from "./teams.mjs";
import { writeJSON } from "./util.mjs";
import { setupBusy } from "./workspaces.mjs";

const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep);
const lines = (out) => out.split("\n").filter(Boolean).length;

// Fails with a reason when the project can't be deleted now; otherwise its folder. `name` must be one of the listed
// projects, so it is always a folder directly inside the projects folder.
async function deletable(name) {
  const proj = (await refreshProjects()).find((p) => p.name === name);
  if (!proj || path.dirname(proj.path) !== DEV) throw Object.assign(new Error(L("common.project_doesnt_exist")), { status: 404 });
  const link = fs.lstatSync(proj.path).isSymbolicLink();
  if (!link && inside(real(HERE), real(proj.path))) throw new Error(L("projects.panel_runs_from_here"));
  const open = [...chats.values()].filter((c) => (!c.archived || runtime.has(c.id)) && [c.cwd, c.worktree?.path].some((d) => d && inside(d, proj.path))).length;
  if (open) throw new Error(L("projects.open_tasks", { n: open }));
  if (setupBusy.has(name)) throw new Error(L("team.n_already_being_set_up", { n: name }));
  return { proj, link };
}

// The working folders of a repo: itself and its worktrees, wherever they are.
async function worktrees(dir) {
  const r = await git(dir, "worktree", "list", "--porcelain");
  if (!r.ok) return null;
  return [...r.out.matchAll(/^worktree (.+)$/gm)].map((m) => m[1]).filter((d) => fs.existsSync(d));
}
// What one repo has that is nowhere else. For a worktree only its own folder counts: its commits stay in the main repo.
async function repoLoss(r, root) {
  const out = { name: r.name, copy: !!r.main, changes: 0, commits: 0, stashes: 0, env: [], noRemote: false, unknown: false, outside: [] };
  const dirs = r.main ? [r.path] : await worktrees(r.path);
  if (!dirs) return { ...out, unknown: true };
  for (const d of dirs) {
    if (!inside(real(d), root)) { out.outside.push(tilde(d)); continue; }
    const s = await git(d, "status", "--porcelain", "--ignored");
    if (!s.ok) { out.unknown = true; continue; }
    const all = s.out.split("\n").filter(Boolean);
    out.changes += all.filter((l) => !l.startsWith("!!")).length;
    // Ignored files are mostly rebuilt (node_modules); the ones with keys are not.
    out.env.push(...all.filter((l) => /^!! (.*\/)?\.env[^/]*$/.test(l)).map((l) => path.relative(root, path.join(real(d), l.slice(3)))));
  }
  const count = async (...args) => {
    const c = await git(r.path, ...args);
    if (!c.ok) { out.unknown = true; return 0; }
    return Number(c.out) || 0;
  };
  // An empty repo has no HEAD to count from.
  const head = (await git(r.path, "rev-parse", "--verify", "--quiet", "HEAD")).ok ? ["HEAD"] : [];
  if (r.main) {
    if (head.length) out.commits = await count("rev-list", "--count", "HEAD", "--not", "--branches", "--remotes");
    return out;
  }
  const remote = await git(r.path, "remote");
  if (!remote.ok) out.unknown = true; else out.noRemote = !remote.out;
  out.commits = await count("rev-list", "--count", ...head, "--branches", "--not", "--remotes");
  const stash = await git(r.path, "stash", "list");
  if (stash.ok) out.stashes = lines(stash.out); else out.unknown = true;
  return out;
}
export async function projectLoss(name) {
  const { proj, link } = await deletable(name);
  const root = real(proj.path);
  // A linked folder (or a repo linked inside a workspace) stays where it is: only the link goes.
  const repos = link ? [] : (proj.workspace ? proj.repos : [proj]).filter((r) => !fs.lstatSync(r.path).isSymbolicLink());
  // Worktrees of a repo in this same folder are already counted with it.
  const own = repos.filter((r) => !r.main || !inside(r.main, root));
  const loss = (await Promise.all(own.map((r) => repoLoss(r, root)))).filter((r) => r.changes || r.env.length || r.commits || r.stashes || r.noRemote || r.unknown || r.outside.length);
  const info = { name, path: tilde(proj.path), link, worktreeOf: proj.worktreeOf || "", branch: proj.worktreeOf ? proj.branch : "", loss };
  return { ...info, seen: JSON.stringify(info) };
}

// `seen`: what the person was shown. If something else would be lost by now, it is asked again.
const deleting = new Set();
export async function deleteProject(name, seen, { force = true } = {}) {
  if (deleting.has(name)) throw new Error(L("projects.already_deleting"));
  deleting.add(name);
  try {
    const now = await projectLoss(name);
    if (now.seen !== seen) throw new Error(L("projects.changed_meanwhile"));
    const { proj, link } = await deletable(name);
    if (link) fs.unlinkSync(proj.path);
    else {
      const root = real(proj.path);
      // Copies of a repo that stays: git forgets them too, or their branch would look in use. A locked one stops here.
      for (const r of proj.workspace ? proj.repos : [proj]) {
        if (!r.main || inside(r.main, root) || fs.lstatSync(r.path).isSymbolicLink() || !fs.existsSync(r.main)) continue;
        await gitLong(r.main, "worktree", "remove", ...(force ? ["--force"] : []), r.path);
      }
      await fs.promises.rm(proj.path, { recursive: true, force: true, maxRetries: 3 });
    }
    forget(name);
  } finally {
    deleting.delete(name);
    invalidateGit();
    await refreshProjects();
  }
}
// What the panel kept about it: a new folder with the same name starts clean.
function forget(name) {
  const patch = {};
  for (const k of ["sharedDoc", "publishLang", "qualityAutoPr", "skipRepos"]) {
    if (!panelConfig[k] || !(name in panelConfig[k])) continue;
    patch[k] = { ...panelConfig[k] };
    delete patch[k][name];
  }
  if (Object.keys(patch).length) saveConfig(patch);
  if (patch.sharedDoc) { projectContext.clear(name); refreshProjectTeam(name); }
  if (name in jiraLinks) { delete jiraLinks[name]; writeJSON(JIRA_LINKS_FILE, jiraLinks); }
}

// Copies (worktrees) that Claude made by itself in the projects folder, which nobody else deletes: they go once their PR
// is merged with exactly what the copy has, if nothing in them would be lost and no open task works there. An hour
// after the merge at least: whoever merged may still be finishing there. The repo and the branch stay.
const MERGED_FOR = 3600_000;
const mergedPrs = (dir, branch) => ghJSON(["pr", "list", "--head", branch, "--state", "merged", "--limit", "20", "--json", "headRefOid,mergedAt"], { cwd: dir });
export async function mergedCopiesSweep(prsOf = mergedPrs) {
  const removed = [];
  for (const p of (await refreshProjects()).filter((x) => x.worktreeOf && x.branch)) {
    try {
      const usedBy = [...chats.values()].some((c) => !c.archived && Object.values(c.repoWork || {}).some((w) => w.dir && inside(w.dir, p.path)));
      if (usedBy) continue;
      const d = await projectLoss(p.name);
      if (d.link || d.loss.length) continue;
      const head = await git(p.path, "rev-parse", "HEAD");
      const prs = head.ok && await prsOf(p.path, p.branch);
      if (!Array.isArray(prs) || !prs.some((x) => x.headRefOid === head.out && Date.now() - Date.parse(x.mergedAt) >= MERGED_FOR)) continue;
      await deleteProject(p.name, d.seen, { force: false });
      removed.push(p.name);
    } catch {} // in use, locked, or GitHub doesn't answer: it stays until the next look
  }
  if (removed.length) broadcast({ type: "copiesRemoved", names: removed });
  return removed;
}
