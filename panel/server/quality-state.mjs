// Quality standards of a task: what it touched, in which repos, and how each standard is (see ../quality.mjs).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { real, repoRoot, workSince } from "../changes.mjs";
import * as quality from "../quality.mjs";
import { noteRepo, repoOfPath, shellWork } from "../repos.mjs";
import { chats, touch } from "./chats.mjs";
import { DATA, tilde } from "./config.mjs";
import { L } from "./i18n.mjs";
import { locate, projectTarget, projects } from "./projects.mjs";
import { readJSON, short, writeJSON } from "./util.mjs";

// The person's own standards (every project) and the hashes of repo files whose commands they trusted.
const QUALITY_FILE = path.join(DATA, "quality.json");
export const qualityPrefs = readJSON(QUALITY_FILE, {});
qualityPrefs.standards ||= [];
qualityPrefs.trusted ||= [];
export const saveQualityPrefs = () => writeJSON(QUALITY_FILE, qualityPrefs);
export const qualityRuns = new Map(); // chat id -> AbortController of the check running now
// How many commands run side by side. Test runners, linters and builds already use every core on their own
// (vitest starts one worker per core), so more than a couple at once only adds memory, not speed: five at once
// filled 30 GB and swap and the system killed the desktop. At most one per 8 cores (2 on 16),
// and one per 6 GB of memory still available (so checks already running in other tasks leave less room).
export const commandLanes = (n) => {
  const cores = os.availableParallelism?.() || os.cpus().length;
  const byMemory = Math.floor(os.freemem() / (6 * 2 ** 30)); // freemem = MemAvailable on Linux
  return Math.max(1, Math.min(n, Math.ceil(cores / 8), byMemory));
};

// Files the task changed (its own edits and its subagents'), relative to the folder checked: what decides which standards
// apply. Edit and Write say so themselves; what a command changed, and in which copy of the repo, is asked to git when the
// turn ends (lookAtWork, changes.mjs).
const EDIT_TOOLS = /^(Edit|MultiEdit|Write|NotebookEdit)$/;
// The folder whose files are checked: the task's, or the copy (worktree) of its repo where it last worked.
export const qualityDir = (chat) => (chat.workdir && fs.existsSync(chat.workdir) ? chat.workdir : chat.cwd);
const workText = new Map(); // chat id -> this turn's commands and edited paths, to know which copies it names
export function noteTouched(chat, name, inp, sub = false) {
  const abs = EDIT_TOOLS.test(name) ? inp?.file_path || inp?.notebook_path : "", said = abs || (name === "Bash" ? inp?.command : "");
  if (typeof said !== "string" || !said) return;
  (chat.work ||= {}).pending = true;
  workText.set(chat.id, ((workText.get(chat.id) || "") + "\n" + said).slice(-200_000));
  if (!abs) return noteShell(chat, inp, sub);
  const dir = qualityDir(chat), full = path.resolve(chat.cwd, abs), rel = path.relative(dir, full).split(path.sep).join("/");
  // In a workspace: which repo it belongs to, also outside the task's own folder.
  const hit = workspaceRepo(chat, full), home = homeRepo(chat);
  if (hit) {
    noteRepo(chat, home, { ...hit, file: true });
    if (hit.name !== home) qualityChanged(chat, hit.name);
  }
  if (!rel || rel.startsWith("../") || path.isAbsolute(rel)) return;
  // Inside a copy that hangs from this folder (.claude/worktrees/x): git says it, as that copy's.
  for (let d = path.dirname(full); d !== dir && d.startsWith(dir); d = path.dirname(d)) { try { if (fs.statSync(path.join(d, ".git")).isFile()) return; } catch {} }
  addTouched(chat, [rel]);
}
function addTouched(chat, files) {
  qualityChanged(chat, homeRepo(chat));
  chat.touched = [...new Set([...(chat.touched || []), ...files])].slice(-500);
}
// Something changed in a repo since its standards were checked: only those are checked again.
export function qualityChanged(chat, repo) {
  chat.qualityDirty = true;
  chat.qualityEdited = true; // changed something since it was last sent back
  const list = (chat.dirtyRepos ||= []);
  if (!list.includes(repo)) list.push(repo);
}
// The turn is ending: what did it change, and where? Since the message that started it, or the last time this looked.
export async function lookAtWork(chat) {
  if (!chat.work?.pending) return;
  const text = workText.get(chat.id) || "", say = (t, v) => touch(chat, { t: "system", icon: "alert", text: L(t, v) });
  let found;
  const top = await repoRoot(chat.cwd), home = homeRepo(chat);
  try {
    const proj = projects().find((p) => p.name === chat.project);
    found = await workSince({
      repos: top ? [chat.cwd, ...Object.entries(chat.repoWork || {}).filter(([n, w]) => n !== home && fs.existsSync(w.dir)).map(([, w]) => w.dir)] : proj?.workspace ? proj.repos.filter((r) => !r.worktreeOf).map((r) => r.path) : [],
      since: chat.work.since || chat.asks.at(-1)?.ts || Date.now(), text, known: chat.work.copies || [],
      busy: [...chats.values()].filter((c) => c.id !== chat.id && !c.archived && c.status !== "idle").flatMap((c) => [c.cwd, c.workdir].filter(Boolean)),
    });
  } catch (e) { return say("quality.quality_i_couldnt_ask_git", { e: short(e.message, 200) }); }
  workText.delete(chat.id);
  chat.work.pending = false;
  // Each one as the folder to check and the files in it: a task may work in a folder of the repo, or above several repos.
  const places = new Map(), latest = new Map(); // repo -> the copy of it where the latest change is
  for (const [i, w] of found.entries()) {
    if (w.shared) { say("quality.quality_there_changes_d_but", { d: tilde(w.root) }); continue; }
    // In a workspace, each repo keeps its own list and is checked on its own. The latest one is where it works now.
    const hit = workspaceRepo(chat, w.root);
    if (hit && hit.name !== home) {
      const last = latest.get(hit.name);
      if (last) { say("quality.quality_checking_d_last_folder", { d: tilde(last), o: tilde(w.root) }); continue; }
      latest.set(hit.name, w.root);
      for (const rel of w.files) noteRepo(chat, home, { name: hit.name, dir: hit.dir, rel, file: true }, i === 0);
      qualityChanged(chat, hit.name);
      if (!w.home) { chat.work.copies = [...new Set([w.root, ...(chat.work.copies || [])])].slice(0, 10); continue; }
      if (top) continue;
    }
    const under = top ? path.relative(top, real(chat.cwd)) : "", sub = path.join(w.root, under);
    const dir = w.home ? chat.cwd : fs.existsSync(sub) ? sub : w.root;
    const prefix = top && dir !== w.root && under ? under.split(path.sep).join("/") + "/" : "", into = !top && w.home ? path.relative(chat.cwd, w.repo) + "/" : "";
    const files = w.files.filter((f) => f.startsWith(prefix)).map((f) => into + f.slice(prefix.length));
    if (files.length) places.set(dir, [...(places.get(dir) || []), ...files]);
    if (!w.home) chat.work.copies = [...new Set([w.root, ...(chat.work.copies || [])])].slice(0, 10);
  }
  if (!places.size) return;
  const [[dir, files], ...others] = places;
  if (dir !== qualityDir(chat)) {
    chat.touched = [];
    if (dir === chat.cwd) delete chat.workdir; else chat.workdir = dir;
  }
  addTouched(chat, files);
  if (others.length) say("quality.quality_checking_d_last_folder", { d: tilde(dir), o: others.map(([d]) => tilde(d)).join(", ") });
  if (dir !== chat.cwd && quality.readRepo(chat.cwd).exists && !quality.readRepo(dir).exists) say("quality.quality_d_doesnt_repos_standards", { d: tilde(dir), f: quality.REPO_FILE });
}

const workspaceOf = (project) => projects().find((p) => p.name === project && p.workspace);
const workspaceRepo = (chat, abs) => { const ws = workspaceOf(chat.project); return ws ? repoOfPath(ws.repos, abs) : null; };
// The repo the task's own folder belongs to; "" at the root of a workspace and in a project that is a single repo.
export const homeRepo = (chat) => chat.repo || locate(chat.cwd).repo;
// A command that commits, pushes or opens a PR in a repo: the task works there too, whoever edited the files.
function noteShell(chat, inp, sub) {
  if (!workspaceOf(chat.project)) return;
  const { dirs, cwd } = shellWork(inp?.command, chat.shellDir || chat.cwd);
  for (const d of dirs) { const hit = workspaceRepo(chat, d); if (hit) noteRepo(chat, homeRepo(chat), hit); }
  // The main conversation's shell stays where a cd left it (inside the task's folder); a subagent's does not.
  if (!sub) chat.shellDir = cwd === chat.cwd || !cwd.startsWith(chat.cwd + path.sep) ? undefined : cwd;
}
// The checkout of one repo for a task: its own folder, the copy it works in, or the workspace's.
export function repoDir(chat, name) {
  if (!name || name === homeRepo(chat)) return qualityDir(chat);
  const w = chat.repoWork && Object.hasOwn(chat.repoWork, name) ? chat.repoWork[name] : null;
  if (w && fs.existsSync(w.dir)) return w.dir;
  return projectTarget(chat.project, name).target?.path || chat.cwd;
}
// Each folder with standards of its own: the task's, and every other repo it has changed. `at` tells apart
// the keys of standards with the same name in two repos.
export function qualityScopes(chat) {
  const home = homeRepo(chat), ws = workspaceOf(chat.project);
  const touched = chat.touched || [];
  const root = ws && !home && chat.cwd === ws.path;
  // A task from before the panel told repos apart: its files say where it worked.
  if (root && !chat.repoWork) for (const f of touched) { const hit = repoOfPath(ws.repos, path.join(chat.cwd, f)); if (hit) noteRepo(chat, "", { ...hit, file: true }); }
  const inRepo = (f) => ws.repos.some((r) => f.startsWith(r.name + "/"));
  return [
    // At the root, your own standards are checked in each repo; here, only for files outside all of them.
    { repo: home, at: "", cwd: qualityDir(chat), touched, mine: root ? touched.filter((f) => !inRepo(f)) : touched },
    ...Object.entries(chat.repoWork || {}).filter(([name, w]) => name !== home && fs.existsSync(w.dir))
      .map(([name, w]) => ({ repo: name, at: "@" + name, cwd: w.dir, touched: w.touched, mine: w.touched })),
  ];
}
// One of them by name; a repo the task has not changed yet shows what it would be held to.
export function qualityScope(chat, name = "") {
  const home = homeRepo(chat);
  if (!name || name === home) return qualityScopes(chat)[0];
  return qualityScopes(chat).find((s) => s.repo === name) || { repo: name, at: "@" + name, cwd: repoDir(chat, name), touched: [], mine: [] };
}

export const NO_RUN = new Set(["manual", "checks"]); // nothing of the repo's runs on this computer
export function qualityState(scope) {
  const { repo, all } = quality.standardsFor(scope.cwd, qualityPrefs.standards);
  const hasCommands = repo.standards.some((s) => !NO_RUN.has(s.kind)); // commands, and screenshots (they start the app)
  const trusted = !hasCommands || qualityPrefs.trusted.includes(repo.hash);
  const applies = all.filter((s) => quality.matches(s, s.scope === "me" ? scope.mine : scope.touched))
    .map((s) => ({ ...s, key: s.key + scope.at, cwd: scope.cwd, trusted, ...(scope.repo && { repo: scope.repo }) }));
  return { repo, all, trusted, hasCommands, applies };
}
// Standards left unchecked because their commands weren't approved, and now they are.
export const approvedSince = (chat, applies) => (chat.quality?.items || []).some((i) => i.state === "untrusted" && applies.some((s) => s.key === i.key && s.trusted));
// What the checked files hold (and the standards they are held to): the same before and after a commit, so opening the PR
// doesn't make the panel check again, nor forget what the person confirmed or accepted.
export function workSig(chat) {
  const h = crypto.createHash("sha256");
  for (const s of qualityScopes(chat)) {
    h.update(JSON.stringify([s.cwd, quality.readRepo(s.cwd).hash, qualityPrefs.standards]));
    for (const f of [...s.touched].sort()) { h.update("\0" + f + "\0"); try { h.update(fs.readFileSync(path.join(s.cwd, f))); } catch { h.update("-"); } }
  }
  return h.digest("hex");
}
// Nothing new since the last check, and nothing left to check again: it stands.
export function keepCheck(chat) {
  const q = chat.quality;
  if (!chat.qualityDirty || !q?.sig) return;
  const sig = workSig(chat), open = (q.items || []).some((i) => i.blocking && /^(fail|queued|stopped)$/.test(i.state));
  if (q.sig !== sig || (open && q.accepted?.sig !== sig)) return;
  chat.qualityDirty = false; chat.dirtyRepos = [];
}
// What still stands between the task and done: standards that count and aren't met, whatever the reason.
// Those that only warn are left out. `checks: false`: the PR isn't open yet, so its checks can't be asked for.
export function openStandards(chat, { checks = true } = {}) {
  const off = new Set(chat.qualityOff || []), items = new Map((chat.quality?.items || []).map((i) => [i.key, i]));
  return qualityScopes(chat).flatMap((s) => qualityState(s).applies)
    .filter((s) => !off.has(s.key) && (s.kind === "manual" || s.blocking !== false) && (checks || s.kind !== "checks"))
    .map((s) => {
      const was = items.get(s.key)?.state, fresh = s.kind === "manual" ? "todo" : s.kind === "checks" ? "waiting" : "queued";
      const dirty = chat.qualityDirty && (!chat.dirtyRepos || chat.dirtyRepos.includes(s.repo || ""));
      return { key: s.key, kind: s.kind, name: qualityName(s), state: !was || (dirty && was !== "fail") ? fresh : was };
    }).filter((s) => s.state !== "pass" && s.state !== "skip");
}
// The person decided to go on without these: it holds for this exact work, and not for what fails later.
export function acceptOpen(chat, open) {
  const q = (chat.quality ||= { items: [], at: Date.now() }), sig = workSig(chat);
  q.accepted = { sig, keys: [...new Set([...(q.accepted?.sig === sig ? q.accepted.keys : []), ...open.map((s) => s.key + " " + s.state)])] };
}
export function isAccepted(chat, open) {
  const a = chat.quality?.accepted;
  return !!a && open.every((s) => a.keys.includes(s.key + " " + s.state)) && a.sig === workSig(chat);
}
export const qualityName = (x) => (x.repo ? `${x.repo}: ${x.name}` : x.name);

export function qualityBriefing(chat) {
  try {
    const ws = workspaceOf(chat.project), home = homeRepo(chat);
    const others = (ws?.repos || []).filter((r) => r.name !== home && !r.worktreeOf).map((r) => ({ name: r.name, standards: quality.readRepo(r.path).standards })).filter((r) => r.standards.length);
    return quality.briefing(quality.standardsFor(qualityDir(chat), qualityPrefs.standards).all, others, !!home);
  } catch { return ""; }
}
// At the root of a workspace with a repo picked in the panel: what a request that names none is about.
export function repoBriefing(chat) {
  const ws = workspaceOf(chat.project);
  if (!ws || homeRepo(chat) || !chat.activeRepo || !ws.repos.some((r) => r.name === chat.activeRepo)) return "";
  return `# Repos of this project\n\nThis folder holds several git repos: ${ws.repos.filter((r) => !r.worktreeOf).map((r) => r.name).join(", ")}. The person has "${chat.activeRepo}" selected in the panel: when a request doesn't say which repo it is about, take that one. Each repo has its own branch, pull requests and standards.`;
}
