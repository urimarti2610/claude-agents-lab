// Merging from the panel when the repo requires branches to be up to date with their base. A PR behind its base can't
// be merged: the panel brings the base in (GitHub's "Update branch") and turns on GitHub's auto-merge, which merges it
// once its checks pass on the updated branch. Those PRs are watched, so the Jira ticket still moves when GitHub merges.
import path from "node:path";
import { DATA } from "./config.mjs";
import { handOver } from "./delivery-flow.mjs";
import { chats } from "./chats.mjs";
import { broadcast } from "./events.mjs";
import { gh, ghCache, ghJSON, updateBranchArgs } from "./gh.mjs";
import { jiraMerged } from "./status-panel.mjs";
import { readJSON, short, writeJSON } from "./util.mjs";

// What gh says when the base moved on and the repo wants the branch up to date ("the head branch is not up to date
// with the base branch"), and when only auto-merge can do it ("…add the `--auto` flag").
export const BEHIND_RE = /not up[ -]to[ -]date|head branch is behind|must be up to date/i;
const AUTO_ONLY_RE = /--auto|base branch policy prohibits/i;
const CLEAN_RE = /clean status|is in clean|already (been )?merged/i;

/**
 * Merges PR `number` of `r` (projectRepo), or else leaves it to merge on its own:
 * - `auto`: don't merge now; update the branch if it's behind and turn on auto-merge.
 * - otherwise: merge; if GitHub refuses because the branch is behind, update it and turn on auto-merge instead.
 * Returns { merged } | { updated, auto } (auto false: the repo doesn't allow auto-merge; merge again after the checks).
 * `run` is gh (injected for the tests).
 */
export async function mergeOrQueue(r, number, { method, deleteBranch, admin, auto } = {}, run = gh) {
  const n = String(number), base = ["pr", "merge", n, "-R", r.repo, "--" + method, ...(deleteBranch ? ["--delete-branch"] : [])];
  const state = auto || admin ? "" : await run(["pr", "view", n, "-R", r.repo, "--json", "mergeStateStatus", "-q", ".mergeStateStatus"]).then((s) => String(s).trim(), () => "");
  if (!auto && state !== "BEHIND") {
    try { await run([...base, ...(admin ? ["--admin"] : [])], { timeout: 60_000 }); return { merged: true }; }
    catch (e) { if (admin || !(BEHIND_RE.test(e.message) || (r.autoMerge && AUTO_ONLY_RE.test(e.message)))) throw e; }
  }
  let updated = false;
  try { await run(updateBranchArgs(r.repo, n), { timeout: 60_000 }); updated = true; }
  catch (e) { if (!/already up[ -]to[ -]date|is up to date|no new commits/i.test(e.message)) throw e; }
  if (!r.autoMerge) return { updated, auto: false };
  try { await run([...base, "--auto"], { timeout: 60_000 }); }
  catch (e) {
    // Nothing left to wait for (checks already green): GitHub won't queue it, it merges now.
    if (!CLEAN_RE.test(e.message)) throw e;
    await run(base, { timeout: 60_000 });
    return { merged: true, updated };
  }
  return { updated, auto: true };
}

// The PRs left to auto-merge from here: "owner/name#n" -> { project, folder, repo, number, jiraKey, t }.
const FILE = path.join(DATA, "auto-merges.json");
const waiting = readJSON(FILE, {});
const WEEK = 7 * 86_400_000;
export function watchAutoMerge(project, folder, repo, number, jiraKey) {
  waiting[`${repo}#${number}`] = { project, folder, repo, number, jiraKey: jiraKey || "", t: Date.now() };
  writeJSON(FILE, waiting);
}
export const autoMergeWaiting = (repo, number) => !!waiting[`${repo}#${number}`];

// Every few minutes: merged → its Jira ticket moves (as if merged here) and the page says so; closed, auto-merge turned
// off on GitHub, or a week old → forgotten.
export async function autoMergeSweep() {
  const list = Object.entries(waiting);
  if (!list.length) return;
  for (const [k, w] of list) {
    let v;
    try { v = await ghJSON(["pr", "view", String(w.number), "-R", w.repo, "--json", "state,autoMergeRequest"]); } catch { continue; }
    if (v?.state === "MERGED") {
      delete waiting[k];
      ghCache.clear();
      let jiraStatus = null, jiraNote = null, jiraError = null;
      if (w.jiraKey) try { const m = await jiraMerged(w.project, w.jiraKey); jiraStatus = m.status || null; jiraNote = m.note || null; } catch (e) { jiraError = short(e.message, 200); }
      for (const c of chats.values()) if (c.delivery?.prs?.some((p) => p.repo === w.repo && p.number === w.number)) handOver(c);
      broadcast({ autoMerged: { project: w.project, repo: w.repo, number: w.number, jiraKey: w.jiraKey || null, jiraStatus, jiraNote, jiraError } });
    } else if (v?.state === "CLOSED" || !v?.autoMergeRequest || Date.now() - w.t > WEEK) delete waiting[k];
  }
  writeJSON(FILE, waiting);
}
