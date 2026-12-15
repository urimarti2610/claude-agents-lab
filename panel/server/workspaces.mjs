// Repos of a shared document: find the copies you have, clone, link or skip them.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEV, panelConfig, saveConfig, tilde } from "./config.mjs";
import { L } from "./i18n.mjs";
import { projectContext, sharedDoc } from "./project-context.mjs";
import { projects } from "./projects.mjs";

export const sharedInfo = (p) => ({ url: sharedDoc(p), ...projectContext.status(p), missing: missingRepos(p).filter((r) => !r.skipped).map((r) => r.repo) });
export const sharedDocs = () => Object.fromEntries(Object.keys(panelConfig.sharedDoc || {}).map((p) => [p, sharedInfo(p)]));
export const GH_REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
export const FOLDER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
export const setupBusy = new Set();
export function freeFolderName(title) {
  const base = String(title || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "proyecto";
  for (let i = 1; i < 100; i++) {
    const n = i === 1 ? base : `${base}-${i}`;
    if (!fs.existsSync(path.join(DEV, n))) return n;
  }
  return `${base}-${Date.now()}`;
}
// owner/repo (lowercase) -> where it is already cloned: the projects folder first, then the usual places people keep
// code (~/, ~/code, ~/src…), two levels down. Only .git/config is read (no git, no network), so it is quick and works
// offline; a worktree's .git file points to its repo's config.
const CODE_ROOTS = [["dev", 2], ["code", 2], ["src", 2], ["projects", 2], ["Projects", 2], ["git", 2], ["repos", 2], ["workspace", 2], ["work", 2], ["Developer", 2], ["Documents/GitHub", 2], ["", 1]];
function githubRemote(dir) {
  let gitDir = path.join(dir, ".git");
  try {
    if (fs.statSync(gitDir).isFile()) {
      gitDir = path.resolve(dir, fs.readFileSync(gitDir, "utf8").match(/^gitdir:\s*(.+)$/m)?.[1].trim() || "");
      const common = path.join(gitDir, "commondir");
      if (fs.existsSync(common)) gitDir = path.resolve(gitDir, fs.readFileSync(common, "utf8").trim());
    }
  } catch { return ""; }
  let cfg = "";
  try { cfg = fs.readFileSync(path.join(gitDir, "config"), "utf8"); } catch { return ""; }
  const url = cfg.match(/\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/)?.[1] || "";
  return url.match(/github[\w.-]*[:/]+([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i)?.[1].toLowerCase() || "";
}
export async function clonedRepos(want = []) {
  const out = new Map(), missing = new Set(want.map((r) => r.toLowerCase()));
  if (!missing.size) return out;
  const seen = new Set();
  let budget = 4000;
  const visit = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of entries) {
      if (!missing.size || budget-- <= 0) return;
      if (!d.isDirectory() || d.name.startsWith(".") || d.name === "node_modules") continue;
      const p = path.join(dir, d.name);
      if (seen.has(p)) continue;
      seen.add(p);
      if (fs.existsSync(path.join(p, ".git"))) {
        const r = githubRemote(p);
        if (missing.has(r)) { out.set(r, p); missing.delete(r); }
      } else if (depth > 1) visit(p, depth - 1);
    }
  };
  visit(DEV, 2);
  const home = os.homedir();
  for (const [sub, depth] of CODE_ROOTS) visit(path.join(home, sub), depth);
  return out;
}
// The panel project a folder belongs to, when it is in the projects folder ("" otherwise).
export const projectOfPath = (p) => { const rel = path.relative(DEV, p); return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep)[0] : ""; };
// With gh (it knows the person's GitHub login, private repos included); plain git over HTTPS when gh is not installed.
function cloneRepo(repo, dest) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0", NO_COLOR: "1" };
    const done = (err, _out, stderr) => err ? reject(new Error(String(stderr || err.message).trim().replace(/^gh: /, ""))) : resolve();
    execFile("gh", ["repo", "clone", repo, dest, "--", "--quiet"], { cwd: DEV, timeout: 600_000, env }, (err, out, stderr) => {
      if (err?.code === "ENOENT") return execFile("git", ["clone", "--quiet", `https://github.com/${repo}.git`, dest], { cwd: DEV, timeout: 600_000, env }, done);
      done(err, out, stderr);
    });
  });
}
export const repoDest = (dir, repo) => path.join(dir, repo.split("/")[1].replace(/\.git$/, ""));
// Puts a repo inside a workspace folder: a symbolic link to the copy you already have (how "link"), or a clone.
export async function addRepo(dir, repo, how, local) {
  const dest = repoDest(dir, repo);
  if (how === "link") {
    const at = local.get(repo.toLowerCase());
    if (!at) throw new Error(L("context.i_can_no_longer_find"));
    fs.symlinkSync(at, dest, "dir");
    return L("context.linked_p", { p: tilde(at) });
  }
  try { await cloneRepo(repo, dest); } catch (e) { fs.rmSync(dest, { recursive: true, force: true }); throw e; }
  return "";
}
// The repos a project's document lists and the project doesn't have: someone added one after you set it up.
// `skipped` ones were left out on purpose (panelConfig.skipRepos): the context view still offers them, nothing else does.
export function missingRepos(project) {
  const listed = projectContext.status(project).repos.filter((r) => GH_REPO_RE.test(r));
  const proj = listed.length && projects().find((p) => p.name === project);
  if (!proj) return [];
  const have = new Set((proj.workspace ? proj.repos : [proj]).map((r) => githubRemote(r.path)));
  const skip = new Set(panelConfig.skipRepos?.[project] || []);
  return listed.filter((r) => !have.has(r.toLowerCase())).map((repo) => ({ repo, skipped: skip.has(repo) }));
}
export function skipRepos(project, repos) {
  const map = { ...panelConfig.skipRepos };
  if (repos.length) map[project] = repos; else delete map[project];
  saveConfig({ skipRepos: map });
}
