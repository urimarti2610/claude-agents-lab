// The tasks' own copies of a repo (git worktrees): where they go, and deleting them.
import fs from "node:fs";
import path from "node:path";
import { chats, deleteChat, runtime, save } from "./chats.mjs";
import { git, gitLong } from "./git.mjs";
import { L } from "./i18n.mjs";
import { invalidateGit } from "./projects.mjs";
import { short } from "./util.mjs";

// Archiving a task deletes its copy and the files attached in it; the server also does it once at start for the
// ones archived before. Only copies the panel made (chat.worktree) that still exist and that no open task uses
// (forks share a folder). `closing`: the task being archived now, whose session may still be shutting down.
export function archivedWorktrees(closing) {
  const open = [...chats.values()].filter((c) => !c.archived || (c.id !== closing && runtime.has(c.id))).flatMap((c) => [c.cwd, c.worktree?.path]).filter(Boolean);
  const used = (wt) => open.some((d) => d === wt || d.startsWith(wt + path.sep));
  const out = new Map();
  for (const c of chats.values()) {
    const wt = c.archived && c.worktree?.path;
    if (!wt || used(wt) || !fs.existsSync(wt)) continue;
    if (!out.has(wt)) out.set(wt, { path: wt, branch: c.worktree.branch, project: c.project, chats: [] });
    out.get(wt).chats.push(c);
  }
  return [...out.values()];
}
// git refuses to remove a copy with changes not committed (or untracked files): those stay. Branches stay too,
// so no commit is lost; reopening the task makes its copy again from its branch.
// Runs fn after the previous fn queued for the same repo has finished (git locks don't wait, they fail).
const repoQueues = new Map();
export function inRepoQueue(key, fn) {
  const run = (repoQueues.get(key) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  repoQueues.set(key, tail);
  tail.then(() => { if (repoQueues.get(key) === tail) repoQueues.delete(key); });
  return run;
}
// Removes one copy the panel made (<repo>/.claude/worktrees/<name>) and returns its repo; throws why it stays.
// A copy whose checkout was cut halfway (git already forgot it: its .git points nowhere) can hold no commit,
// so its folder just goes.
export async function removeCopy(dir) {
  const repo = path.dirname(path.dirname(path.dirname(dir)));
  let link = "";
  try { link = fs.readFileSync(path.join(dir, ".git"), "utf8").match(/^gitdir:\s*(.+)$/m)?.[1].trim() || ""; } catch {}
  if (link && !fs.existsSync(path.resolve(dir, link))) {
    fs.rmSync(dir, { recursive: true, force: true });
    await git(repo, "worktree", "prune");
    return repo;
  }
  const common = await git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir");
  // git answers with the real path (macOS: /var is /private/var), so the folder is compared by its real path too.
  if (!common.ok || path.dirname(common.out) === fs.realpathSync(dir)) throw new Error(L("copies.isnt_git_worktree"));
  const dirty = await git(dir, "status", "--porcelain");
  if (!dirty.ok || dirty.out) throw new Error(dirty.ok ? L("copies.unsaved_changes") : short(dirty.out, 160));
  // Detached HEAD: its commits may be in no branch, and removing the copy would lose them.
  // (Not `git branch --contains`: that one also lists the detached HEAD itself.)
  const head = await git(dir, "symbolic-ref", "-q", "HEAD");
  const inBranch = head.ok || await git(dir, "for-each-ref", "--count=1", "--contains", "HEAD", "refs/heads", "refs/remotes").then((r) => r.ok && !!r.out);
  if (!inBranch) throw new Error(L("copies.commits_no_branch"));
  await gitLong(path.dirname(common.out), "worktree", "remove", dir);
  return path.dirname(common.out);
}
export async function purgeWorktrees({ only, closing } = {}) {
  const removed = [], kept = [];
  for (const w of archivedWorktrees(closing)) {
    if (only && w.path !== only) continue;
    const info = { path: w.path, branch: w.branch, project: w.project };
    let repo;
    try { repo = await removeCopy(w.path); }
    catch (e) { kept.push({ ...info, reason: short(e.message, 160) }); continue; }
    for (const c of w.chats) { c.worktree = { ...c.worktree, repo, removed: true }; save(c); }
    removed.push(info);
  }
  if (removed.length) invalidateGit();
  return { removed, kept };
}
// Deletes an archived task for good. Its copy goes first; one with changes stays on disk and is returned (the task is
// no longer there to open it).
export async function deleteArchived(chat) {
  let kept = [];
  if (chat.worktree?.path && !chat.worktree.removed) {
    try { ({ kept } = await purgeWorktrees({ only: chat.worktree.path, closing: chat.id })); } catch {}
  }
  if (!chat.archived) return { deleted: false, kept: [] }; // reactivated meanwhile
  deleteChat(chat.id);
  return { deleted: true, kept };
}
// Where a new task's copy for this branch goes.
export const copyDir = (repoPath, branch) => path.join(repoPath, ".claude", "worktrees", branch.replace(/[^A-Za-z0-9._-]+/g, "-"));
// Open tasks working in (or inside) a folder.
export const openIn = (dir) => [...chats.values()].some((c) => !c.archived && [c.cwd, c.worktree?.path].some((d) => d && (d === dir || d.startsWith(dir + path.sep))));
