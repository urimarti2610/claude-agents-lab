// What Claude knows of a project, for the Contexto tab. Nothing here asks a model: it is read from the disk, from what
// the panel already keeps and, for each branch's PR, from GitHub.
import fs from "node:fs";
import path from "node:path";
import { toolPrefs } from "./caches.mjs";
import { chats } from "./chats.mjs";
import { repoBar } from "./git-state.mjs";
import { jiraConfig, jiraLinks } from "./jira-core.mjs";
import { projectContext, sharedDoc } from "./project-context.mjs";
import { projectTarget } from "./projects.mjs";
import { qualityPrefs, qualityState } from "./quality-state.mjs";
import { myRole, teamFor, teamSkillsOn } from "./teams.mjs";
import { clip, short } from "./util.mjs";

export const MAX_INSTRUCTIONS = 256 * 1024;
const FILES = ["CLAUDE.md", ".claude/CLAUDE.md"]; // the two places Claude Code reads a repo's instructions from
const MAX_SKILL = 6000; // a team skill's text, to read it on the page
const GH_WAIT = 4000; // offline, the rest must not wait for GitHub

// The instructions of a folder: { file, abs } when there are, { file, error } when they can't be shown, or null.
// The real path has to be inside the folder: a link to somewhere else is not followed.
function findInstructions(dir) {
  let root;
  try { root = fs.realpathSync(dir); } catch { return null; }
  for (const file of FILES) {
    let abs, st;
    try { abs = fs.realpathSync(path.join(root, file)); st = fs.statSync(abs); } catch { continue; }
    if (!abs.startsWith(root + path.sep)) return { file, error: "outside" };
    if (!st.isFile()) continue;
    return st.size > MAX_INSTRUCTIONS ? { file, error: "big" } : { file, abs };
  }
  return null;
}
// Its first rules, to recognise it at a glance: the list items or, without any, the first sentences.
export function rulesOf(text, n = 4) {
  const lines = text.replace(/<!--[\s\S]*?-->/g, "").replace(/^(`{3,}|~{3,})[\s\S]*?^\1/gm, "").split("\n").map((l) => l.trim());
  const items = lines.filter((l) => /^([-*+]|\d+[.)])\s+\S/.test(l)).map((l) => l.replace(/^([-*+]|\d+[.)])\s+(\[[ x]\]\s+)?/i, ""));
  return (items.length ? items : lines.filter((l) => l && !/^([#>|@]|-{3,}|={3,})/.test(l))).slice(0, n)
    .map((l) => short(l.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*|__|`/g, ""), 160));
}
function instructionsIn(repo, dir) {
  const f = findInstructions(dir);
  if (!f) return { repo, exists: false, lines: 0, rules: [] };
  if (f.error) return { repo, exists: true, lines: 0, rules: [], file: f.file, error: f.error };
  try { const text = fs.readFileSync(f.abs, "utf8").trim(); return { repo, exists: true, lines: text ? text.split("\n").length : 0, rules: rulesOf(text), file: f.file }; }
  catch { return { repo, exists: true, lines: 0, rules: [], file: f.file, error: "unreadable" }; }
}
const folderOf = (project, repo) => { const { proj, target } = projectTarget(project, repo); return (target || proj).path; };

// The text of a repo's CLAUDE.md ("" when it has none). `repo`: one of the project's, or "" for its folder.
export async function instructionsOf(project, repo) {
  const f = findInstructions(folderOf(project, repo));
  if (!f) return { text: "" };
  return f.error ? { text: "", file: f.file, error: f.error } : { text: fs.readFileSync(f.abs, "utf8"), file: f.file };
}
// The file itself, to open it in the editor; null when there is none or it isn't in the repo.
export function instructionsFile(project, repo) {
  const dir = folderOf(project, repo), f = findInstructions(dir);
  return f && f.error !== "outside" ? { dir, file: path.join(dir, f.file) } : null;
}

// Writes a repo's CLAUDE.md from the page: the one Claude reads (also through a link inside the repo), or a new CLAUDE.md
// at its root. Never one that points out of the repo, nor one too big to have been shown.
export function saveInstructions(project, repo, text) {
  text = String(text ?? "").replace(/\r\n/g, "\n");
  if (Buffer.byteLength(text) > MAX_INSTRUCTIONS) return { error: "big" };
  const dir = folderOf(project, repo), f = findInstructions(dir);
  if (f?.error) return { error: f.error };
  let target = f?.abs;
  if (!target) { try { target = path.join(fs.realpathSync(dir), FILES[0]); } catch { return { error: "unreadable" }; } }
  fs.writeFileSync(target, text.trim() ? text.replace(/\s*$/, "\n") : "");
  return instructionsIn(repo, dir);
}

// The task it was left at: what was asked last and how Claude ended, as they are saved.
function lastTask(project) {
  const c = [...chats.values()].filter((x) => x.project === project && x.asks?.length).sort((a, b) => b.updated - a.updated)[0];
  return c ? { chatId: c.id, title: c.title || "", updated: c.updated, ask: short(c.asks.at(-1).text, 300), summary: clip(c.lastReply, 600), status: c.status, archived: !!c.archived } : null;
}

async function repoRow(project, name) {
  const read = async (full) => (await repoBar(project, null, name, full)).repos[0];
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, GH_WAIT, null); });
  const r = (await Promise.race([read(true), late])) || (await read(false));
  clearTimeout(timer);
  return { name: r.label, branch: r.branch, changes: r.changes, ahead: r.ahead, behind: r.behind, isRepo: r.isRepo, pr: r.pr?.state === "OPEN" ? { number: r.pr.number, title: r.pr.title, url: r.pr.url, draft: !!r.pr.draft } : null };
}

// The shared document and what it links, as the local copy has them. Someone in product sees no GitHub: neither address nor
// name. `file` stays: it is how the page asks for that document, never shown.
const hidden = (url) => myRole() === "pm" && /^https:\/\/([\w-]+\.)*github\.com(\/|$)/i.test(url);
function docsOf(project) {
  const files = projectContext.files(project), hide = (kind) => myRole() === "pm" && kind === "github";
  if (!files) return [];
  return [...files.files.filter((f) => f.file !== "INDEX.md"), ...files.others]
    .map((d) => ({ title: short(d.title || d.url || d.file, 160), kind: hide(d.kind) ? "" : d.kind || "link", url: hide(d.kind) ? "" : d.url || "", file: d.file || "", error: d.error || "" }))
    .filter((d) => !hidden(d.url));
}

// The team's skills for this role, and the ones that live in the project's own folders.
function skillsIn(project, folders) {
  const off = toolPrefs[project]?.skillsOff || [], from = teamFor(project)?.title || "", own = new Map();
  for (const [repo, dir] of folders) {
    let names = [];
    try { names = fs.readdirSync(path.join(dir, ".claude/skills")); } catch { continue; }
    for (const n of names.sort()) if (!own.has(n) && !off.includes(n) && fs.existsSync(path.join(dir, ".claude/skills", n, "SKILL.md"))) own.set(n, { name: n, title: n, from: repo });
  }
  return [...own.values(), ...teamSkillsOn(project).map((s) => ({ name: s.full, title: s.title || s.name, from, team: true, role: s.role || "all", body: clip(s.body, MAX_SKILL) }))];
}
// What has to pass before Claude may call something done: each repo's, and the person's own once.
function qualityIn(folders) {
  const out = (qualityPrefs.standards || []).map((s) => ({ name: s.name, kind: s.kind, repo: "", mine: true, ...(s.run && { run: s.run }) }));
  for (const [repo, dir] of folders) for (const s of qualityState({ cwd: dir, touched: [], mine: [], at: "" }).all) if (s.scope === "repo") out.push({ name: s.name, kind: s.kind, repo, ...(s.run && { run: s.run }) });
  return out;
}

// Each part on its own: one that fails says so and the others still come.
const part = async (fn) => { try { return await fn(); } catch (e) { return { error: short(e.message, 200) }; } };
export async function projectInfo(project) {
  const { proj } = projectTarget(project, ""), repos = proj.workspace ? proj.repos.filter((r) => !r.worktreeOf).map((r) => [r.name, r.path]) : [["", proj.path]];
  const folders = proj.workspace ? [["", proj.path], ...repos] : repos, st = sharedDoc(project) ? projectContext.status(project) : null;
  const product = myRole() === "pm"; // no repos, nor what is read from each one, for product
  const [last, instructions, rows, docs, skills, quality] = await Promise.all([
    part(() => lastTask(project)),
    part(() => (product ? [] : folders.map(([name, dir]) => instructionsIn(name, dir)))),
    part(() => (product ? [] : Promise.all(repos.map(([name]) => repoRow(project, name))))),
    part(() => docsOf(project)),
    part(() => skillsIn(project, folders).map((s) => (product && !s.team ? { ...s, from: "" } : s))),
    part(() => qualityIn(folders).map((q) => (product ? { name: q.name, kind: q.kind, mine: q.mine, repo: "" } : q))),
  ]);
  return {
    project, workspace: !!proj.workspace, last, instructions, repos: rows, docs, hasDoc: !!sharedDoc(project), docUrl: hidden(sharedDoc(project)) ? "" : sharedDoc(project), docStatus: st && { checkedAt: st.checkedAt, syncing: st.syncing, error: st.error },
    skills, quality, jira: { configured: !!jiraConfig(), linked: jiraLinks[project] || null },
  };
}
