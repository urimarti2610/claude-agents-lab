// What GitHub says of every project, read in the background for the page with all of them.
// project -> { at, repos, prs: { open, ready, failing }, deploy: { repo, name, url } | null, alerts, byRepo, error }
// byRepo: only the repos of a folder with something worth a look, { [name]: { ready, failing, deploy: the broken workflow's name or "", alerts } }.
import { broadcast } from "./events.mjs";
import { checkSummary, ghCached, ghJSON, openPrs } from "./gh.mjs";
import { dependabotAlerts, prExtras, projectRepo } from "./github.mjs";
import { projectsNow } from "./projects.mjs";
import { myRole } from "./teams.mjs";
import { short } from "./util.mjs";

const signals = new Map();
const lastRead = new Map(); // owner/repo -> what was read the last time it could be
const CAN_MERGE = new Set(["CLEAN", "HAS_HOOKS", "UNSTABLE"]), FINE = new Set(["success", "skipped", "neutral"]);
// Product has no GitHub: for that role nothing is read and nothing is sent.
const off = () => myRole() === "pm";
let read = false; // whether every project was looked at once since the panel started
export const signalsReading = () => !read && !off();
export const signalsNow = () => (off() ? {} : Object.fromEntries(signals));

// Ready: GitHub would merge it now, every check passed, nobody asked for changes and no comment is left open (extras: what prExtras knows of each).
export function prSignals(prs = [], extras = {}) {
  const out = { open: prs.length, ready: 0, failing: 0 };
  for (const p of prs) {
    const c = checkSummary(p.statusCheckRollup || []);
    if (c.fail) out.failing++;
    else if (!p.isDraft && !c.pending && !extras[p.number]?.unresolved && p.reviewDecision !== "CHANGES_REQUESTED" && CAN_MERGE.has(p.mergeStateStatus)) out.ready++;
  }
  return out;
}
// The workflow that is broken on the default branch now: one that failed and passed later is not. A deploy goes before the rest.
export function brokenRun(runs = [], branch = "main") {
  const last = new Map();
  for (const r of [...runs].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))))
    if (r.headBranch === branch && r.status === "completed" && !last.has(r.workflowName)) last.set(r.workflowName, r);
  const broken = [...last.values()].filter((r) => !FINE.has(r.conclusion));
  return broken.find((r) => DEPLOY_RE.test(r.workflowName)) || broken[0] || null;
}
const DEPLOY_RE = /deploy|despl|release|publish|pages/i;

async function readRepo(r, old) {
  const list = await openPrs(r.repo);
  const prs = prSignals(list, list.length ? await ghCached("prx:" + r.repo, 20_000, () => prExtras(r.repo)) : {});
  const run = brokenRun(await ghCached("mainruns:" + r.repo, 20_000, () => ghJSON(["run", "list", "-R", r.repo, "--branch", r.defaultBranch, "--limit", "15", "--json",
    "workflowName,status,conclusion,headBranch,url,createdAt"])), r.defaultBranch);
  const sec = await ghCached("sec:" + r.repo, 300_000, () => dependabotAlerts(r.repo));
  // No alerts to read (off, or no permission) is 0; an answer that failed keeps what was known.
  return { prs, deploy: run ? { name: run.workflowName, url: run.url } : null, alerts: sec.enabled ? sec.alerts.length : sec.disabled ? 0 : old?.alerts || 0 };
}

async function readProject(p) {
  const names = p.workspace ? p.repos.filter((x) => !x.worktreeOf).map((x) => x.name) : [""], seen = new Set();
  const s = { at: Date.now(), repos: 0, prs: { open: 0, ready: 0, failing: 0 }, deploy: null, alerts: 0, byRepo: {}, error: "" };
  for (const name of names) {
    if (off()) return null;
    const key = p.name + "/" + name;
    let one = lastRead.get(key);
    try {
      const r = await projectRepo(p.name, name);
      if (!r) { lastRead.delete(key); continue; }
      if (seen.has(r.repo)) continue;
      seen.add(r.repo);
      one = await readRepo(r, one); lastRead.set(key, one);
    } catch (e) { s.error = short(e.message, 200); }
    if (!one) continue;
    s.repos++;
    for (const k of ["open", "ready", "failing"]) s.prs[k] += one.prs[k];
    s.alerts += one.alerts;
    if (one.deploy && (!s.deploy || (DEPLOY_RE.test(one.deploy.name) && !DEPLOY_RE.test(s.deploy.name)))) s.deploy = { repo: name, ...one.deploy };
    if (name && (one.prs.ready || one.prs.failing || one.deploy || one.alerts)) s.byRepo[name] = { ready: one.prs.ready, failing: one.prs.failing, deploy: one.deploy?.name || "", alerts: one.alerts };
  }
  if (s.error) s.at = signals.get(p.name)?.at || 0; // how old what it shows is
  return s.repos || s.error ? s : null;
}
const same = (a, b) => JSON.stringify({ ...a, at: 0 }) === JSON.stringify({ ...b, at: 0 });
function keep(project, s) {
  const was = signals.get(project) || null;
  if (s) signals.set(project, s); else signals.delete(project);
  if (s ? !was || !same(was, s) : was) broadcast({ type: "signals", project, signals: s });
}

// One project after another, and one repo after another: never a burst of `gh` at once.
let running = null;
const inTurn = (fn) => (running = Promise.resolve(running).catch(() => {}).then(fn));
async function sweep(only) {
  if (off()) return;
  const list = await projectsNow();
  if (!only) for (const p of [...signals.keys()]) if (!list.some((x) => x.name === p)) keep(p, null);
  for (const p of list) {
    if (only && p.name !== only) continue;
    const s = await readProject(p);
    if (off()) return;
    keep(p.name, s);
  }
}
// Runs every 5 minutes (jobs.mjs); one still going is enough.
let sweeping = null;
export function signalsSweep() {
  return (sweeping ||= inTurn(() => sweep()).finally(() => {
    sweeping = null;
    if (signalsReading()) { read = true; broadcast({ type: "signals", reading: false }); }
  }));
}
// Something changed from the panel (a merge, a setting): that project again, once its GitHub answers are fresh.
const soon = new Map();
export function signalsSoon(project) {
  clearTimeout(soon.get(project));
  soon.set(project, setTimeout(() => { soon.delete(project); inTurn(() => sweep(project)).catch(() => {}); }, 1500).unref());
}
