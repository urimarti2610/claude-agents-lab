// The quality report on the task's PR.
import fs from "node:fs";
import path from "node:path";
import * as quality from "../quality.mjs";
import { touch } from "./chats.mjs";
import { EVIDENCE, panelConfig } from "./config.mjs";
import { EVIDENCE_BRANCH, gh, ghInput, ghJSON } from "./gh.mjs";
import { git } from "./git.mjs";
import { L, localeOf } from "./i18n.mjs";
import { pubL, pubLang } from "./lang.mjs";
import { homeRepo, qualityRuns, repoDir } from "./quality-state.mjs";
import { short } from "./util.mjs";

const PR_IMG_MAX = 8 << 20, PR_IMG_COUNT = 40;
const prAttaching = new Set(), prAgain = new Set(); // the second: something changed while the report was on its way
// One report per repo, each on its own PR: the task's own repo in `quality.pr`, the others in `quality.prs`.
export const qualityPr = (chat, name) => (!name || name === homeRepo(chat) ? chat.quality?.pr : chat.quality?.prs?.[name]);
export function setQualityPr(chat, name, pr) {
  const own = !name || name === homeRepo(chat), box = own ? chat.quality : (chat.quality.prs ||= {}), key = own ? "pr" : name;
  if (pr) box[key] = pr; else delete box[key];
}
// Reports go to the PR on their own unless the project says no (Preferences → Proyectos) or the person did, in this task.
export const autoPr = (project) => panelConfig.qualityAutoPr?.[project] !== false;
const offKey = (chat, name) => (!name || name === homeRepo(chat) ? "" : name);
export function setPrOff(chat, name, off) {
  const list = new Set(chat.qualityPrOff || []);
  off ? list.add(offKey(chat, name)) : list.delete(offKey(chat, name));
  if (list.size) chat.qualityPrOff = [...list]; else delete chat.qualityPrOff;
}
// quiet: returns null instead of failing when the branch has no PR yet.
export async function qualityToPr(chat, name = "", { quiet = false } = {}) {
  const home = homeRepo(chat), cwd = repoDir(chat, name), lock = chat.id + "\n" + (name || home);
  const items = (chat.quality?.items || []).filter((i) => (i.repo ?? home) === (name || home));
  if (!items.length) throw new Error(L("quality_report.there_no_results_attach_yet"));
  if (qualityRuns.has(chat.id)) throw new Error(L("common.already_checking"));
  if (prAttaching.has(lock)) throw new Error(L("quality_report.already_attaching"));
  prAttaching.add(lock);
  try {
    let pr;
    try { pr = await ghJSON(["pr", "view", "--json", "number,url,state,headRefOid"], { cwd }); }
    catch (e) {
      if (quiet && /no pull requests? found/i.test(e.message)) return null;
      throw new Error(/no pull requests? found/i.test(e.message) ? L("quality_report.branch_no_pr_yet_open") : e.message);
    }
    const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(pr?.url || "");
    if (!m || (quiet && pr.state !== "OPEN")) { if (quiet) return null; throw new Error(L("quality_report.branch_no_pr_yet_open")); }
    const repo = m[1], number = Number(m[2]);
    const [head, status] = await Promise.all([git(cwd, "rev-parse", "HEAD"), git(cwd, "status", "--porcelain")]);
    // Upload this check's images (not the previous check's), each once.
    const seen = new Map();
    for (const [it, f] of quality.reportFiles(items)) {
      const abs = path.join(EVIDENCE, chat.id, it.dir, f);
      if (seen.size >= PR_IMG_COUNT || seen.has(abs)) continue;
      try { if (fs.statSync(abs).size <= PR_IMG_MAX) seen.set(abs, `pr-${number}/${it.dir}/${f}`); } catch {}
    }
    let commit = null;
    if (seen.size) {
      const tree = [];
      const list = [...seen];
      for (let i = 0; i < list.length; i += 4) {
        await Promise.all(list.slice(i, i + 4).map(async ([abs, p]) => {
          const b = await ghInput(["api", "-X", "POST", `repos/${repo}/git/blobs`, "--input", "-"], { content: fs.readFileSync(abs).toString("base64"), encoding: "base64" });
          tree.push({ path: p, mode: "100644", type: "blob", sha: b.sha });
        }));
      }
      const parent = await ghJSON(["api", `repos/${repo}/git/ref/heads/${EVIDENCE_BRANCH}`]).then((r) => r.object.sha).catch(() => null);
      const t = await ghInput(["api", "-X", "POST", `repos/${repo}/git/trees`, "--input", "-"], { tree });
      const c = await ghInput(["api", "-X", "POST", `repos/${repo}/git/commits`, "--input", "-"],
        { message: `Quality evidence for #${number}`, tree: t.sha, parents: parent ? [parent] : [] });
      if (parent) await ghInput(["api", "-X", "PATCH", `repos/${repo}/git/refs/heads/${EVIDENCE_BRANCH}`, "--input", "-"], { sha: c.sha, force: false });
      else await ghInput(["api", "-X", "POST", `repos/${repo}/git/refs`, "--input", "-"], { ref: `refs/heads/${EVIDENCE_BRANCH}`, sha: c.sha });
      commit = c.sha;
    }
    const body = quality.prReport(items, {
      img: (it, f) => { const p = seen.get(path.join(EVIDENCE, chat.id, it.dir, f)); return p && commit ? `https://github.com/${repo}/blob/${commit}/${p}?raw=true` : null; },
      sha: head.ok ? head.out.slice(0, 7) : "?", prSha: pr.headRefOid || "", dirty: status.ok && !!status.out,
      when: new Date().toLocaleString(localeOf(pubLang(chat)), { dateStyle: "medium", timeStyle: "short" }), L: pubL(chat),
    });
    // The comment we wrote before: remembered, or found again by its marker among the person's own comments.
    const was = qualityPr(chat, name), prev = was?.number === number && was.repo === repo ? was.commentId : null;
    let id = prev;
    if (!id) {
      const me = await ghJSON(["api", "user", "--jq", "{login: .login}"]).catch(() => null);
      const found = await gh(["api", "--paginate", `repos/${repo}/issues/${number}/comments`, "--jq", `.[] | select(.user.login == "${String(me?.login || "").replace(/[^A-Za-z0-9-]/g, "")}" and (.body | startswith("${quality.PR_MARKER}"))) | .id`]).catch(() => "");
      id = Number(found.trim().split("\n").pop()) || null;
    }
    let cm = id ? await ghInput(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${id}`, "--input", "-"], { body }).catch(() => null) : null;
    if (!cm) cm = await ghInput(["api", "-X", "POST", `repos/${repo}/issues/${number}/comments`, "--input", "-"], { body });
    const done = { repo, number, url: pr.url, commentId: cm.id, commentUrl: cm.html_url, at: Date.now(), sha: head.ok ? head.out.slice(0, 7) : "", dirty: status.ok && !!status.out };
    setQualityPr(chat, name, done);
    touch(chat);
    return done;
  } finally {
    prAttaching.delete(lock);
    if (prAgain.delete(lock)) autoQualityToPr(chat);
  }
}

// After each check, repo by repo: a report already on its PR follows the check; one not attached yet goes on its own
// once the checks pass (automatic ones pass; manual ones may still wait for a person) and the branch has an open PR.
// `reused`: nothing was checked again, so a comment that already speaks of this commit stays as it is.
export function autoQualityToPr(chat, { reused = false } = {}) {
  if (qualityRuns.has(chat.id) || !chat.quality?.items?.length) return;
  const home = homeRepo(chat), names = new Set(chat.quality.items.map((i) => (!i.repo || i.repo === home ? "" : i.repo)));
  for (const name of names) {
    const was = qualityPr(chat, name), attached = !!was?.commentId, lock = chat.id + "\n" + (name || home);
    if (!attached && (!autoPr(chat.project) || chat.qualityPrOff?.includes(name))) continue;
    const mine = chat.quality.items.filter((i) => (i.repo ?? home) === (name || home) && i.state !== "skip");
    const passed = mine.some((i) => i.state === "pass") && mine.every((i) => i.state === "pass" || (i.kind === "manual" && i.state === "todo"));
    if (!attached && !passed) continue;
    if (prAttaching.has(lock)) { if (!reused) prAgain.add(lock); continue; }
    (async () => {
      if (reused && attached) {
        const cwd = repoDir(chat, name), [head, status] = await Promise.all([git(cwd, "rev-parse", "HEAD"), git(cwd, "status", "--porcelain")]);
        if (head.ok && head.out.slice(0, 7) === was.sha && !!status.out === !!was.dirty) return;
      }
      const done = await qualityToPr(chat, name, { quiet: !attached });
      if (done && !attached) touch(chat, { t: "system", icon: "git-pull-request", text: L("quality.report_attached_pr_n", { n: done.number }) });
    })().catch((e) => touch(chat, { t: "error", text: L("quality.couldnt_update_report_pr") + short(e.message, 300) }));
  }
}
