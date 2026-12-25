// GitHub of a project: PRs, Actions, alerts, branches, releases.
import { dependabotSetup } from "./dependabot.mjs";
import { EVIDENCE_BRANCH, REPO_RE, checkSummary, ghCache, ghCached, ghGraphQL, ghJSON, openPrs, ownerName } from "./gh.mjs";
import { git } from "./git.mjs";
import { L } from "./i18n.mjs";
import { jiraConfig } from "./jira-core.mjs";
import { projectTarget, projects } from "./projects.mjs";
import { securityGroups } from "./sec-groups.mjs";
import { short } from "./util.mjs";

// GitHub repos of a project: its own, or every repo of a workspace (a worktree of a sibling shares its repo).
export async function projectRepos(projectName) {
  const proj = projects().find((p) => p.name === projectName);
  if (!proj) return [];
  const names = proj.workspace ? proj.repos.map((r) => r.name) : [""];
  return [...new Set((await Promise.all(names.map((n) => projectRepo(projectName, n).catch(() => null)))).map((r) => r?.repo).filter(Boolean))];
}
const ISSUE_IN_TEXT_RE = /\b([A-Z][A-Z0-9]{0,9}-\d{1,7})\b/;

// owner/name of the project's GitHub remote, or null when it has none.
// In a workspace, `repo` names the sub-folder; without it there is no single GitHub repo.
export async function projectRepo(projectName, repo) {
  const { target: proj } = projectTarget(projectName, repo);
  if (!proj) return null;
  return ghCached("repo:" + proj.path, 600_000, async () => {
    const remote = await git(proj.path, "remote", "get-url", "origin");
    if (!remote.ok) return null;
    const m = remote.out.match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/);
    if (!m || !REPO_RE.test(m[1])) return null;
    // GraphQL rather than `gh repo view --json`: older gh CLIs don't know every field (autoMergeAllowed).
    const { repository: info } = await ghGraphQL("query($owner:String!,$name:String!){repository(owner:$owner,name:$name){nameWithOwner url visibility defaultBranchRef{name} squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed deleteBranchOnMerge autoMergeAllowed viewerPermission}}", ownerName(m[1]));
    return {
      repo: info.nameWithOwner, url: info.url, defaultBranch: info.defaultBranchRef?.name || "main", visibility: info.visibility,
      methods: [info.squashMergeAllowed && "squash", info.mergeCommitAllowed && "merge", info.rebaseMergeAllowed && "rebase"].filter(Boolean),
      deleteBranchOnMerge: !!info.deleteBranchOnMerge,
      autoMerge: !!info.autoMergeAllowed, // GitHub's "Allow auto-merge" (Settings → General)
      // Admins may merge past branch protection (unless it also applies to admins: GitHub then refuses and says so).
      canBypass: info.viewerPermission === "ADMIN",
    };
  });
}

const SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
export async function dependabotAlerts(repo) {
  try {
    const list = await ghJSON(["api", `repos/${repo}/dependabot/alerts?state=open&per_page=100`]);
    return {
      enabled: true,
      alerts: (list || []).map((a) => ({
        number: a.number, url: a.html_url, severity: a.security_advisory?.severity || a.security_vulnerability?.severity || "low",
        package: a.dependency?.package?.name, ecosystem: a.dependency?.package?.ecosystem, manifest: a.dependency?.manifest_path,
        summary: a.security_advisory?.summary, ghsa: a.security_advisory?.ghsa_id, cve: a.security_advisory?.cve_id,
        fixedIn: a.security_vulnerability?.first_patched_version?.identifier || null, created: a.created_at,
      })).sort((x, y) => (SEVERITY_RANK[y.severity] || 0) - (SEVERITY_RANK[x.severity] || 0)),
    };
  } catch (e) {
    const off = /disabled|not enabled/i.test(e.message);
    return { enabled: false, disabled: off, alerts: [], error: off ? L("github.dependabot_alerts_turned_off_repo") : e.message };
  }
}
// Open issues; null when the repo has issues turned off.
async function openIssues(repo) {
  try {
    const list = await ghJSON(["issue", "list", "-R", repo, "--state", "open", "--limit", "50", "--json",
      "number,title,author,assignees,labels,updatedAt,url"]);
    return (list || []).map((i) => ({
      number: i.number, title: i.title, url: i.url, author: i.author?.login, updated: i.updatedAt,
      assignees: (i.assignees || []).map((a) => a.login),
      labels: (i.labels || []).map((l) => ({ name: l.name, color: /^[0-9a-f]{6}$/i.test(l.color || "") ? l.color : "" })),
    }));
  } catch (e) {
    if (/disabled issues/i.test(e.message)) return null;
    throw e;
  }
}
// Every GitHub repo with a folder here: [project, workspace sub-repo or "", repo info]. Worktrees share their repo's.
export async function localRepos() {
  const out = [], done = new Set();
  const targets = projects().flatMap((p) => p.workspace ? p.repos.filter((x) => !x.worktreeOf).map((x) => [p.name, x.name]) : [[p.name, ""]]);
  for (const [name, repo] of targets) {
    let r;
    try { r = await projectRepo(name, repo); } catch { continue; }
    if (!r || done.has(r.repo)) continue;
    done.add(r.repo);
    out.push([name, repo, r]);
  }
  return out;
}

// Per open PR, from one GraphQL call: unresolved review threads, whether GitHub would show its "Update branch"
// button (the head is behind the base and you can push to it, which mergeStateStatus only says when the repo
// requires branches to be up to date: BEHIND), how many comments it has and who approves it or asks for changes now.
export async function prExtras(repo) {
  try {
    const d = await ghGraphQL(`query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:30,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number viewerCanUpdateBranch comments{totalCount} latestOpinionatedReviews(first:20){nodes{state author{login}}} reviewThreads(first:100){nodes{isResolved comments{totalCount}}}}}}}`, ownerName(repo));
    return Object.fromEntries((d?.repository?.pullRequests?.nodes || []).map((p) => [p.number, prExtra(p)]));
  } catch { return {}; }
}
export function prExtra(p) {
  const threads = p.reviewThreads?.nodes || [], said = (st) => (p.latestOpinionatedReviews?.nodes || []).filter((r) => r.state === st && r.author?.login).map((r) => r.author.login);
  return {
    unresolved: threads.filter((t) => !t.isResolved).length, canUpdate: !!p.viewerCanUpdateBranch,
    comments: (p.comments?.totalCount || 0) + threads.reduce((n, t) => n + (t.comments?.totalCount || 0), 0),
    approvals: said("APPROVED"), changesBy: said("CHANGES_REQUESTED"),
  };
}
async function prThreads(repo, number) {
  const d = await ghGraphQL(`query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){reviewThreads(first:100){nodes{isResolved isOutdated path line comments(first:20){nodes{author{login} body url}}}}}}}`, { ...ownerName(repo), n: number });
  return (d?.repository?.pullRequest?.reviewThreads?.nodes || []).filter((t) => !t.isResolved).slice(0, 40).map((t) => ({
    path: t.path, line: t.line, outdated: t.isOutdated, url: t.comments.nodes[0]?.url || null,
    comments: t.comments.nodes.map((c) => ({ author: c.author?.login || "", body: String(c.body || "").slice(0, 1500) })),
  }));
}

// Code scanning (CodeQL and other tools).
const CS_SEVERITY = { error: "high", warning: "medium", note: "low" };
export async function codeScanning(repo) {
  try {
    const list = await ghJSON(["api", `repos/${repo}/code-scanning/alerts?state=open&per_page=100`]);
    return {
      enabled: true,
      alerts: (list || []).map((a) => {
        const i = a.most_recent_instance || {};
        return {
          number: a.number, url: a.html_url, severity: a.rule?.security_severity_level || CS_SEVERITY[a.rule?.severity] || "low",
          rule: a.rule?.id, description: a.rule?.description, tool: a.tool?.name, path: i.location?.path, line: i.location?.start_line, message: i.message?.text,
        };
      }).sort((x, y) => (SEVERITY_RANK[y.severity] || 0) - (SEVERITY_RANK[x.severity] || 0)),
    };
  } catch (e) {
    const notSetUp = /no analysis found|not enabled/i.test(e.message);
    const needsGhas = /advanced security/i.test(e.message);
    return { enabled: false, notSetUp, needsGhas, alerts: [], error: notSetUp ? L("github.code_scanning_not_set_up") : needsGhas ? L("github.code_scanning_needs_github_advanced") : e.message };
  }
}
// Secret scanning. The secret itself never leaves the server: only its type and where to see it on GitHub.
export async function secretScanning(repo) {
  try {
    const list = await ghJSON(["api", `repos/${repo}/secret-scanning/alerts?state=open&per_page=100`]);
    return {
      enabled: true,
      alerts: (list || []).map((a) => ({ number: a.number, url: a.html_url, type: a.secret_type_display_name || a.secret_type, created: a.created_at, validity: a.validity || "unknown", bypassed: !!a.push_protection_bypassed })),
    };
  } catch (e) {
    const off = /disabled|not enabled|not found/i.test(e.message);
    return { enabled: false, disabled: off, alerts: [], error: off ? L("github.secret_scanning_turned_off_repo") : e.message };
  }
}

// Latest release and what the default branch has gained since.
async function releaseInfo(r) {
  const [latest] = (await ghJSON(["release", "list", "-R", r.repo, "--limit", "1", "--exclude-drafts", "--exclude-pre-releases", "--json", "tagName,name,publishedAt"])) || [];
  if (!latest) return { latest: null };
  let ahead = null, commits = [];
  try {
    const cmp = await ghJSON(["api", `repos/${r.repo}/compare/${encodeURIComponent(latest.tagName)}...${encodeURIComponent(r.defaultBranch)}`]);
    ahead = cmp.ahead_by;
    commits = (cmp.commits || []).slice(-40).reverse().map((c) => ({ sha: c.sha.slice(0, 7), title: String(c.commit?.message || "").split("\n")[0], url: c.html_url }));
  } catch {}
  return { latest: { tag: latest.tagName, name: latest.name, published: latest.publishedAt, url: `${r.url}/releases/tag/${encodeURIComponent(latest.tagName)}` }, ahead, commits };
}

// Remote branches worth deleting: their PR is merged or closed, or they have no PR and no commits for 30 days.
const STALE_DAYS = 30;
async function staleBranches(r) {
  const d = await ghGraphQL(`query($owner:String!,$name:String!){repository(owner:$owner,name:$name){refs(refPrefix:"refs/heads/",first:100){nodes{name branchProtectionRule{id} target{... on Commit{committedDate}} associatedPullRequests(first:1,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number state url}}}}}}`, ownerName(r.repo));
  const out = [];
  for (const b of d?.repository?.refs?.nodes || []) {
    if (b.name === r.defaultBranch || b.branchProtectionRule || b.name === EVIDENCE_BRANCH) continue; // the quality images the PR comments show
    const pr = b.associatedPullRequests.nodes[0];
    const date = b.target?.committedDate || null;
    const days = date ? (Date.now() - new Date(date)) / 86_400_000 : 0;
    const why = pr?.state === "MERGED" ? "merged" : pr?.state === "CLOSED" ? "closed" : !pr && days > STALE_DAYS ? "old" : null;
    if (why) out.push({ name: b.name, why, date, pr: pr ? { number: pr.number, url: pr.url } : null });
  }
  return out.sort((x, y) => String(x.date).localeCompare(String(y.date)));
}

async function securityFixesOn(repo) {
  try { return !!(await ghJSON(["api", `repos/${repo}/automated-security-fixes`])).enabled; } catch { return false; }
}

export async function githubForProject(projectName, repoName, fresh) {
  if (fresh) ghCache.clear();
  const proj = projects().find((p) => p.name === projectName);
  // Workspace: the box picks one repo at a time; worktrees share their repo's GitHub, so they are left out.
  const choices = proj?.workspace ? proj.repos.filter((x) => !x.worktreeOf).map((x) => x.name) : null;
  if (choices) {
    const own = proj.repos.find((x) => x.name === repoName);
    repoName = own?.worktreeOf || own?.name || choices[0];
  }
  const r = await projectRepo(projectName, repoName);
  if (!r) return { repo: null, ...(choices && { repos: choices, repoName }) };
  const [prs, issues, runs, sec, autoFix, dependabot, threads, codeScan, secrets, release, branches] = await Promise.all([
    openPrs(r.repo),
    ghCached("issues:" + r.repo, 20_000, () => openIssues(r.repo)),
    ghCached("runs:" + r.repo, 20_000, () => ghJSON(["run", "list", "-R", r.repo, "--limit", "12", "--json",
      "databaseId,workflowName,displayTitle,status,conclusion,headBranch,event,url,createdAt"])),
    ghCached("sec:" + r.repo, 300_000, () => dependabotAlerts(r.repo)),
    ghCached("fix:" + r.repo, 600_000, () => securityFixesOn(r.repo)),
    dependabotSetup(r).catch(() => ({ mine: false })),
    ghCached("prx:" + r.repo, 20_000, () => prExtras(r.repo)),
    ghCached("cs:" + r.repo, 300_000, () => codeScanning(r.repo)),
    ghCached("ss:" + r.repo, 300_000, () => secretScanning(r.repo)),
    ghCached("rel:" + r.repo, 120_000, () => releaseInfo(r)).catch((e) => ({ error: short(e.message, 200) })),
    ghCached("br:" + r.repo, 120_000, () => staleBranches(r)).catch(() => []),
  ]);
  const site = jiraConfig()?.site;
  return {
    ...r,
    ...(choices && { repos: choices, repoName }),
    prs: prs.map((p) => {
      const key = (p.title.match(ISSUE_IN_TEXT_RE) || p.headRefName.match(ISSUE_IN_TEXT_RE) || [])[1] || null;
      return {
        number: p.number, title: p.title, branch: p.headRefName, base: p.baseRefName, author: p.author?.login, draft: p.isDraft, url: p.url,
        review: p.reviewDecision || "", state: p.mergeStateStatus, checks: checkSummary(p.statusCheckRollup),
        additions: p.additions, deletions: p.deletions, files: p.changedFiles, updated: p.updatedAt,
        jiraKey: key, jiraUrl: key && site ? `https://${site}/browse/${key}` : null, unresolved: threads[p.number]?.unresolved || 0,
        comments: threads[p.number]?.comments ?? null, approvals: threads[p.number]?.approvals || [], changesBy: threads[p.number]?.changesBy || [],
        canUpdate: !!threads[p.number]?.canUpdate || p.mergeStateStatus === "BEHIND",
        autoMerge: !!p.autoMergeRequest, // already set to merge on its own
      };
    }),
    issues,
    runs: runs.map((x) => ({ id: x.databaseId, workflow: x.workflowName, title: x.displayTitle, status: x.status, conclusion: x.conclusion, branch: x.headBranch, event: x.event, url: x.url, created: x.createdAt })),
    security: { ...sec, autoFix, code: codeScan, secrets, groups: securityGroups(r.repo, { ...sec, code: codeScan, secrets }) },
    release, branches,
    dependabot,
  };
}

export async function prDetail(repo, number) {
  const [p, threads] = await Promise.all([
    ghJSON(["pr", "view", String(number), "-R", repo, "--json", "body,files,statusCheckRollup,reviews,commits"]),
    prThreads(repo, number).catch(() => []),
  ]);
  return {
    body: String(p.body || "").slice(0, 4000),
    files: (p.files || []).slice(0, 200).map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
    checks: (p.statusCheckRollup || []).map((c) => ({ name: c.name || c.context, state: String(c.conclusion || c.state || c.status || "").toUpperCase(), url: c.detailsUrl || c.targetUrl || null })),
    reviews: (p.reviews || []).slice(-5).map((r) => ({ author: r.author?.login, state: r.state })),
    commits: (p.commits || []).length,
    threads,
  };
}
