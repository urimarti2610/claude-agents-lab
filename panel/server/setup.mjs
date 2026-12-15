// First-run setup: projects folder, GitHub and Jira.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { modelsCache } from "./caches.mjs";
import { DEV, ROOT_FROM_ENV, expandHome, panelConfig, saveConfig, setDEV, tilde } from "./config.mjs";
import { L } from "./i18n.mjs";
import { jiraConfig } from "./jira-core.mjs";
import { invalidateGit, projectsCache } from "./projects.mjs";
import { short } from "./util.mjs";

// A folder the person typed or picked: absolute (~ allowed), existing, a directory. Returns the resolved path.
export function folderFrom(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > 1000 || s.includes("\0") || !(s.startsWith("/") || s.startsWith("~"))) throw new Error(L("setup.type_full_path_folder"));
  const abs = path.resolve(expandHome(s));
  let st;
  try { st = fs.statSync(abs); } catch { throw new Error(L("setup.cant_find_folder")); }
  if (!st.isDirectory()) throw new Error(L("setup.not_folder"));
  return abs;
}
const hasGit = (p) => { try { return fs.existsSync(path.join(p, ".git")); } catch { return false; } };
// Sub-folders of a folder, for the folder picker: name, whether it is a git repo, and how many repos it holds
// one level down (a good projects folder holds several).
export function listDirs(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { throw new Error(L("setup.cant_read_folder")); }
  const dirs = entries.filter((d) => !d.name.startsWith(".") && (d.isDirectory() || (d.isSymbolicLink() && (() => { try { return fs.statSync(path.join(dir, d.name)).isDirectory(); } catch { return false; } })())))
    .map((d) => d.name).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })).slice(0, 400);
  return {
    path: dir, label: tilde(dir), parent: path.dirname(dir) !== dir ? path.dirname(dir) : null, home: os.homedir(),
    git: hasGit(dir), repos: dirs.filter((n) => hasGit(path.join(dir, n))).length,
    dirs: dirs.map((name) => ({ name, path: path.join(dir, name), git: hasGit(path.join(dir, name)) })),
  };
}
// Usual places for code, to offer in the wizard: the ones that exist, with how many repos each holds.
function rootSuggestions() {
  const h = os.homedir();
  const cands = [DEV, ...["dev", "code", "Code", "projects", "Projects", "src", "repos", "git", "workspace", "Developer", "Documents/GitHub", "Documents/code", "go/src"].map((d) => path.join(h, d))];
  const out = [];
  for (const p of [...new Set(cands)]) {
    try { if (!fs.statSync(p).isDirectory()) continue; } catch { continue; }
    let repos = 0;
    try { repos = fs.readdirSync(p, { withFileTypes: true }).filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !d.name.startsWith(".") && hasGit(path.join(p, d.name))).length; } catch {}
    out.push({ path: p, label: tilde(p), repos, current: p === DEV });
  }
  return out;
}
// `gh` installed and logged in? Who as? Never shows or sends the token.
function ghStatus() {
  return new Promise((resolve) => {
    execFile("gh", ["api", "user", "--jq", ".login"], { timeout: 10_000, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (err?.code === "ENOENT") return resolve({ installed: false, loggedIn: false });
      if (err) return resolve({ installed: true, loggedIn: false, error: short(stderr || err.message, 200).replace(/^gh: /, "") });
      resolve({ installed: true, loggedIn: true, user: String(stdout).trim() });
    });
  });
}
export async function setupState() {
  const cfg = jiraConfig();
  let rootOk = false;
  try { rootOk = fs.statSync(DEV).isDirectory(); } catch {}
  return {
    onboarded: !!panelConfig.onboarded, root: DEV, rootLabel: tilde(DEV), rootOk, rootLocked: ROOT_FROM_ENV,
    suggestions: rootSuggestions(), gh: await ghStatus(), jira: cfg ? { configured: true, site: cfg.site, email: cfg.email } : { configured: false },
  };
}
export function setRoot(raw) {
  if (ROOT_FROM_ENV) throw new Error(L("setup.projects_folder_fixed_claude_panel"));
  const abs = folderFrom(raw);
  saveConfig({ root: abs });
  setDEV(abs);
  projectsCache.data = [];
  invalidateGit();
  modelsCache.t = 0;
  return abs;
}
