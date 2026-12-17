#!/usr/bin/env node
// The demo panel's stand-in for `gh`: answers from the JSON file in DEMO_GH, and what you merge or close stays so there.
const fs = require("node:fs");
const FILE = process.env.DEMO_GH, db = JSON.parse(fs.readFileSync(FILE, "utf8")), args = process.argv.slice(2);
const out = (x) => console.log(typeof x === "string" ? x : JSON.stringify(x));
const fail = (text) => { console.error(text); process.exit(1); };
const flag = (...names) => { for (const n of names) { const i = args.indexOf(n); if (i >= 0) return args[i + 1]; } return ""; };
const save = () => fs.writeFileSync(FILE, JSON.stringify(db));
if (fs.existsSync(FILE + ".down")) fail("error connecting to api.github.com");
const byUrl = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(args[2] || ""); // `gh pr view <url>`, as the Jira tickets' PRs are read
const [a, b] = args, name = (a === "repo" ? args[2] : flag("-R", "--repo") || byUrl?.[1]) || "", repo = db.repos[name];
// What changes something is written down, so it can be checked what the panel asked for.
if (/^(merge|close|ready|rerun|create|edit|update-branch)$/.test(b) || args.includes("-X")) fs.appendFileSync(FILE + ".log", JSON.stringify(args) + "\n");
const thePr = () => repo?.prs.find((x) => String(x.number) === (byUrl?.[2] || args[2]));

if (a === "repo" && b === "view") repo ? out({ nameWithOwner: name, url: "https://github.com/" + name, defaultBranchRef: { name: "main" }, squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: false, deleteBranchOnMerge: true, autoMergeAllowed: true, visibility: "PRIVATE", viewerPermission: "ADMIN" }) : fail("HTTP 404: Not Found");
else if (a === "pr" && b === "list" && flag("--head")) out(repo?.prs.find((x) => x.headRefName === flag("--head"))?.url || "");
else if (a === "pr" && b === "list") out(flag("--state") === "open" ? repo?.prs || [] : []);
else if (a === "pr" && b === "view" && flag("-q") === ".mergeStateStatus") out(thePr()?.mergeStateStatus || "UNKNOWN");
else if (a === "pr" && b === "merge" && args.includes("--auto")) { thePr().autoMergeRequest = { enabledAt: new Date().toISOString() }; save(); }
else if (a === "pr" && b === "view") { const p = thePr(); out({ state: "OPEN", ...p, body: "Qué cambia y cómo probarlo.", files: [{ path: "src/index.js", additions: 30, deletions: 6 }], reviews: [], commits: [{}] }); }
else if (a === "pr" && (b === "merge" || b === "close")) { repo.prs = repo.prs.filter((x) => String(x.number) !== args[2]); save(); }
else if (a === "pr" && b === "ready") { const p = thePr(); p.isDraft = false; if (p.mergeStateStatus === "DRAFT") p.mergeStateStatus = "CLEAN"; save(); }
else if (a === "pr" && b === "update-branch") { const p = thePr(); p.canUpdate = false; if (p.mergeStateStatus === "BEHIND") p.mergeStateStatus = "CLEAN"; save(); }
else if (a === "pr" && b === "edit") { thePr().copilot = "requested"; save(); }
else if (a === "pr" && b === "create") { const head = flag("--head"), number = 200 + repo.prs.length, url = `https://github.com/${name}/pull/${number}`; repo.prs.unshift({ ...repo.prs[0], number, url, title: flag("--title"), headRefName: head, isDraft: false, mergeStateStatus: "CLEAN", statusCheckRollup: [], reviewDecision: "", threads: [] }); save(); out(url); }
else if (a === "run" && b === "list") out(repo?.runs || []);
else if (a === "run" && b === "rerun") { for (const r of repo.runs) if (String(r.databaseId) === args[2]) Object.assign(r, { status: "in_progress", conclusion: "" }); save(); }
else if (a === "issue" && b === "list") repo?.issues === null ? fail("the repository has disabled issues") : out(repo?.issues || []);
else if (a === "issue" && b === "create") { const number = 30 + repo.issues.length, url = `https://github.com/${name}/issues/${number}`; repo.issues.unshift({ number, title: flag("--title"), url, author: { login: "demo" }, assignees: [], labels: [], updatedAt: new Date().toISOString() }); save(); out(url); }
else if (a === "issue" && b === "edit") { repo.issues.find((x) => String(x.number) === args[2]).assignees = [{ login: "demo" }]; save(); }
else if (a === "issue" && b === "close") { repo.issues = repo.issues.filter((x) => String(x.number) !== args[2]); save(); }
else if (a === "release") out(repo?.release ? [repo.release] : []);
else if (a === "search") out([{ number: 41, title: "Filtro de cafés por tueste", repository: { nameWithOwner: "acme/cafe-web" }, url: "https://github.com/acme/cafe-web/pull/41", author: { login: "leo" }, updatedAt: db.at, isDraft: false }]);
else if (a === "api") {
  const url = args.find((x) => /^(repos\/|user$|graphql$)/.test(x)) || "", r = db.repos[url.split("/").slice(1, 3).join("/").split("?")[0]];
  const doc = url.match(/^repos\/acme\/docs\/contents(?:\/([^?]+))?/);
  const file = (n) => ({ type: "file", name: n, path: n, sha: "v1-" + n.replace(/\W/g, "") });
  if (url === "user") out("demo");
  else if (url === "graphql") graphql();
  else if (doc && !doc[1]) out(Object.keys(db.docs).map(file));
  else if (doc) { const n = decodeURIComponent(doc[1]); db.docs[n] ? out({ ...file(n), encoding: "base64", content: Buffer.from(db.docs[n]).toString("base64") }) : fail("HTTP 404: Not Found"); }
  else if (args.includes("-X")) change(flag("-X"), url, r);
  else if (/^repos\/urimarti2610\/platform\/contents/.test(url)) out({ content: Buffer.from(/automerge/.test(url) ? "jobs:\n  x:\n{{WITH}}" : "version: 2\n").toString("base64") });
  else if (/dependabot\/alerts/.test(url)) r?.off?.alerts ? fail("Dependabot alerts are disabled for this repository. (HTTP 403)") : out(r?.alerts || []);
  else if (/secret-scanning\/alerts/.test(url)) r?.off?.secrets ? fail("Secret scanning is disabled on this repository. (HTTP 404)") : out(r?.secrets || []);
  else if (/code-scanning\/alerts/.test(url)) r?.off?.code ? fail("no analysis found (HTTP 404)") : out(r?.code || []);
  else if (/automated-security-fixes/.test(url)) out({ enabled: !!r?.autoFix });
  else if (/\/compare\//.test(url) && r?.release) out({ ahead_by: r.release.commits.length, commits: r.release.commits.map((message, i) => ({ sha: "abcdef" + i, commit: { message }, html_url: "https://github.com/demo" })) });
  else if (/\/contents\?/.test(url) && r?.files) out(r.files.map((x) => ({ name: x })));
  else if (/\/pulls\/\d+/.test(url)) {
    const p = r.prs.find((x) => String(x.number) === url.split("/")[4].split("?")[0]), review = p.copilot === "done" || (p.threads || []).some((t) => t.comments.nodes[0].author.login.startsWith("copilot"));
    const user = { login: "copilot-pull-request-reviewer[bot]" }, sha = "a".repeat(40);
    if (/\/reviews/.test(url)) out([review ? [{ id: 1, user, state: "COMMENTED", submitted_at: db.at, commit_id: sha, body: "", html_url: p.url }] : []]);
    else if (/\/comments/.test(url)) out([review ? [{ id: 2, pull_request_review_id: 1, user, path: "src/carrito.js", line: 30, body: "Falta el caso sin conexión.", html_url: p.url }] : []]);
    else out({ state: "open", head: { sha, ref: p.headRefName } });
  }
  else fail("HTTP 404: Not Found");
} else out("{}");

// The three questions asked with GraphQL: what the list adds to each PR, one PR (its threads or its reviewers) and the branches.
function graphql() {
  const vars = Object.fromEntries(args.filter((x) => /^(owner|name|n)=/.test(x)).map((x) => x.split("="))), r = db.repos[vars.owner + "/" + vars.name];
  const prs = r?.prs || [], p = prs.find((x) => String(x.number) === vars.n);
  // The repo's own settings (github.mjs reads them with GraphQL since older gh CLIs miss fields of `gh repo view --json`).
  const name = vars.owner + "/" + vars.name, info = r && { nameWithOwner: name, url: "https://github.com/" + name, visibility: "PRIVATE", defaultBranchRef: { name: "main" }, squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: false, deleteBranchOnMerge: true, autoMergeAllowed: true, viewerPermission: "ADMIN" };
  out({ data: { repository: { ...info,
    pullRequests: { nodes: prs.map((x) => ({ number: x.number, viewerCanUpdateBranch: !!x.canUpdate, reviewThreads: { nodes: x.threads || [] } })) },
    refs: { nodes: r?.branches || [] },
    pullRequest: { reviewThreads: { nodes: p?.threads || [] }, reviewRequests: { nodes: p?.copilot === "requested" ? [{ requestedReviewer: { login: "copilot-pull-request-reviewer" } }] : [] } },
  } } });
}
function change(method, url, r) {
  if (!r) return fail("HTTP 404: Not Found");
  if (/git\/refs\/heads\//.test(url)) r.branches = r.branches.filter((x) => x.name !== decodeURIComponent(url.split("/heads/")[1]));
  else if (/vulnerability-alerts/.test(url)) r.off.alerts = false;
  else if (/automated-security-fixes/.test(url)) r.autoFix = method === "PUT";
  else if (/default-setup/.test(url)) r.off.code = false;
  else if (args.some((x) => /secret_scanning/.test(x))) r.off.secrets = false;
  save(); out("{}");
}
