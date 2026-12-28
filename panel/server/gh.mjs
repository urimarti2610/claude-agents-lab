// Running the GitHub CLI (cached, JSON, GraphQL, with a body), used by everything that talks to GitHub.
import { execFile } from "node:child_process";
import { DEV } from "./config.mjs";
import { short } from "./util.mjs";

// The images go to an orphan branch of the repo through GitHub's git data API (blobs, tree, commit, ref),
// so the task's folder and branch are never touched; the comment links them by commit, so they stay valid
// when the branch moves on. One comment per PR, edited after each later check.
export const EVIDENCE_BRANCH = "claude-panel-evidence";
export function ghInput(args, input, { cwd = DEV, timeout = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile("gh", args, { cwd, timeout, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (err) return reject(new Error(short(stderr || err.message, 400).replace(/^gh: /, "")));
      resolve(stdout ? JSON.parse(stdout) : null);
    });
    child.stdin.end(JSON.stringify(input));
  });
}

// One entry per repo the task works in (plus the one in view): its branch, what is not pushed or committed, the
// branch's PR and how many standards it has. `full` also asks GitHub; without it only git is read, which is instant.
export const openPrs = (repo) => ghCached("prs:" + repo, 20_000, () => ghJSON(["pr", "list", "-R", repo, "--state", "open", "--limit", "30", "--json",
  "number,title,headRefName,baseRefName,author,isDraft,url,reviewDecision,mergeStateStatus,autoMergeRequest,statusCheckRollup,additions,deletions,changedFiles,updatedAt"]));

export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// key -> { t, data }. Every change clears it, and what was being read at that moment is not kept: it may be from before.
let cleared = 0;
export const ghCache = new (class extends Map { clear() { cleared++; super.clear(); } })();

export function gh(args, { cwd = DEV, timeout = 25_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile("gh", args, { cwd, timeout, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (err) return reject(new Error(short(stderr || err.message, 400).replace(/^gh: /, "")));
      resolve(stdout);
    });
  });
}
// GitHub's "Update branch" (brings the base into the PR branch with a merge commit), through the REST API: `gh pr
// update-branch` only exists in newer gh versions, and older ones say 'unknown command "update-branch"'.
export const updateBranchArgs = (repo, number) => ["api", "-X", "PUT", `repos/${repo}/pulls/${number}/update-branch`];
export const ghJSON = async (args, opts) => JSON.parse((await gh(args, opts)) || "null");
export async function ghCached(key, ttl, fn) {
  const hit = ghCache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.data;
  const at = cleared, data = await fn();
  if (at === cleared) ghCache.set(key, { t: Date.now(), data });
  return data;
}

export function checkSummary(rollup = []) {
  const s = { total: rollup.length, ok: 0, fail: 0, pending: 0, failed: [] };
  for (const c of rollup) {
    const state = String(c.conclusion || c.state || c.status || "").toUpperCase();
    if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(state)) s.ok++;
    else if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(state)) { s.fail++; s.failed.push(c.name || c.context || "check"); }
    else s.pending++;
  }
  return s;
}
// GraphQL through gh: strings with -f, numbers with -F (typed).
export const ghGraphQL = async (query, vars = {}) => (await ghJSON(["api", "graphql", "-f", `query=${query}`,
  ...Object.entries(vars).flatMap(([k, v]) => [typeof v === "number" ? "-F" : "-f", `${k}=${v}`])]))?.data;
export const ownerName = (repo) => { const [owner, name] = repo.split("/"); return { owner, name }; };
export const ghLogin = () => ghCached("login", 3_600_000, async () => (await gh(["api", "user", "-q", ".login"])).trim());
// A text file of a GitHub repo, or null if it is not there.
export async function ghFile(repo, file, ref) {
  try {
    const j = await ghJSON(["api", `repos/${repo}/contents/${file}` + (ref ? `?ref=${encodeURIComponent(ref)}` : "")]);
    return Buffer.from(j.content, "base64").toString("utf8");
  } catch { return null; }
}

// Every array of a paginated REST list (`--paginate --slurp` gives one array per page).
export const ghList = async (endpoint) => ((await ghJSON(["api", "--paginate", "--slurp", endpoint])) || []).flat();
