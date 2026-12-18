// "Listo para probar": is a Jira ticket ready for QA? Read only, through Jira's REST API and `gh` (never an MCP):
// its status, the PRs linked to it with the CI of their head, the "listo para QA" comments since its last status change,
// and the quality-standards report the dev's panel posted on the PR ("Comprobaciones del DEV").
// Also what makes Playwright easy for QA: where a project's playwright.config is, and which testing skills there are.
// Kept apart from server.mjs so it can be tested with fake data.
import fs from "node:fs";
import path from "node:path";
import { adfToMarkdown } from "./context.mjs";
import { FOR_QA } from "./jira.mjs";
import { stateOf as flowState } from "./flow.mjs";

export const JIRA_ISSUE_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GH_PR_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d{1,9})$/;
// The hidden first line of the panel's quality report on a PR (quality.mjs PR_MARKER; a test checks they match).
export const QUALITY_MARKER = "<!-- claude-panel-quality -->";
export const MAX_KEYS = 60; // tickets per request: the ones on screen
const MAX_PRS = 5; // PRs looked at per ticket
const TTL = 60_000; // like the rest of the Jira tab

// ---------- ticket comments ----------
// Lowercase, without accents and with single spaces: "Listo para QA", "LISTO  PARA qa" and "listó para QA" are the same.
export const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ");
// The words of a "ready for QA" comment are the team's (its document's Configuración, "Aviso de listo para QA"): without them, a
// comment says nothing to the panel. Spaces are optional ("listo para QA" = "listo paraQA"); whole words only.
const phraseRe = (phrases) => {
  const list = (phrases || []).map((p) => fold(p).trim()).filter((p) => p.length >= 3).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, " ?"));
  return list.length ? new RegExp(`(^|[^a-z0-9])(${list.join("|")})([^a-z0-9]|$)`) : null;
};
export const isReadyText = (s, phrases = []) => !!phraseRe(phrases)?.test(fold(s));

// When the status last changed, from the issue's changelog (ISO string), or null.
export function lastStatusChange(histories = []) {
  let at = null;
  for (const h of histories || []) {
    if (!(h.items || []).some((it) => it.field === "status" || it.fieldId === "status")) continue;
    if (!at || Date.parse(h.created) > Date.parse(at)) at = h.created;
  }
  return at;
}

// The newest comment written after `since` (or any, without it) that says the ticket is ready to test.
export function readyComment(comments = [], since = null, phrases = []) {
  const after = since ? Date.parse(since) : -Infinity, re = phraseRe(phrases);
  if (!re) return null;
  let best = null;
  for (const c of comments || []) {
    const text = typeof c.body === "string" ? c.body : adfToMarkdown(c.body);
    const at = Date.parse(c.created || "");
    if (!(at >= after) || !re.test(fold(text))) continue;
    if (!best || at > Date.parse(best.created)) best = { author: c.author?.displayName || c.author || "?", created: c.created, text: text.replace(/\s+/g, " ").trim().slice(0, 200) };
  }
  return best;
}

// ---------- CI of a PR's head ----------
export function ciSummary(rollup = []) {
  const s = { total: 0, ok: 0, fail: 0, pending: 0, failed: [] };
  for (const c of rollup || []) {
    s.total++;
    const state = String(c.conclusion || c.state || c.status || "").toUpperCase();
    if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(state)) s.ok++;
    else if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(state)) { s.fail++; if (s.failed.length < 5) s.failed.push(String(c.name || c.context || "check").slice(0, 80)); }
    else s.pending++;
  }
  s.state = !s.total ? "none" : s.fail ? "failure" : s.pending ? "pending" : "success";
  return s;
}

// ---------- "Comprobaciones del DEV": the panel's quality report on the PR ----------
const ICON_STATE = [["✅", "pass"], ["❌", "fail"], ["⏭", "skip"], ["⏳", "pending"], ["🔒", "pending"], ["⚙", "pending"], ["⏹", "pending"]];
const stateOf = (s) => ICON_STATE.find(([i]) => String(s).includes(i))?.[1] || "pending";
const unhtml = (s) => String(s || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").replace(/\\([\\|])/g, "$1").replace(/\*\*/g, "")
  .replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const cells = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());
// Only links to GitHub: the page shows them as links, never as images (its CSP blocks other sites).
const safeUrl = (u) => (/^https:\/\/(github\.com|raw\.githubusercontent\.com|[a-z0-9-]+\.githubusercontent\.com)\//.test(u) ? u : "");

/**
 * Parses the quality report the panel posts on a PR (quality.mjs prReport), in Spanish or English.
 * Returns null when the body is not one; otherwise the standards with their state and screenshot links,
 * the commit they were checked at and the counts.
 */
export function parseQualityComment(body) {
  const text = String(body || "");
  if (!text.trimStart().startsWith(QUALITY_MARKER)) return null;
  const lines = text.split(/\r?\n/);
  const title = unhtml((lines.find((l) => l.startsWith("### ")) || "").slice(4));
  const sub = lines.find((l) => /^<sub>.*<\/sub>$/.test(l.trim())) || "";
  const parts = sub.replace(/^<sub>|<\/sub>$/g, "").split(" · ");
  const sha = /`([0-9a-f]{4,40}|\?)`/.exec(parts[0] || "")?.[1] || "";
  const dirty = !!sha && /`[^`]*`\s*\S/.test(parts[0] || "");
  const prSha = /`([0-9a-f]{4,40})`/.exec(parts.find((p) => p.includes("⚠")) || "")?.[1] || "";
  const items = [];
  let i = lines.findIndex((l) => /^\|\s*\|.*\|.*\|$/.test(l.trim()));
  if (i >= 0) {
    for (i += 2; i < lines.length && lines[i].trim().startsWith("|"); i++) {
      const [icon, name, result] = cells(lines[i]);
      if (name == null) continue;
      items.push({ name: unhtml(name.replace(/<sub>\(.*?\)<\/sub>/, "")), state: stateOf(icon), warnOnly: /<sub>\(/.test(name), result: unhtml(result).replace(/`/g, "").slice(0, 300), shots: [] });
    }
  }
  // The screenshots: one "#### <icon> <name>" section per standard, a table of linked thumbnails.
  for (let k = 0; k < lines.length; k++) {
    if (!lines[k].startsWith("#### ")) continue;
    const name = unhtml(lines[k].slice(5)).replace(/^[^\p{L}\p{N}]+/u, "");
    const it = items.find((x) => x.name === name);
    for (let j = k + 1; j < lines.length && !lines[j].startsWith("#### ") && !lines[j].startsWith("<details"); j++) {
      if (!lines[j].trim().startsWith("|")) continue;
      const row = cells(lines[j]);
      const rowLabel = unhtml(row[0]).replace(/^[^\p{L}\p{N}/]+/u, "");
      // A design row says pass / fail once, in its first cell; screenshot rows, under each image.
      const rowBad = !/<img /.test(row[0]) && /❌/.test(row[0]);
      for (const c of row) {
        for (const m of c.matchAll(/<a href="([^"]+)"><img [^>]*alt="([^"]*)"[^>]*><\/a>/g)) {
          const url = safeUrl(m[1]);
          if (!url || !it) continue;
          const own = unhtml(c).replace(/^[^\p{L}\p{N}/]+/u, "");
          const alt = unhtml(m[2]);
          it.shots.push({ url, label: (own || (rowLabel && rowLabel !== alt ? `${rowLabel} · ${alt}` : alt)).slice(0, 120), failed: rowBad || /❌/.test(c) });
        }
      }
    }
  }
  const counted = items.filter((x) => x.state !== "skip");
  return {
    title, sha: sha === "?" ? "" : sha, prSha, dirty, items,
    pass: counted.filter((x) => x.state === "pass").length, fail: counted.filter((x) => x.state === "fail").length,
    pending: counted.filter((x) => x.state === "pending").length, total: counted.length,
  };
}

// The quality report among a PR's comments (the newest), with the commit it checked compared with the PR's head.
export function devChecks(comments = [], head = "") {
  const found = [...(comments || [])].filter((c) => String(c.body || "").trimStart().startsWith(QUALITY_MARKER))
    .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || ""))).pop();
  const parsed = found && parseQualityComment(found.body);
  if (!parsed) return null;
  const at = parsed.sha;
  return { ...parsed, url: /^https:\/\/github\.com\//.test(found.url || "") ? found.url : "", author: found.author?.login || "", when: found.createdAt || "",
    head: String(head || "").slice(0, 40), stale: !!(at && head && !String(head).startsWith(at)) };
}

// ---------- the verdict ----------
// Reasons go to the page as { t, v }: a Spanish template and its values, translated there (its EN map has them).
const R = (t, v) => (v ? { t, v } : { t });
const prName = (p) => `${String(p.repo).split("/").pop()}#${p.number}`;

// Every PR of the ticket merged: at least one, and none open (a closed one was dropped).
export const allMerged = (prs = []) => { const live = prs.filter((p) => p.state !== "CLOSED"); return live.length > 0 && live.every((p) => p.state === "MERGED"); };
const hasLive = (prs = []) => prs.some((p) => p.state === "OPEN" || p.state === "MERGED");

/**
 * For QA, as the team defines it. `stage` is the kind of its status (flow.mjs): "ready" or "review", else "".
 * Ready for QA: with all its PRs merged, or with none. In code review: only once all its PRs are merged
 * (nobody moved it to Ready for QA yet). Any other status: no.
 */
export const readyForQa = (stage, prs = []) => stage === "ready" ? !hasLive(prs) || allMerged(prs) : stage === "review" && allMerged(prs);

/**
 * green "Listo para probar": readyForQa, and the dev's checks, when attached, don't fail.
 *   A "listo para QA" comment is said, but it doesn't make it green.
 * yellow "Casi": a PR, but one still open, the status not for QA, or the dev's checks fail.
 * grey "Aún no": no open or merged PR (and not ready for QA without one), "En QA" or "Ya pasó QA" (`past`, `inQa`).
 */
export function verdict({ status = "", category = "", stage = "", past = false, inQa = false, prs = [], comment = null } = {}) {
  const reasons = [];
  const live = prs.filter((p) => p.state === "OPEN" || p.state === "MERGED");
  if (category === "done") reasons.push(R("readiness.already_done_jira_s", { s: status }));
  else if (past) reasons.push(inQa ? R("readiness.jira_status_s_qa_already", { s: status }) : R("readiness.jira_status_s_already_through", { s: status }));
  else if (stage === "ready") reasons.push(R("readiness.jira_status_s_ready_qa", { s: status }));
  else if (stage === "review") reasons.push(R("readiness.jira_status_s_code_review", { s: status }));
  else reasons.push(R("readiness.jira_status_s_not_qa", { s: status }));
  for (const p of live.slice(0, 3)) {
    const n = prName(p);
    if (p.state === "MERGED") reasons.push(p.ci?.state === "failure" ? R("readiness.p_merged_ci_red", { p: n }) : R("readiness.p_merged", { p: n }));
    else if (p.draft) reasons.push(R("readiness.p_open_draft", { p: n }));
    else if (p.ci?.state === "success") reasons.push(R("readiness.p_open_ci_green", { p: n }));
    else if (p.ci?.state === "failure") reasons.push(R("readiness.p_open_ci_red_f", { p: n, f: p.ci.failed.join(", ") || p.ci.fail }));
    else if (p.ci?.state === "pending") reasons.push(R("readiness.p_open_ci_running", { p: n }));
    else reasons.push(R("readiness.p_open_no_ci", { p: n }));
  }
  if (!live.length) reasons.push(R(prs.length ? "readiness.prs_closed_without_merging" : "common.no_linked_pr"));
  if (comment) reasons.push(R("readiness.commented_x", { a: comment.author, x: comment.text.slice(0, 80) }));
  if (live.length && !allMerged(prs)) reasons.push(R("readiness.qa_all_prs_must_merged"));
  else if (stage === "review" && live.length) reasons.push(R("readiness.all_prs_merged_still_moved"));
  // The dev's checks: of the first merged PR, else the first one.
  const main = live.find((p) => p.state === "MERGED") || live[0];
  const ch = main?.checks;
  if (main && !ch) reasons.push(R("common.dev_hasnt_attached_any_checks"));
  else if (ch?.fail) reasons.push(R("readiness.devs_checks_f_n_fail", { f: ch.fail, n: ch.total }));
  else if (ch) reasons.push(R("readiness.devs_checks_p_n_met", { p: ch.pass, n: ch.total }));
  if (ch?.stale) reasons.push(R("readiness.checks_pr_b", { a: ch.sha, b: ch.head.slice(0, 7) }));

  let level;
  if (past) level = "grey";
  else if (category !== "done" && readyForQa(stage, prs) && !(ch?.fail > 0)) level = "green";
  else level = live.length ? "yellow" : "grey";
  const label = past ? (inQa ? "readiness.qa" : "readiness.past_qa") : { green: "readiness.ready_test", yellow: "readiness.almost", grey: "readiness.not_yet" }[level];
  return { level, label, reasons };
}

// People's comments on a PR: its conversation (without the panel's quality report) and the reviews that say something.
export const prComments = (v) => (v?.comments || []).filter((c) => !String(c.body || "").trimStart().startsWith(QUALITY_MARKER)).length
  + (v?.reviews || []).filter((r) => String(r.body || "").trim()).length;
// Who approves it now: each reviewer's last say (a comment doesn't take back an approval), and it was "approved".
export function approvers(reviews = [], want = "APPROVED") {
  const last = new Map();
  for (const r of reviews || []) if (r?.author?.login && r.state !== "COMMENTED" && r.state !== "PENDING") last.set(r.author.login, r.state);
  return [...last].filter(([, st]) => st === want).map(([who]) => who);
}
// Who asks for changes now, the same way: their last say was "changes requested".
export const askingChanges = (reviews) => approvers(reviews, "CHANGES_REQUESTED");

// ---------- gathering the signals, batched ----------
const prState = (s) => ({ DECLINED: "CLOSED" })[String(s || "").toUpperCase()] || String(s || "").toUpperCase() || "?";
const keyIn = (key, ...texts) => new RegExp(`(^|[^A-Za-z0-9])${key}([^0-9]|$)`).test(texts.join("\n"));

async function limited(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const x = items[i++]; await fn(x); } }));
}

/**
 * search(body) → Jira's /rest/api/3/search/jql answer (the server's cached search).
 * devPrs(issueId) → { prs } from Jira's development panel (qa.mjs, the same lookup as "Probar (QA)").
 * flowFor(projectKey) → the team's workflow when that Jira project follows it (flow.mjs), else null.
 * gh(args) → stdout of the `gh` CLI, run with execFile (no shell).
 */
export function createReadiness({ search, devPrs = async () => ({ prs: [] }), flowFor = async () => null, gh, now = () => Date.now(), ttl = TTL }) {
  const cache = new Map(); // "key" -> { t, data }, "list:repo" / "view:url" -> { t, data }
  async function cached(k, fn) {
    const hit = cache.get(k);
    if (hit && now() - hit.t < ttl) return hit.data;
    const data = await fn();
    cache.set(k, { t: now(), data });
    return data;
  }
  // The latest 100 PRs of a repo, open or not: one call per repo for every ticket on screen.
  const repoPrs = (repo) => cached("list:" + repo, async () => JSON.parse(await gh(["pr", "list", "--repo", repo, "--state", "all", "--limit", "100",
    "--json", "number,title,state,url,headRefName,body,isDraft,updatedAt"]) || "[]"));
  // One PR's head, CI and comments (where the dev's report is).
  const prView = (url) => cached("view:" + url, async () => JSON.parse(await gh(["pr", "view", url, "--json", "number,title,headRefName,state,isDraft,headRefOid,mergedAt,statusCheckRollup,comments,reviews,reviewDecision,mergeable,mergeStateStatus,autoMergeRequest,baseRefName"]) || "null"));
  // What a PR is at: its head, CI, reviews, whether it merges cleanly, its comments. On the PR itself; `error` when GitHub fails.
  async function fill(p) {
    try {
      const v = await prView(p.url);
      p.state = prState(v?.state) || p.state; p.draft = !!v?.isDraft; p.head = v?.headRefOid || ""; p.mergedAt = v?.mergedAt || "";
      p.title ||= v?.title || ""; p.branch ||= v?.headRefName || "";
      p.ci = ciSummary(v?.statusCheckRollup);
      p.checks = devChecks(v?.comments, p.head);
      // For the dev's view: what reviewers said and whether it merges cleanly.
      p.review = v?.reviewDecision || ""; p.conflicts = v?.mergeable === "CONFLICTING";
      p.behind = v?.mergeStateStatus === "BEHIND"; p.mergeState = v?.mergeStateStatus || ""; p.autoMerge = !!v?.autoMergeRequest; p.base = v?.baseRefName || ""; // the base moved on / set to merge on its own
      p.comments = prComments(v); p.approvals = approvers(v?.reviews); p.changesBy = askingChanges(v?.reviews);
    } catch (e) { p.error = String(e.message || e).slice(0, 200); }
  }
  const shape = ({ repo, number, title, state, url, branch, base, draft, head, mergedAt, ci, checks, review, conflicts, behind, mergeState, autoMerge, comments, approvals, changesBy, error }) =>
    ({ repo, number, title, state, url, branch, base: base || "", draft, head, mergedAt, ci, checks: checks || null, review, conflicts, behind: !!behind, mergeState: mergeState || "", autoMerge: !!autoMerge, comments, approvals: approvals || [], changesBy: changesBy || [], error });

  async function load(keys, repos) {
    const r = await search({ jql: `key in (${keys.join(", ")})`, maxResults: keys.length, fields: ["status", "comment"], expand: "changelog" });
    const issues = new Map((r.issues || []).map((i) => [i.key, i]));
    const lists = await Promise.all(repos.map((repo) => repoPrs(repo).then((l) => l.map((p) => ({ ...p, repo })), () => [])));
    const all = lists.flat();
    const flows = new Map(await Promise.all([...new Set(keys.map((k) => k.replace(/-\d+$/, "")))].map(async (k) => [k, await flowFor(k).catch(() => null)])));
    const out = new Map();
    await limited(keys, 4, async (key) => {
      const i = issues.get(key);
      if (!i) { out.set(key, { key, error: "not found" }); return; }
      const f = i.fields || {};
      const status = f.status?.name || "", category = f.status?.statusCategory?.key || "";
      // PRs: those of the project's repos that name the key; else Jira's development panel (older PRs, other repos).
      let prs = all.filter((p) => keyIn(key, p.title, p.headRefName, p.body || ""))
        .map((p) => ({ repo: p.repo, number: p.number, title: p.title, state: prState(p.state), url: p.url, branch: p.headRefName, draft: !!p.isDraft, updated: p.updatedAt || "" }));
      if (!prs.length && /^\d+$/.test(String(i.id || ""))) {
        prs = ((await devPrs(String(i.id)).catch(() => null))?.prs || []).map((p) => ({ ...p, draft: false }));
      }
      prs = prs.filter((p) => GH_PR_URL_RE.test(p.url || ""));
      prs.sort((a, b) => (a.state === "OPEN" ? 0 : a.state === "MERGED" ? 1 : 2) - (b.state === "OPEN" ? 0 : b.state === "MERGED" ? 1 : 2) || String(b.updated).localeCompare(String(a.updated)));
      prs = prs.slice(0, MAX_PRS);
      await Promise.all(prs.map((p) => p.state !== "CLOSED" && fill(p)));
      // The team's workflow (its document) says whether it's QA's turn; without one, no status is.
      const kind = flowState(flows.get(key.replace(/-\d+$/, "")), status)?.kind ?? "", open = category !== "done";
      const since = lastStatusChange(i.changelog?.histories);
      out.set(key, {
        key, status, category, stage: open && FOR_QA.has(kind) ? kind : "", past: open && ["qa", "deploy", "verify"].includes(kind), inQa: open && kind === "qa", statusSince: since,
        // Kept as text: which comment says "ready for QA" depends on the team's words, read on each request.
        notes: (f.comment?.comments || []).slice(-50).map((c) => ({ author: c.author?.displayName || "", created: c.created || "", body: (typeof c.body === "string" ? c.body : adfToMarkdown(c.body)).slice(0, 2000) })),
        prs: prs.map(shape),
      });
    });
    return out;
  }

  return {
    // Some PRs by their GitHub URL (a task's own PRs), the same as a ticket's: { repo, number, state, ci, approvals… }.
    async forPrs(urls, { fresh = false } = {}) {
      const list = [...new Set((urls || []).map(String))].filter((u) => GH_PR_URL_RE.test(u)).slice(0, MAX_PRS * 2);
      if (fresh) for (const u of list) cache.delete("view:" + u);
      return Promise.all(list.map(async (url) => {
        const [, repo, n] = url.match(GH_PR_URL_RE), p = { repo, number: Number(n), url, title: "", state: "OPEN", branch: "" };
        await fill(p);
        return shape(p);
      }));
    },
    // Readiness of the tickets on screen: { KEY: { ...signals, verdict } }. Fresh ones (60 s) come from the cache.
    // `phrases`: the team's words for a "ready for QA" comment.
    async forIssues(keys, { repos = [], fresh = false, phrases = [] } = {}) {
      const list = [...new Set((keys || []).map(String).filter((k) => JIRA_ISSUE_RE.test(k)))].slice(0, MAX_KEYS);
      const okRepos = [...new Set(repos.filter((r) => REPO_RE.test(r)))];
      if (fresh) cache.clear();
      const res = {};
      const missing = [];
      for (const k of list) {
        const hit = cache.get(k);
        if (hit && now() - hit.t < ttl) res[k] = hit.data; else missing.push(k);
      }
      if (missing.length) {
        const got = await load(missing, okRepos);
        for (const [k, data] of got) { cache.set(k, { t: now(), data }); res[k] = data; }
      }
      for (const k of Object.keys(res)) {
        if (res[k].error) continue;
        const { notes, ...r } = res[k], comment = readyComment(notes, r.statusSince, phrases);
        res[k] = { ...r, comment, verdict: verdict({ ...r, comment }) };
      }
      return res;
    },
    // The "for QA" queue (jira.mjs, qa: tickets in code review or ready for QA): readyForQa stays, the rest waits on its PRs.
    async splitForQa(issues = [], { repos = [] } = {}) {
      const res = {};
      for (let i = 0; i < issues.length; i += MAX_KEYS) Object.assign(res, await this.forIssues(issues.slice(i, i + MAX_KEYS).map((x) => x.key), { repos }));
      const ready = [], waiting = [];
      for (const x of issues) {
        const r = res[x.key], prs = (r?.prs || []).filter((p) => p.state !== "CLOSED").map(({ repo, number, state, url }) => ({ repo, number, state, url }));
        (r && !r.error && readyForQa(r.stage, prs) ? ready : waiting).push({ ...x, prs });
      }
      return { ready, waiting };
    },
    clear: () => cache.clear(),
  };
}

// A short view for the list: no screenshot links nor standards, only the counts.
export function compact(r) {
  if (!r || r.error) return r;
  return { ...r, prs: r.prs.map((p) => ({ ...p, checks: p.checks && { pass: p.checks.pass, fail: p.checks.fail, pending: p.checks.pending, total: p.checks.total, sha: p.checks.sha, stale: p.checks.stale } })) };
}

// ---------- Playwright and testing skills ----------
export const PW_CONFIG_RE = /^playwright\.config\.(ts|js|mjs|cjs)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "coverage", "vendor", "target", "tmp"]);
/**
 * Where the Playwright configs of these folders are: at their root, or up to two folders down (e2e/, apps/web/…),
 * skipping node_modules and hidden folders. [{ dir, config }] with `config` relative to `dir`.
 */
export function findPlaywright(dirs, { depth = 2, maxDirs = 300 } = {}) {
  const out = [];
  for (const root of dirs) {
    let seen = 0;
    const walk = (dir, d) => {
      if (seen++ > maxDirs) return;
      let ents;
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) if (e.isFile() && PW_CONFIG_RE.test(e.name)) out.push({ dir: root, config: path.relative(root, path.join(dir, e.name)) });
      if (d >= depth) return;
      for (const e of ents) if (e.isDirectory() && !e.name.startsWith(".") && !SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), d + 1);
    };
    walk(root, 0);
  }
  return out.slice(0, 20);
}

// Skills (name or description) and plugins (name) about Playwright, e2e or testing, from the project's tool catalog.
export const TESTING_RE = /playwright|\be2e\b|end[- ]to[- ]end|testing|\bqa\b/i;
export function testingTools(cat) {
  return {
    skills: (cat?.skills || []).filter((s) => TESTING_RE.test(`${s.name} ${s.description || ""}`)).map((s) => ({ name: s.name, description: s.description || "", enabled: s.enabled !== false })),
    plugins: (cat?.plugins || []).filter((p) => TESTING_RE.test(p.name)).map((p) => ({ name: p.name, enabled: !!p.enabled })),
  };
}
