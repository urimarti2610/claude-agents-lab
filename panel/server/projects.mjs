// The projects and workspaces in the projects folder.
import fs from "node:fs";
import path from "node:path";
import { DEV, panelConfig } from "./config.mjs";
import { git, gitStateCache } from "./git.mjs";
import { L } from "./i18n.mjs";

// A project is a folder directly under the projects folder (DEV, ~/dev by default): either a git repo, or a "workspace"
// (no .git of its own) holding several repos one level down, e.g. frontend + backend + shopify app.
// A sub-folder that is a git worktree of a sibling is listed as such (`worktreeOf`), not as another repo.
async function repoInfo(name, p) {
  const [common, branch, last] = await Promise.all([
    git(p, "rev-parse", "--path-format=absolute", "--git-common-dir"),
    git(p, "branch", "--show-current"),
    git(p, "log", "-1", "--format=%ct"),
  ]);
  // Real paths on both sides: a repo linked into a workspace (a symbolic link) is that repo, not a worktree of it.
  const real = (x) => { try { return fs.realpathSync(x); } catch { return x; } };
  const main = common.ok ? real(path.dirname(common.out)) : real(p);
  return { name, path: p, branch: branch.out, lastCommit: Number(last.out) || 0, ...(main !== real(p) ? { worktreeOf: path.basename(main), main } : { worktreeOf: null }) };
}
// The project list is served from memory and refreshed in the background once it is 10 s old,
// so no request waits on the git scan of every repo in ~/dev.
export let projectsCache = { t: 0, data: [], inflight: null };
export function refreshProjects() {
  // A scan of a projects folder that was changed meanwhile is thrown away, and the new one starts.
  if (!projectsCache.inflight || projectsCache.root !== DEV) {
    const root = DEV;
    const run = projectsCache.inflight = scanProjects()
      .then((data) => { if (root === DEV) { projectsCache.data = data; projectsCache.t = Date.now(); } return data; })
      .finally(() => { if (projectsCache.inflight === run) projectsCache.inflight = null; });
    projectsCache.root = root;
  }
  return projectsCache.inflight;
}
export function projects() {
  if (Date.now() - projectsCache.t >= 10_000) refreshProjects().catch(() => {});
  return projectsCache.data;
}
// Same, but waits for the scan on first use and right after an invalidation (a branch switch, a git init).
export async function projectsNow() {
  if (!projectsCache.t) await refreshProjects();
  return projectsCache.data;
}
// Something changed a repo's branch or created one: forget what we knew about git.
export function invalidateGit() {
  projectsCache.t = 0;
  gitStateCache.clear();
}
async function scanProjects() {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(DEV).sort(); } catch { return out; } // the folder was moved or deleted
  for (const name of names) {
    const p = path.join(DEV, name);
    let st;
    try { st = fs.statSync(p); } catch { continue; }
    if (!st.isDirectory() || name.startsWith(".")) continue;
    if (fs.existsSync(path.join(p, ".git"))) {
      const r = await repoInfo(name, p);
      out.push({ name, path: p, branch: r.branch, lastCommit: r.lastCommit, ...(r.worktreeOf && { worktreeOf: r.worktreeOf, main: r.main }) });
      continue;
    }
    let subs = [];
    try { subs = fs.readdirSync(p, { withFileTypes: true }); } catch { continue; }
    const repos = (await Promise.all(subs
      .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !d.name.startsWith(".") && fs.existsSync(path.join(p, d.name, ".git")))
      .map((d) => repoInfo(d.name, path.join(p, d.name)))))
      .sort((a, b) => a.name.localeCompare(b.name));
    // A folder with no repo counts when it has a shared document: a workspace with only the project's context
    // (e.g. for someone in product with no GitHub access), worked on from its root.
    if (!repos.length && !panelConfig.sharedDoc?.[name]) continue;
    out.push({ name, path: p, branch: "", workspace: true, repos, lastCommit: repos.length ? Math.max(...repos.map((r) => r.lastCommit)) : 0 });
  }
  out.sort((a, b) => b.lastCommit - a.lastCommit);
  return out;
}
// The git folder a request is about: the project itself, or one repo of a workspace.
// `repo` empty on a workspace means its root (no git there).
export function projectTarget(projectName, repo) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) throw new Error(L("common.unknown_project"));
  if (!proj.workspace) return { proj, target: proj };
  if (!repo) return { proj, target: null };
  const target = proj.repos.find((r) => r.name === repo);
  if (!target) throw new Error(L("projects.r_not_repo_p", { r: repo, p: proj.name }));
  return { proj, target };
}
// Top-level ~/dev folder a path belongs to (the project), and the workspace repo inside it, if any.
export function locate(dir) {
  const rel = path.relative(DEV, dir);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return { project: path.basename(dir), repo: "" };
  const [project] = rel.split(path.sep);
  const proj = projects().find((p) => p.name === project);
  const repo = proj?.workspace ? proj.repos.find((r) => dir === r.path || dir.startsWith(r.path + path.sep))?.name || "" : "";
  return { project, repo };
}
