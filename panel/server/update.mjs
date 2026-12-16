// Version, self-update, stop and restart.
import { execFile, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { chats, flushSaves, runtime } from "./chats.mjs";
import { DATA, HERE } from "./config.mjs";
import { git, gitLong } from "./git.mjs";
import { L } from "./i18n.mjs";
import { pageHtml } from "./page.mjs";
import { short } from "./util.mjs";

// Restart from the page (kill + start). Under systemd (INVOCATION_ID is set) systemd does it; otherwise
// (start.sh, by hand) a detached copy starts once this one is gone.
export const BOOT = Date.now();
// Stop from the page: close the app window (its own Chrome profile, see app.sh; the native windows close
// themselves when the page tells them) and stop the server.
// Under systemd, a stop (not a crash) so Restart=on-failure doesn't bring it back.
export function stopSelf() {
  flushSaves();
  execFile("pkill", ["-o", "-f", "--", `--user-data-dir=${path.join(DATA, "chrome")}`], () => {});
  setTimeout(() => {
    if (process.env.INVOCATION_ID) {
      spawn("systemctl", ["--user", "--no-block", "stop", process.env.CLAUDE_PANEL_UNIT || "claude-panel.service"], { detached: true, stdio: "ignore" }).unref();
      setTimeout(() => process.exit(0), 5000);
    } else process.exit(0);
  }, 500);
}
const RELAUNCH = `setTimeout(() => require("node:child_process").spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: "inherit" }).unref(), 1000)`;
export function restartSelf() {
  flushSaves();
  if (process.env.INVOCATION_ID) {
    spawn("systemctl", ["--user", "--no-block", "restart", process.env.CLAUDE_PANEL_UNIT || "claude-panel.service"], { detached: true, stdio: "ignore" }).unref();
    setTimeout(() => process.exit(0), 5000); // in case systemd doesn't stop us
    return;
  }
  // Another node waits for this one to free the port, then starts the server with the same arguments. No shell.
  spawn(process.execPath, ["-e", RELAUNCH, "--", ...process.argv.slice(1)], { cwd: process.cwd(), env: process.env, detached: true, stdio: "inherit" }).unref();
  process.exit(0);
}

// When the app opens, the page asks: if this checkout is on main, clean and behind origin/main, it pulls
// (fast-forward only), reinstalls dependencies if the lockfile changed, and restarts the server.
// Anything else (another branch, local edits or commits, offline) is left alone.
const REPO = path.resolve(HERE, "..");
const UPDATE_BRANCH = process.env.CLAUDE_PANEL_UPDATE_BRANCH || "main";
export const update = { busy: false, pending: null };
// The page this server started with: while a downloaded update waits for a restart, the page must match the running code.
export const BOOT_HTML = pageHtml();
export const busyChats = () => [...chats.values()].filter((x) => !x.archived && runtime.has(x.id) && x.status !== "idle");
// Checks, downloads and restarts. With tasks working, it downloads now and restarts by itself once they are all done.
export async function runUpdate() {
  const c = await withVersions(await updateCheck());
  if (c.status !== "available") return c;
  if (update.pending?.to === c.to) return { ...c, status: "pending", busy: busyChats().length };
  await updateApply(c);
  if (busyChats().length) {
    update.pending = c;
    console.log(`Descargado ${c.fromVersion} → ${c.toVersion}: se reinicia cuando terminen las tareas`);
    return { ...c, status: "pending", busy: busyChats().length };
  }
  console.log(`Actualizado ${c.fromVersion} → ${c.toVersion} (${c.commits} commits), reiniciando`);
  setTimeout(restartSelf, 300);
  return { ...c, status: "updated", started: BOOT };
}
// The commit this server started from: if the folder moved since (a pull by hand), a restart alone brings the new code.
let bootHead = null;
// The version shown in Preferences: the release tag (vX.Y.Z) of the commit this server runs. Every push to main
// publishes one (.github/workflows/release.yml). A commit after the last tag (by hand, or its release not fetched
// yet) shows as that tag plus how many commits ahead. Read again after each update check, which brings the tags.
export let version = null;
export async function loadVersion() {
  const r = await git(REPO, "log", "-1", "--format=%H%x00%cI", bootHead || "HEAD");
  if (!r.ok) return;
  const [commit, date] = r.out.split("\0");
  if (!bootHead) bootHead = commit;
  const [d, origin] = await Promise.all([
    git(REPO, "describe", "--tags", "--long", "--match", "v[0-9]*.[0-9]*.[0-9]*", commit),
    git(REPO, "remote", "get-url", "origin"),
  ]);
  const m = d.ok && d.out.match(/^(v\d+\.\d+\.\d+)-(\d+)-g[0-9a-f]+$/);
  const gh = origin.ok && origin.out.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/)?.[1];
  version = { tag: m ? m[1] : null, ahead: m ? Number(m[2]) : 0, commit, date, url: gh ? `https://github.com/${gh}` : null };
}
// A commit's version name: its tag, or the last tag + commits after it ("v0.3.0+2") when its release isn't out yet.
async function versionOf(commit) {
  const d = await git(REPO, "describe", "--tags", "--long", "--match", "v[0-9]*.[0-9]*.[0-9]*", commit);
  const m = d.ok && d.out.match(/^(v\d+\.\d+\.\d+)-(\d+)-g[0-9a-f]+$/);
  return m ? (m[2] === "0" ? m[1] : `${m[1]}+${m[2]}`) : commit.slice(0, 7);
}
// The jump an update makes, for the page and the log: from the running version to the new one.
export async function withVersions(c) {
  if (c.status === "available") [c.fromVersion, c.toVersion] = await Promise.all([versionOf(bootHead || c.from), versionOf(c.to)]);
  return c;
}
// A task working right now inside the panel's own folder (not in a copy of it): switching its branch under it would break its work.
const busyInRepo = () => [...chats.values()].some((x) => !x.archived && runtime.has(x.id) && x.status !== "idle" && !x.worktree && x.cwd && (path.resolve(x.cwd) === REPO || path.resolve(x.cwd).startsWith(REPO + path.sep)));
export async function updateCheck() {
  if (process.env.CLAUDE_PANEL_NO_UPDATE) return { status: "off" };
  const br = await git(REPO, "rev-parse", "--abbrev-ref", "HEAD");
  if (!br.ok) return { status: "skipped", reason: "no git" };
  // Another branch or changes not committed: it goes back to main first (the changes kept with git stash),
  // unless a task is working in this folder right now.
  const dirty = await git(REPO, "status", "--porcelain", "--untracked-files=no");
  if (!dirty.ok) return { status: "skipped", reason: short(dirty.out, 200) };
  const prep = { from: br.out !== UPDATE_BRANCH ? br.out : null, stash: !!dirty.out };
  const needsPrep = !!(prep.from || prep.stash);
  if (needsPrep && busyInRepo()) return { status: "skipped", reason: prep.from ? L("update.panel_folder_branch_b_task", { b: prep.from }) : L("update.panel_folder_unsaved_changes_task") };
  try { await gitLong(REPO, "fetch", "--quiet", "origin", UPDATE_BRANCH); }
  catch (e) { return { status: "offline", reason: short(e.message, 200) }; }
  // Read now: fetching the tags below points FETCH_HEAD at the current branch's own remote.
  const remote = await git(REPO, "rev-parse", "FETCH_HEAD");
  // The release tags, for the version in Preferences; best effort (a local tag clashing with origin's must not block updates).
  await git(REPO, "fetch", "--quiet", "--tags", "origin");
  await loadVersion();
  // Where main is locally (it may not exist yet: then it starts at origin's).
  const local = await git(REPO, "rev-parse", "--verify", "--quiet", `refs/heads/${UPDATE_BRANCH}`);
  const head = local.ok ? local : remote;
  if (!head.ok || !remote.ok) return { status: "current" };
  if (head.out !== remote.out && !(await git(REPO, "merge-base", "--is-ancestor", head.out, remote.out)).ok) return { status: "skipped", reason: L("update.there_local_commits_m_arent", { m: UPDATE_BRANCH }) };
  if (needsPrep) return { status: "available", from: head.out, to: remote.out, commits: Number((await git(REPO, "rev-list", "--count", `${head.out}..${remote.out}`)).out) || 0, prep };
  if (head.out === remote.out) return bootHead && bootHead !== head.out ? { status: "available", from: bootHead, to: head.out, commits: 0, restartOnly: true } : { status: "current" };
  const n = await git(REPO, "rev-list", "--count", `HEAD..${remote.out}`);
  return { status: "available", from: head.out, to: remote.out, commits: Number(n.out) || 0 };
}
// Back to main: changes not committed go to git stash (git stash list / git stash pop to get them back).
async function updatePrep(prep) {
  let stashed = false;
  if (prep.stash) {
    const msg = `claude-panel: antes de actualizar (${prep.from || UPDATE_BRANCH}, ${new Date().toISOString().slice(0, 16)})`;
    await gitLong(REPO, "stash", "push", "--quiet", "-m", msg);
    stashed = true;
    console.log(`Cambios sin guardar de la carpeta del panel guardados con git stash: «${msg}»`);
  }
  if (prep.from) {
    try { await gitLong(REPO, "switch", "--quiet", UPDATE_BRANCH); }
    catch (e) {
      if (stashed) await git(REPO, "stash", "pop", "--quiet");
      throw new Error(L("update.could_not_switch_m", { m: UPDATE_BRANCH }) + short(e.message, 300));
    }
    console.log(`Carpeta del panel: ${prep.from} → ${UPDATE_BRANCH}`);
  }
}
const pnpmRun = (args) => new Promise((resolve, reject) => {
  const PATH = [process.env.PATH, path.join(os.homedir(), ".local/bin"), path.join(os.homedir(), ".local/share/pnpm"), "/usr/local/bin", "/opt/homebrew/bin"].filter(Boolean).join(path.delimiter);
  execFile("pnpm", args, { cwd: HERE, timeout: 180_000, maxBuffer: 8 << 20, env: { ...process.env, PATH, CI: "1" } }, (err, _o, stderr) => {
    if (err) { err.message = String(stderr || err.message).trim(); reject(err); } else resolve();
  });
});
async function updateApply(c) {
  if (c.prep) await updatePrep(c.prep);
  const now = await git(REPO, "rev-parse", "HEAD");
  if (!c.restartOnly && now.out !== c.to) await gitLong(REPO, "merge", "--ff-only", "--quiet", c.to);
  const changed = (await git(REPO, "diff", "--name-only", bootHead || c.from, c.to)).out.split("\n");
  if (changed.some((f) => f === "panel/package.json" || f === "panel/pnpm-lock.yaml")) {
    try { await pnpmRun(["install", "--frozen-lockfile", "--silent"]); }
    catch (e) {
      // New code with the old dependencies could fail to start: go back to where we were.
      if (!c.restartOnly) await git(REPO, "reset", "--keep", c.from);
      throw new Error(L("update.could_not_install_dependencies") + short(e.message, 300));
    }
  }
}
