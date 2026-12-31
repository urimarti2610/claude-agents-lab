// The whole test suite of a project whose team goes fast: the panel runs it on what is already in the main branch, while the
// team goes on working. One at a time in the whole computer, and all that came in meanwhile goes together in the next one.
// If it fails twice on the same code it is a bug, one more story; if the second time it passes, some test of it is unstable.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addBugs, suiteOf } from "../crew.mjs";
import { runCommand } from "../quality.mjs";
import { gitRun } from "./git.mjs";
import { projectRepo } from "./github.mjs";
import { L } from "./i18n.mjs";
import { projectTarget } from "./projects.mjs";
import { teamWrap } from "./team-pc.mjs";
import { short } from "./util.mjs";

const COPIES = path.join(os.homedir(), ".cache/claude-panel/suite"), HOUR = 3600;
const TRIES = 3, RETRY = 5 * 60_000; // without a copy of the code (no network…), not at once again
let now = null; // { project, repo, stop }
const later = new Map(); // project/repo -> { n: times it could not start, t: not before }

/** A story is in: what is in the main branch has to be tested again. */
export function suiteDue(c, s) {
  if (!c.fast || !suiteOf(c, s.repo)) return;
  const due = (c.due ||= {});
  due[s.repo] = [...new Set([...(due[s.repo] || []), s.id])];
}
export const suiteRuns = () => !!now;
export function stopSuite(project) { if (now?.project === project) now.stop.abort(); }

// A copy of its own, kept from one time to the next: what git ignores (dependencies, caches) is already there.
async function copyOf(c, repo) {
  const { target } = projectTarget(c.project, repo), r = await projectRepo(c.project, repo), base = r?.defaultBranch || "main";
  const dir = path.join(COPIES, `${c.project}${repo ? "--" + repo : ""}`.replace(/[^\w.-]+/g, "-")), tmp = dir + ".tmp";
  await gitRun(target.path, ["fetch", "--quiet", "origin", base]);
  const sha = await gitRun(target.path, ["rev-parse", `origin/${base}`]);
  if (!fs.existsSync(path.join(dir, ".git"))) {
    fs.mkdirSync(COPIES, { recursive: true, mode: 0o700 });
    fs.rmSync(dir, { recursive: true, force: true });
    await gitRun(target.path, ["worktree", "prune"]);
    await gitRun(target.path, ["worktree", "add", "--quiet", "--detach", dir, sha]);
  } else {
    await gitRun(dir, ["checkout", "--quiet", "--force", "--detach", sha]);
    await gitRun(dir, ["clean", "-fdq"]);
  }
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  return { dir, sha, tmp };
}

/** Starts it if something is waiting for it and nobody else's is running. `changed(made)`: something to keep and show, with
 * the bugs it has made, or null when it gives up. */
export function suiteLook(c, changed) {
  if (now || !c.on || !c.fast) return null;
  const repo = Object.keys(c.due || {}).find((r) => c.due[r].length && suiteOf(c, r) && Date.now() >= (later.get(c.project + "/" + r)?.t || 0));
  if (repo === undefined) return null;
  now = { project: c.project, repo, stop: new AbortController() };
  return test(c, repo, now.stop.signal, changed).catch((e) => {
    const key = c.project + "/" + repo, n = (later.get(key)?.n || 0) + 1;
    console.error("Batería:", c.project, short(e.message, 300));
    if (n < TRIES) return void later.set(key, { n, t: Date.now() + RETRY });
    // The team can't wait forever for something that doesn't start: it says so, and the next story that comes in tries again.
    later.delete(key); c.due[repo] = []; changed(null);
  }).finally(() => { now = null; if (c.testing) { c.testing = null; changed([]); } });
}
async function test(c, repo, signal, changed) {
  const ids = [...c.due[repo]], run = suiteOf(c, repo), { dir, sha, tmp } = await copyOf(c, repo);
  if (signal.aborted) return;
  c.testing = { repo, sha, at: Date.now() }; changed([]);
  const once = () => runCommand({ run, timeout: HOUR }, dir, signal, L, { wrap: (cmd, args) => teamWrap(cmd, args, "suite"), env: { TMPDIR: tmp } });
  let r = await once(), flaky = false;
  // Paused, or the panel is closing: it is still to be done.
  if (!signal.aborted && !r.ok) { const first = r; r = await once(); flaky = r.ok; if (!r.ok && !r.out) r = first; }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (signal.aborted) return;
  c.testing = null;
  c.due[repo] = c.due[repo].filter((id) => !ids.includes(id));
  (c.suite ||= {})[repo] = { ok: r.ok, sha, at: Date.now(), ms: r.ms, ...(flaky && { flaky }) };
  const open = c.stories.some((s) => s.suite && s.repo === repo && !["done", "dropped"].includes(s.state));
  changed(r.ok || open ? [] : bug(c, repo, { ids, run, sha, out: r.out }));
}
function bug(c, repo, { ids, run, sha, out }) {
  const came = ids.map((id) => c.stories.find((s) => s.id === id)).filter(Boolean).map((s) => `- ${s.title}${s.pr ? ` (${s.pr.url})` : ""}`).join("\n");
  const detail = `${L("crew.suite_bug_detail", { c: run, s: sha.slice(0, 8) })}\n${came}\n\n${L("crew.suite_bug_end")}\n`;
  const made = addBugs(c, [{ title: L("crew.suite_bug"), detail: detail + out.slice(-(3900 - detail.length)), criteria: [L("crew.suite_bug_done")], repo }], { repos: repo ? [repo] : [] });
  for (const s of made) s.suite = true;
  return made;
}
