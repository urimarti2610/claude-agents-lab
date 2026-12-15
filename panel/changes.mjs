// What a task changed, asked to git when its turn ends: the edits made from a terminal (sed, a script, `git apply`) leave
// no Edit or Write to count, and a task can work in another copy (git worktree) of its repo. Changed since a moment means:
// files in the commits made there since then (the reflog tells a commit made there from one that came with a pull), and
// files not committed yet that were written since then. Nothing has to be remembered from before the turn.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const git = (cwd, ...args) => new Promise((resolve, reject) => {
  execFile("git", ["--no-optional-locks", "-C", cwd, ...args], { encoding: "utf8", timeout: 20_000, maxBuffer: 32 << 20 }, (err, out, stderr) =>
    err ? reject(new Error(String(stderr || err.message).trim())) : resolve(out));
});
export const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const MADE_HERE = /^(commit|cherry-pick|revert|am)\b|^rebase.*\((pick|reword|edit|squash|fixup|continue)\)/;
const NOT_WORK = new Set([".claude/settings.local.json"]); // the panel's own switches

/** The folder's repo root, or "" outside a repo. */
export const repoRoot = (dir) => git(dir, "rev-parse", "--show-toplevel").then((o) => real(o.trim()), () => "");

/** Every copy of the repo `dir` is in (its worktrees, the main one included) that is still on disk. */
export async function copiesOf(dir) {
  const out = await git(dir, "worktree", "list", "--porcelain");
  return out.split("\n\n").filter((b) => !/^bare$/m.test(b)).map((b) => /^worktree (.+)$/m.exec(b)?.[1]).filter((p) => p && fs.existsSync(p)).map(real);
}

/** Does this text (commands, file paths) name that copy? By its path, or by its folder's name (`cd $W/my-copy`). */
export function names(text, dir) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), base = path.basename(dir);
  return new RegExp(`${esc(dir)}(?![\\w.-])`).test(text) || (base.length >= 4 && new RegExp(`(^|[^\\w.-])${esc(base)}(?![\\w-])`).test(text));
}

/** { files (relative to the copy's root), at (when the last one changed, ms) } changed in a copy since `since` (ms). */
export async function changedSince(root, since) {
  const files = new Set();
  let at = 0;
  // The reflog counts in whole seconds.
  const log = await git(root, "log", "-g", "-n", "500", "--date=unix", "--format=%gd%x09%H%x09%gs", "HEAD").catch(() => ""); // no commits yet
  const commits = new Map();
  for (const l of log.split("\n")) {
    const m = /@\{(\d+)\}\t([0-9a-f]+)\t(.*)$/.exec(l);
    if (m && +m[1] >= Math.floor(since / 1000) && MADE_HERE.test(m[3])) commits.set(m[2], Math.max(commits.get(m[2]) || 0, +m[1] * 1000));
  }
  for (const [sha, t] of commits) {
    // -c: of a merge, only what was written by hand to solve it.
    const list = (await git(root, "diff-tree", "-r", "-c", "--root", "--no-commit-id", "--name-only", "-z", sha)).split("\0").filter(Boolean);
    for (const f of list) files.add(f);
    if (list.length) at = Math.max(at, t);
  }
  const st = (await git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all")).split("\0");
  for (let i = 0; i < st.length; i++) {
    const code = st[i].slice(0, 2), f = st[i].slice(3);
    if (/[RC]/.test(code)) i++; // followed by the old name
    if (!f || f.endsWith("/") || NOT_WORK.has(f)) continue; // "dir/": another repo inside
    const t = changedAt(path.join(root, f));
    if (t >= since) { files.add(f); at = Math.max(at, t); }
  }
  return { files: [...files].filter((f) => !NOT_WORK.has(f)), at };
}
/**
 * What the code in `dir`'s repo is right now, as one id: the git tree of everything in it, committed or not. Committing,
 * pushing or switching to a branch with the same content doesn't change it. `touched` (relative to `dir`) adds the ones
 * git ignores (a .env). "" when git can't say. Works on a copy of the index and throwaway objects: the repo is not written.
 */
export async function contentId(dir, touched = []) {
  let tmp;
  try {
    const root = await repoRoot(dir);
    if (!root) return "";
    const [index, objects] = (await git(root, "rev-parse", "--path-format=absolute", "--git-path", "index", "--git-path", "objects")).trim().split("\n");
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "panel-tree-"));
    const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, "index"), GIT_OBJECT_DIRECTORY: path.join(tmp, "objects"), GIT_ALTERNATE_OBJECT_DIRECTORIES: objects };
    fs.mkdirSync(env.GIT_OBJECT_DIRECTORY);
    // What git already knows, so only changed files are read. With its own date (down to the second): git reads again the
    // files written around then, as one changed right after a commit can keep its size and date; a newer copy hides it.
    if (fs.existsSync(index)) {
      fs.copyFileSync(index, env.GIT_INDEX_FILE);
      const t = Math.floor(fs.statSync(index).mtimeMs / 1000);
      fs.utimesSync(env.GIT_INDEX_FILE, t, t);
    }
    const run = (...args) => new Promise((resolve, reject) => execFile("git", ["-C", root, ...args], { encoding: "utf8", timeout: 20_000, maxBuffer: 32 << 20, env }, (err, out) => err ? reject(err) : resolve(out)));
    // Taken out afterwards, not with :(exclude): git fails on an exclude that names an ignored path (a gitignored .claude/).
    await run("add", "-A", "--", ".");
    await run("rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ...NOT_WORK, ".claude/worktrees");
    const id = createHash("sha256").update(await run("write-tree"));
    const ignored = touched.length ? (await git(dir, "-c", "core.quotePath=false", "check-ignore", "--", ...touched).catch(() => "")).split("\n").filter(Boolean).sort() : [];
    for (const f of ignored) { if (NOT_WORK.has(f)) continue; id.update("\0" + f + "\0"); try { id.update(fs.readFileSync(path.join(dir, f))); } catch {} }
    return id.digest("hex");
  } catch { return ""; }
  finally { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
}
// ctime, not mtime: copying or restoring a file can keep an old mtime. For a deleted file, its nearest folder left.
function changedAt(abs) {
  try { return fs.lstatSync(abs).ctimeMs; } catch {}
  for (let d = path.dirname(abs); d !== path.dirname(d); d = path.dirname(d)) { try { return fs.statSync(d).ctimeMs; } catch {} }
  return 0;
}

/**
 * Where a task worked since `since`: its own folder, and the copies of its repo that its commands or edits name.
 * → [{ root, repo (the one given), home, files, at, shared }], the latest first; `shared` when another working task uses that folder.
 */
export async function workSince({ repos, since, text, known = [], busy = [] }) {
  const out = [], seen = new Set(), inUse = new Set(busy.map(real)), mine = new Set(known.map(real));
  for (const repo of repos) {
    const home = await repoRoot(repo);
    if (!home) continue;
    // The deepest first, taking each one's mentions out: "app/.claude/worktrees/x" names x, not app.
    let rest = text;
    for (const root of (await copiesOf(home)).sort((a, b) => b.length - a.length)) {
      const named = names(rest, root);
      rest = rest.replace(new RegExp(`[^\\s"'=;]*/${path.basename(root).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`, "g"), " ");
      if (seen.has(root) || (root !== home && !mine.has(root) && !named)) continue;
      seen.add(root);
      const c = await changedSince(root, since);
      if (c.files.length) out.push({ root, repo, home: root === home, ...c, shared: inUse.has(root) });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * The file a message names, which may give only the end of its path ("server.mjs" for panel/server.mjs) or be in another
 * copy of the repo. `dirs`: where to look, the best first; `touched`: what the task changed, to choose between several.
 * → { abs }, { many: [abs…] } when it can't tell which one, or {} .
 */
export async function findFile(raw, dirs, touched = []) {
  const there = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
  if (path.isAbsolute(raw)) return there(raw) ? { abs: raw } : {};
  const exact = dirs.map((d) => path.resolve(d, raw)).find(there);
  if (exact) return { abs: exact };
  const rel = path.posix.normalize(raw);
  if (rel.startsWith("..")) return {};
  for (const d of dirs) {
    // Tracked and new files, without what .gitignore leaves out (node_modules…).
    const all = (await git(d, "ls-files", "-co", "--exclude-standard", "-z").catch(() => "")).split("\0");
    const hits = [...new Set(all.filter((f) => f.endsWith("/" + rel)))].filter((f) => there(path.join(d, f)));
    const mine = hits.filter((f) => touched.includes(f)), pick = hits.length === 1 ? hits : mine;
    if (pick.length === 1) return { abs: path.join(d, pick[0]) };
    if (hits.length) return { many: hits.map((f) => path.join(d, f)) };
  }
  return {};
}
