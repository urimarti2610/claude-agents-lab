#!/usr/bin/env node
// The demo panel's stand-in for `gh`: answers from the JSON file in DEMO_GH, and what you merge or close stays so there.
const fs = require("node:fs");
const FILE = process.env.DEMO_GH, db = JSON.parse(fs.readFileSync(FILE, "utf8")), args = process.argv.slice(2);
const out = (x) => console.log(typeof x === "string" ? x : JSON.stringify(x));
const fail = (text) => { console.error(text); process.exit(1); };
const flag = (...names) => { for (const n of names) { const i = args.indexOf(n); if (i >= 0) return args[i + 1]; } return ""; };
const save = () => fs.writeFileSync(FILE, JSON.stringify(db));
const [a, b] = args, name = (a === "repo" ? args[2] : flag("-R", "--repo")) || "", repo = db.repos[name];

if (a === "repo" && b === "view") repo ? out({ nameWithOwner: name, url: "https://github.com/" + name, defaultBranchRef: { name: "main" }, squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: false, deleteBranchOnMerge: true, visibility: "PRIVATE", viewerPermission: "ADMIN" }) : fail("HTTP 404: Not Found");
else if (a === "pr" && b === "list") out(flag("--state") === "open" ? repo?.prs || [] : []);
else if (a === "pr" && b === "view") { const p = repo?.prs.find((x) => String(x.number) === args[2]); out({ state: "OPEN", ...p, body: "Qué cambia y cómo probarlo.", files: [{ path: "src/index.js", additions: 30, deletions: 6 }], reviews: [], commits: [{}] }); }
else if (a === "pr" && (b === "merge" || b === "close")) { repo.prs = repo.prs.filter((x) => String(x.number) !== args[2]); save(); }
else if (a === "pr" && b === "ready") { for (const p of repo.prs) if (String(p.number) === args[2]) p.isDraft = false; save(); }
else if (a === "run" && b === "list") out(repo?.runs || []);
else if (a === "run" && b === "rerun") { for (const r of repo.runs) if (String(r.databaseId) === args[2]) Object.assign(r, { status: "in_progress", conclusion: "" }); save(); }
else if (a === "issue" && b === "list") out(repo?.issues || []);
else if (a === "issue" && b === "close") { repo.issues = repo.issues.filter((x) => String(x.number) !== args[2]); save(); }
else if (a === "release") out([]);
else if (a === "search") out([{ number: 41, title: "Filtro de cafés por tueste", repository: { nameWithOwner: "acme/cafe-web" }, url: "https://github.com/acme/cafe-web/pull/41", author: { login: "leo" }, updatedAt: db.at, isDraft: false }]);
else if (a === "api") {
  const url = args.find((x) => /^(repos\/|user$|graphql$)/.test(x)) || "", r = db.repos[url.split("/").slice(1, 3).join("/").split("?")[0]];
  const doc = url.match(/^repos\/acme\/docs\/contents(?:\/([^?]+))?/);
  const file = (n) => ({ type: "file", name: n, path: n, sha: "v1-" + n.replace(/\W/g, "") });
  if (url === "user") out("demo");
  else if (url === "graphql") out({ data: { repository: { pullRequests: { nodes: [] }, refs: { nodes: [] }, pullRequest: { reviewThreads: { nodes: [] } } } } });
  else if (doc && !doc[1]) out(Object.keys(db.docs).map(file));
  else if (doc) { const n = decodeURIComponent(doc[1]); db.docs[n] ? out({ ...file(n), encoding: "base64", content: Buffer.from(db.docs[n]).toString("base64") }) : fail("HTTP 404: Not Found"); }
  else if (/dependabot\/alerts/.test(url)) out(r?.alerts || []);
  else if (/secret-scanning\/alerts|code-scanning\/alerts/.test(url)) out([]);
  else if (/automated-security-fixes/.test(url)) out({ enabled: false });
  else fail("HTTP 404: Not Found");
} else out("{}");
