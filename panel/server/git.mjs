// Running git, and the names of branches it may be given.
import { execFile } from "node:child_process";

export const BRANCH_RE = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,60}$/;

// Async on purpose: a synchronous git call stops the whole server (every page, every stream) until it returns.
export function git(cwd, ...args) {
  return new Promise((resolve) => {
    execFile("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 4000 }, (err, stdout, stderr) => {
      resolve(err ? { ok: false, out: String(stderr || err.message || "").trim() } : { ok: true, out: String(stdout).trim() });
    });
  });
}

// Branch, or why there is none: a folder outside git gets "", not git's error text.
// Cached per folder for 15 s and refreshed in the background, so the task list does not run
// two git commands per task on every load. `fresh` waits for a new read.
export const gitStateCache = new Map(); // cwd -> { t, data, inflight }
export const REMOTE_BRANCH_RE = /^(?!-)(?!\/)(?!.*\.\.)(?!.*\/$)[A-Za-z0-9._\/-]{1,200}$/; // longer than BRANCH_RE: Dependabot names
// fetch and push can take a while: async, so the rest of the panel keeps answering meanwhile.
export const gitLong = (cwd, ...args) => gitRun(cwd, args);
// gitLong, with git's stderr as it comes when asked (its progress: "Updating files:  12% (5616/46434)").
export const gitRun = (cwd, args, onStderr) => new Promise((resolve, reject) => {
  // No prompts: a push that needs a password fails with git's message instead of hanging.
  const child = execFile("git", ["-C", cwd, ...args], { encoding: "utf8", timeout: 120_000, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (err, stdout, stderr) => {
    if (err) { err.message = String(stderr || err.message).split(/[\r\n]+/).filter((l) => !/^(Updating files:|Preparing worktree)/.test(l.trim())).join("\n").trim() || err.message; reject(err); }
    else resolve(String(stdout).trim());
  });
  if (onStderr) child.stderr.on("data", onStderr);
});
