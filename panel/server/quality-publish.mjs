// The repo's standards go to GitHub by themselves.
import fs from "node:fs";
import path from "node:path";
import * as quality from "../quality.mjs";
import { touch } from "./chats.mjs";
import { broadcast } from "./events.mjs";
import { REPO_RE, gh, ghFile, ghInput, ghJSON } from "./gh.mjs";
import { git } from "./git.mjs";
import { L } from "./i18n.mjs";
import { pubL } from "./lang.mjs";
import { qualityDir } from "./quality-state.mjs";
import { short } from "./util.mjs";

// Saving the repo's standards opens (or updates) one PR with just `.claude/quality.json`, from its own branch off the
// default branch, through GitHub's contents API: the task's folder, branch and index are never touched. While the file
// is untracked here it goes into .git/info/exclude, so the pull that brings the merged one overwrites it instead of
// stopping with "untracked files would be overwritten". Without a GitHub remote the file just stays on disk.
const QUALITY_BRANCH = "claude-panel/quality-standards";
const publishing = new Map(); // repo root -> { again }: saved again while uploading, so it uploads once more at the end
export const published = new Map(); // repo root -> { state: "running"|"pr"|"same"|"local"|"error", url?, number?, error? }
export const rootOf = new Map(); // task folder -> repo root, so the dialog can show how its last upload went
async function qualityRoot(cwd) {
  const r = await git(cwd, "rev-parse", "--show-toplevel", "--show-prefix");
  if (!r.ok) return null;
  const [root, prefix = ""] = r.out.split("\n");
  return { root, file: path.posix.join(prefix, quality.REPO_FILE.split(path.sep).join("/")) };
}
// Resolves once the upload has started (so the answer to the save already says "running"); the result comes as a chat event.
export async function qualityPublish(chat, cwd = qualityDir(chat)) {
  const where = await qualityRoot(cwd);
  if (!where) return;
  rootOf.set(cwd, where.root);
  const cur = publishing.get(where.root);
  if (cur) { cur.again = true; return; }
  const job = { again: false };
  publishing.set(where.root, job);
  published.set(where.root, { state: "running" });
  (async () => {
    try {
      do { job.again = false; published.set(where.root, await publishOnce(chat, where, cwd)); } while (job.again);
    } catch (e) { published.set(where.root, { state: "error", error: short(e.message, 300) }); }
    finally { publishing.delete(where.root); }
    const p = published.get(where.root);
    // Saved from a folder with no task open: there is no conversation to write in, so the page just hears about it.
    const say = (entry) => (chat.pseudo ? broadcast({ type: "qualityPublished", id: chat.id, entry: entry || null }) : touch(chat, entry));
    if (p.state === "pr") say({ t: "system", icon: "check", text: L(p.created ? "quality.repo_standards_pr_opened_n" : "quality.repo_standards_pr_n_updated", { n: p.number }), url: p.url });
    else if (p.state === "error") say({ t: "error", text: L("quality.couldnt_upload_standards_github") + p.error });
    else say();
  })();
}
// Standards saved before this existed (or by hand) and never committed: opening the dialog uploads them too, once per run.
const caughtUp = new Set();
export async function qualityCatchUp(chat, cwd = qualityDir(chat)) {
  if (caughtUp.has(cwd) || rootOf.has(cwd)) return;
  caughtUp.add(cwd);
  if (!quality.readRepo(cwd).exists) return;
  const where = await qualityRoot(cwd);
  if (where && !(await git(where.root, "ls-files", "--error-unmatch", "--", where.file)).ok) await qualityPublish(chat, cwd).catch(() => {});
}
async function publishOnce(chat, { root, file }, cwd) {
  const L = pubL(chat); // what goes to GitHub, in the project's publishing language
  const tracked = await git(root, "ls-files", "--error-unmatch", "--", file);
  if (!tracked.ok) {
    const ex = await git(root, "rev-parse", "--git-path", "info/exclude");
    if (ex.ok) {
      const f = path.resolve(root, ex.out), line = "/" + file;
      const have = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
      if (!have.split("\n").includes(line)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, (have && !have.endsWith("\n") ? "\n" : "") + line + "\n"); }
    }
  }
  let info;
  try { info = await ghJSON(["repo", "view", "--json", "nameWithOwner,defaultBranchRef"], { cwd: root }); } catch { return { state: "local" }; }
  const repo = info?.nameWithOwner, base = info?.defaultBranchRef?.name;
  if (!REPO_RE.test(repo || "") || !base) return { state: "local" };
  const content = fs.readFileSync(path.join(cwd, quality.REPO_FILE), "utf8");
  const url = `repos/${repo}/contents/${file.split("/").map(encodeURIComponent).join("/")}`;
  const open = (await ghJSON(["pr", "list", "--repo", repo, "--head", QUALITY_BRANCH, "--state", "open", "--json", "number,url"]))?.[0];
  if ((await ghFile(repo, file, base)) === content) {
    // Already the same as the default branch: a PR still open for an older version has nothing left to do.
    if (open) await gh(["pr", "close", String(open.number), "--repo", repo, "--delete-branch", "--comment", L("quality.file_already_same_b", { b: base })]).catch(() => {});
    return { state: "same" };
  }
  if (!open) {
    // A fresh branch off the default branch (a leftover one from an older, merged PR is moved back onto it).
    const sha = (await ghJSON(["api", `repos/${repo}/git/ref/heads/${encodeURIComponent(base)}`])).object.sha;
    await ghInput(["api", "-X", "POST", `repos/${repo}/git/refs`, "--input", "-"], { ref: `refs/heads/${QUALITY_BRANCH}`, sha })
      .catch(() => ghInput(["api", "-X", "PATCH", `repos/${repo}/git/refs/heads/${QUALITY_BRANCH}`, "--input", "-"], { sha, force: true }));
  }
  const now = await ghJSON(["api", `${url}?ref=${encodeURIComponent(QUALITY_BRANCH)}`]).catch(() => null);
  if (!now || Buffer.from(now.content || "", "base64").toString("utf8") !== content)
    await ghInput(["api", "-X", "PUT", url, "--input", "-"], {
      message: `chore: ${L("quality.quality_standards")} (${file})`, content: Buffer.from(content).toString("base64"), branch: QUALITY_BRANCH, ...(now?.sha && { sha: now.sha }),
    });
  let names = [];
  try { names = JSON.parse(content).standards.map((s) => `- ${s.name}`); } catch {}
  const body = L("quality.repos_quality_standards_saved_panel") + "\n\n" + names.join("\n") +
    "\n\n" + L("quality.if_change_again_before_merged");
  if (open) {
    await ghInput(["api", "-X", "PATCH", `repos/${repo}/pulls/${open.number}`, "--input", "-"], { body }).catch(() => {});
    return { state: "pr", number: open.number, url: open.url, created: false };
  }
  const pr = await ghInput(["api", "-X", "POST", `repos/${repo}/pulls`, "--input", "-"], {
    title: `chore: ${L("quality.quality_standards")} (${file})`, head: QUALITY_BRANCH, base, body,
  });
  return { state: "pr", number: pr.number, url: pr.html_url, created: true };
}
