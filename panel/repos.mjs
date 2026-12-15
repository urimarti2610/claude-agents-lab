// Which repos of a workspace a task is working in. A workspace is a folder with several git repos (frontend, backend…):
// a task may live in one of them or at the root, and change files in any. The panel reads it from what Claude does:
// the files it edits and the git commands that write, never from what it only reads.
import fs from "node:fs";
import path from "node:path";

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** The repo a checkout belongs to: itself, or the main one when it is a separate copy (git worktree). */
function mainOf(top) {
  let txt;
  try { txt = fs.readFileSync(path.join(top, ".git"), "utf8"); } catch { return top; } // a folder: the repo itself
  const dir = /^gitdir:\s*(.+)$/m.exec(txt)?.[1].trim();
  const m = dir && /^(.*)[/\\]\.git[/\\]worktrees[/\\][^/\\]+[/\\]?$/.exec(path.resolve(top, dir));
  return m ? m[1] : top;
}

/**
 * The workspace repo a path is in: { name, dir, rel }, or null. `dir` is the checkout itself, so a copy made anywhere
 * (git worktree) counts as its repo and its own branch is the one shown. The file may not exist yet.
 */
export function repoOfPath(repos, abs) {
  for (let dir = path.resolve(abs); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, ".git"))) {
      const top = real(dir), main = real(mainOf(dir));
      const hit = repos.find((r) => real(r.path) === top) || repos.find((r) => real(r.path) === main);
      // A repo inside another one (a submodule, a package with its own .git): the one around it is what counts.
      if (hit) return { name: hit.name, dir: real(hit.path) === top ? hit.path : dir, rel: path.relative(dir, path.resolve(abs)).split(path.sep).join("/") };
    }
    if (path.dirname(dir) === dir) return null;
  }
}

// Git and gh commands that mean work is being done there. Not pull, fetch or a plain switch: those are often run
// in every repo at once just to bring them up to date.
const GIT_WRITES = new Set(["add", "commit", "push", "merge", "rebase", "cherry-pick", "revert", "am", "apply", "mv", "rm"]);
const words = (s) => [...s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);

/** The folders a shell command works in, and where the shell ends up: { dirs, cwd }. */
export function shellWork(command, cwd) {
  const dirs = [];
  let cur = cwd, back = null, closed = false;
  const to = (d) => (d && !/[$`*?]/.test(d) && !d.startsWith("~") && d !== "-" ? path.resolve(cur, d) : null);
  // What comes after a heredoc is text (a commit message, a file), not commands.
  for (const part of String(command || "").split(/<<-?\s*['"]?\w/)[0].split(/&&|\|\|?|[;\n]/)) {
    if (back !== null && closed) { cur = back; back = null; }
    const t = part.trim();
    if (t.startsWith("(")) back = cur; // a subshell: its cd ends with it
    closed = t.endsWith(")");
    const w = words(t.replace(/^[({]\s*/, "").replace(/\s*\)$/, ""));
    while (/^[A-Za-z_]\w*=/.test(w[0] || "")) w.shift();
    if (w[0] === "cd") { cur = to(w[1]) || cur; continue; }
    if (w[0] === "gh") { if (w[1] === "pr" && ["create", "ready", "edit"].includes(w[2]) && !w.some((x) => /^(-R|--repo)/.test(x))) dirs.push(cur); continue; }
    if (w[0] !== "git") continue;
    let at = cur, i = 1;
    for (; w[i]?.startsWith("-"); i++) {
      if (w[i] === "-C") at = to(w[++i]); // a folder we can't read (a variable) counts for nothing
      else if (w[i] === "-c") i++;
    }
    const makesBranch = (w[i] === "switch" && w.some((x) => x === "-c" || x === "-C" || x === "--create")) || (w[i] === "checkout" && w.some((x) => x === "-b" || x === "-B"));
    if (at && (GIT_WRITES.has(w[i]) || makesBranch)) dirs.push(at);
  }
  return { dirs: [...new Set(dirs)], cwd: back !== null && closed ? back : cur };
}

const MAX_TOUCHED = 500;
/**
 * Notes that a task works in a repo. `chat.repoWork` keeps the repos apart from the one it lives in (`home`, "" at the root):
 * { name: { dir, touched } }. The repo in view (`activeRepo`) follows Claude only when it moves to another repo,
 * so looking at a different one by hand lasts until then (`follow` false: it doesn't move). Returns true when there is something new to show.
 */
export function noteRepo(chat, home, hit, follow = true) {
  let news = false;
  if (hit.name !== home) {
    const work = (chat.repoWork ||= {});
    const w = Object.hasOwn(work, hit.name) ? work[hit.name] : (news = true, work[hit.name] = { dir: hit.dir, touched: [] });
    // Another copy of it: what was changed in the one before is not there. A commit or push alone doesn't move it.
    if (w.dir !== hit.dir && (hit.file || !w.touched.length)) { w.dir = hit.dir; w.touched = []; news = true; }
    if (hit.file && !w.touched.includes(hit.rel)) { w.touched.push(hit.rel); if (w.touched.length > MAX_TOUCHED) w.touched.shift(); }
  }
  if (follow && chat.workRepo !== hit.name) { chat.workRepo = chat.activeRepo = hit.name; news = true; }
  return news;
}

/** `git status --porcelain=v2 --branch` → { branch, upstream, ahead, behind, changes }. */
export function parseStatus(out) {
  const s = { branch: "", upstream: "", ahead: 0, behind: 0, changes: 0 };
  for (const l of String(out || "").split("\n")) {
    let m;
    if ((m = /^# branch\.head (.+)$/.exec(l))) s.branch = m[1] === "(detached)" ? "" : m[1];
    else if ((m = /^# branch\.upstream (.+)$/.exec(l))) s.upstream = m[1];
    else if ((m = /^# branch\.ab \+(\d+) -(\d+)$/.exec(l))) { s.ahead = +m[1]; s.behind = +m[2]; }
    else if (l && !l.startsWith("#")) s.changes++;
  }
  return s;
}

/** A branch's PR among several: the open one, else the latest. */
export const branchPr = (list) => [...(list || [])].sort((a, b) => (b.state === "OPEN") - (a.state === "OPEN") || b.number - a.number)[0] || null;
