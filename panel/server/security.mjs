// The open security alerts of every project (Dependabot, code scanning, exposed secrets), for the start page to fix them all.
import { ghCache, ghCached } from "./gh.mjs";
import { codeScanning, dependabotAlerts, projectRepo, secretScanning } from "./github.mjs";
import { projectsNow } from "./projects.mjs";
import { securityGroups } from "./sec-groups.mjs";
import { myRole } from "./teams.mjs";

const AT_ONCE = 3; // repos read at the same time: never a burst of `gh`

// What is off and the repo's admin can turn on, and whether some answer is missing (no network, no permission).
// Secret scanning is only free, and so only offered, in public repos.
export function watchState(r, sec, code, secrets) {
  const off = [sec.disabled && "alerts", code.notSetUp && "codeql", secrets.disabled && r.visibility === "PUBLIC" && "secret-scanning"].filter(Boolean);
  const unread = (!sec.enabled && !sec.disabled) || (!code.enabled && !code.notSetUp && !code.needsGhas) || (!secrets.enabled && !secrets.disabled);
  return { off: r.canBypass ? off : [], unread };
}

async function readRepo(project, repo, r) {
  // The same answers the project's GitHub tab uses.
  const sec = await ghCached("sec:" + r.repo, 300_000, () => dependabotAlerts(r.repo));
  const code = await ghCached("cs:" + r.repo, 300_000, () => codeScanning(r.repo));
  const secrets = await ghCached("ss:" + r.repo, 300_000, () => secretScanning(r.repo));
  const state = watchState(r, sec, code, secrets);
  if (state.unread) for (const k of ["sec:", "cs:", "ss:"]) ghCache.delete(k + r.repo); // a failure is not kept: "Try again" asks GitHub
  return { project, repoName: repo, repo: r.repo, url: r.url, defaultBranch: r.defaultBranch, groups: securityGroups(r.repo, { ...sec, code, secrets }), ...state };
}

async function readAll() {
  const repos = [], failed = [], done = new Set();
  const todo = (await projectsNow()).flatMap((p) => (p.workspace ? p.repos.filter((x) => !x.worktreeOf).map((x) => [p.name, x.name]) : [[p.name, ""]]));
  const worker = async () => {
    for (let next; (next = todo.shift());) {
      const [project, name] = next;
      try {
        const r = await projectRepo(project, name);
        if (!r || done.has(r.repo)) continue;
        done.add(r.repo);
        repos.push(await readRepo(project, name, r));
      } catch { failed.push(name ? `${project}/${name}` : project); }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  const byName = (a, b) => a.repo.localeCompare(b.repo);
  return { repos: repos.sort(byName), failed: failed.sort() };
}

// Product has no GitHub. Two pages asking at once share one read.
let reading = null;
export function securityOverview() {
  if (myRole() === "pm") return Promise.resolve({ repos: [], failed: [] });
  return (reading ||= readAll().finally(() => { reading = null; }));
}
