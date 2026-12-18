// QA: ready to test, the dev's checks and Playwright (see ../qa.mjs and ../readiness.mjs).
import { parseQaPlan } from "../flow.mjs";
import { adfToMarkdown } from "../context.mjs";
import { createQa } from "../qa.mjs";
import { changeRecord, dodCheck } from "../dod.mjs";
import { createReadiness, findPlaywright, testingTools } from "../readiness.mjs";
import { catalogCache } from "./caches.mjs";
import { QA_DIR } from "./config.mjs";
import { gh, ghCached } from "./gh.mjs";
import { prExtras, projectRepo } from "./github.mjs";
import { L } from "./i18n.mjs";
import { jira, jiraApi, jiraCached, jiraConfig } from "./jira-core.mjs";
import { projectTarget, projects } from "./projects.mjs";
import { publishLang, teamFor, teamQaPhrases, teamRules } from "./teams.mjs";
import { toolCatalog } from "./tools.mjs";
import { short } from "./util.mjs";

// "Probar (QA)": reads (never writes) the issue, its comments and its PRs and writes them as Markdown for a QA task.
export function qaTools(cfg = jiraConfig()) {
  return createQa({ dir: QA_DIR, site: cfg?.site || "", L, jira: (apiPath) => jira(cfg, "GET", apiPath), gh: (args) => gh(args) });
}
// GitHub repos (owner/name) to search: the task's repo, or every repo of a workspace.
export async function qaRepos(projectName, repo) {
  const { proj, target } = projectTarget(projectName, repo);
  const names = target ? [target === proj ? "" : target.name] : (proj.repos || []).map((r) => r.name);
  return (await Promise.all(names.map((n) => projectRepo(projectName, n).catch(() => null)))).map((r) => r?.repo).filter(Boolean);
}
export async function jiraQa(projectName, repo, key, mode = "qa") {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("common.jira_not_set_up"));
  // GitHub repos to search when Jira's development panel has no PRs: the task's repo, or every repo of a workspace.
  const repos = await qaRepos(projectName, repo);
  // Playwright configs and the person's testing skills, mentioned to Claude (paths inside each repo, never from the page).
  // "Probar (QA)" doesn't wait for a catalog nobody asked for yet: it uses it only when it's already there.
  const setup = await qaSetup(projectName, mode === "qa" ? { cachedOnly: true } : { wait: 8000 }).catch(() => ({ playwright: [], skills: [] }));
  if (mode !== "qa" && !setup.playwright.length) throw new Error(L("qa.project_no_playwright_config"));
  return qaTools(cfg).gather(key, { repos, mode, playwright: setup.playwright, skills: setup.skills.filter((x) => x.enabled).map((x) => x.name), team: parseQaPlan(teamFor(projectName)?.skills || []) });
}

// Read only: Jira's search (cached 60 s, like the rest of the tab), its development panel and `gh`.
const readiness = createReadiness({
  search: (body) => { const cfg = jiraConfig(); if (!cfg) throw new Error(L("common.jira_not_set_up")); return jiraCached(cfg, "/rest/api/3/search/jql", 60_000, body); },
  devPrs: (id) => qaTools().linkedPrs(id),
  flowFor: async (key) => { const cfg = jiraConfig(); return cfg ? jiraApi.flowFor(cfg, key) : null; },
  gh: (args) => gh(args),
});
export async function jiraReady(projectName, keys, fresh) {
  if (!jiraConfig()) throw new Error(L("common.jira_not_set_up"));
  const repos = await qaRepos(projectName, "");
  return readiness.forIssues(keys, { repos, fresh, phrases: teamQaPhrases(projectName) });
}
// One ticket in full: for each PR of a repo of the project, what the panel can do with it there: the folder /api/gh/* takes, the
// repo's merge methods and whether you may merge past its protection. Other repos: only the link. Its description comes apart
// (ticketDescription): it needs only Jira, so it shows without waiting for GitHub.
export async function jiraTicket(projectName, key, fresh) {
  const r = (await jiraReady(projectName, [key], fresh))[key];
  if (!r?.prs?.length) return r;
  return { ...r, prs: await withGh(projectName, r.prs) };
}
// A task's own PRs (by URL), read the same way as a ticket's, with what the panel can do with each one. Needs only GitHub.
export async function prCards(projectName, urls, fresh) {
  if (!projects().some((p) => p.name === projectName)) throw new Error(L("common.unknown_project"));
  return withGh(projectName, await readiness.forPrs(urls, { fresh }));
}
// For each PR of a repo of the project: the folder /api/gh/* takes, the repo's merge methods and whether you may merge past its
// protection, whether GitHub would offer "Update branch" and its open review threads. Other repos: only the link.
async function withGh(projectName, prs) {
  const { proj } = projectTarget(projectName, "");
  const names = proj?.workspace ? proj.repos.filter((x) => !x.worktreeOf).map((x) => x.name) : [""];
  const mine = new Map((await Promise.all(names.map(async (n) => [n, await projectRepo(projectName, n).catch(() => null)]))).filter(([, g]) => g).map(([n, g]) => [g.repo, { folder: n, methods: g.methods, canBypass: g.canBypass, autoMerge: g.autoMerge }]));
  // Behind its base even when the repo does not require it, and its threads: the same cached query as the PR list.
  const extras = new Map(await Promise.all([...mine.keys()].filter((repo) => prs.some((p) => p.repo === repo && p.state === "OPEN"))
    .map(async (repo) => [repo, await ghCached("prx:" + repo, 20_000, () => prExtras(repo))])));
  return prs.map((p) => {
    const x = extras.get(p.repo)?.[p.number];
    return { ...p, ...(mine.get(p.repo) && { gh: mine.get(p.repo), canUpdate: p.behind || !!x?.canUpdate, unresolved: x?.unresolved || 0 }) };
  });
}
// What the ticket says it is about: its description as Markdown, cached like the rest of the ticket (60 s), "" when it has none.
export async function ticketDescription(key, fresh) {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("common.jira_not_set_up"));
  const path = `/rest/api/3/issue/${encodeURIComponent(key)}?fields=description`;
  return adfToMarkdown((await jiraCached(cfg, path, fresh ? 0 : 60_000))?.fields?.description).slice(0, 20_000);
}
// Where the project's Playwright configs are (its repo, or each repo of a workspace) and its testing skills and plugins.
// The tool catalog needs an idle Claude Code (no model call), cached 10 min; `wait` caps how long to wait for it.
export async function qaSetup(projectName, { wait = 0, cachedOnly = false } = {}) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) throw new Error(L("common.unknown_project"));
  const dirs = proj.workspace ? proj.repos.filter((r) => !r.worktreeOf).map((r) => ({ name: r.name, path: r.path })) : [{ name: "", path: proj.path }];
  const playwright = dirs.flatMap((d) => findPlaywright([d.path]).map((x) => ({ repo: d.name, config: x.config })));
  let cat = null, catError = "";
  if (cachedOnly && !catalogCache.has(proj.path)) return { playwright, ...testingTools(null) };
  const p = toolCatalog(proj.name).catch((e) => { catError = short(e.message, 200); return null; });
  cat = wait ? await Promise.race([p, new Promise((r) => setTimeout(() => r(null), wait))]) : await p;
  return { playwright, ...testingTools(cat), ...(catError && { toolsError: catError }) };
}
// For QA, as the team defines it: its status (jira.mjs) and its PRs (readiness.mjs readyForQa, through `gh`).
// The rest wait on their PRs. A copy: the overview is cached in jira.mjs. Both the Proyecto tab of QA and the status use it.
export async function qaByPrs(qa, repos) {
  if (!qa || qa.error || !qa.issues.length) return qa;
  try { const { ready, waiting } = await readiness.splitForQa(qa.issues, { repos }); return { ...qa, issues: ready, waiting }; }
  catch (e) { return { ...qa, prsError: short(e.message, 300) }; }
}
// Definition of Done of one ticket (../dod.mjs): its PRs as the readiness check reads them, the issue's comments and links, and
// each live PR's body and changed files. Read only.
export async function jiraDod(projectName, key, fresh) {
  const cfg = jiraConfig();
  if (!cfg) throw new Error(L("common.jira_not_set_up"));
  // Nothing to check without the team's list: don't ask Jira and GitHub for it.
  if (!teamRules(projectName).dod && !teamRules(projectName).record) return { ...dodCheck({ issue: { key }, dod: null }), record: null };
  const [r, issue] = await Promise.all([jiraReady(projectName, [key], fresh).then((x) => x[key]),
    jiraCached(cfg, `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status,description,comment,issuelinks`, fresh ? 0 : 60_000)]);
  if (!r || r.error) throw new Error(r?.error || L("common.jira_not_set_up"));
  const details = {};
  await Promise.all(r.prs.filter((p) => p.state === "OPEN" || p.state === "MERGED").map(async (p) => {
    try { const v = JSON.parse(await gh(["pr", "view", p.url, "--json", "body,files"]) || "{}"); details[p.url] = { body: String(v.body || "").slice(0, 20_000), files: (v.files || []).map((x) => x.path).slice(0, 300) }; }
    catch { details[p.url] = null; }
  }));
  const rules = teamRules(projectName), dod = dodCheck({ issue: { ...issue, key }, prs: r.prs, details, dod: rules.dod });
  // The team's Change Quality Record, if its document has one, in the language of what the project publishes.
  const lang = publishLang(projectName) === "es" ? "es" : "en";
  return { ...dod, record: changeRecord({ dod, record: rules.record, summary: issue?.fields?.summary || "", url: `https://${cfg.site}/browse/${key}`, lang }) };
}
