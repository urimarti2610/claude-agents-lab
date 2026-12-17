#!/usr/bin/env node
// A stand-in for `gh`: writes down what it was asked, and answers about one repo.
const args = process.argv.slice(2);
require("node:fs").appendFileSync(process.env.FAKE_GH_CALLS, JSON.stringify(args) + "\n");
const repoQuery = args[0] === "api" && args[1] === "graphql" && /repository\(owner:\$owner,name:\$name\)\{nameWithOwner/.test(args[3]);
if (repoQuery) console.log(JSON.stringify({ data: { repository: {
  nameWithOwner: "acme/web", url: "https://github.com/acme/web", defaultBranchRef: { name: "main" }, squashMergeAllowed: true, mergeCommitAllowed: false,
  rebaseMergeAllowed: false, deleteBranchOnMerge: false, visibility: "PRIVATE", viewerPermission: process.env.FAKE_GH_PERMISSION || "WRITE" } } }));
else if (process.env.FAKE_GH_PR && args[0] === "pr" && args[1] === "view") console.log(process.env.FAKE_GH_PR);
else if (args.some((a) => /\/comments(\/\d+)?$/.test(a)) && args.includes("--input")) console.log(JSON.stringify({ id: 5, html_url: "https://github.com/acme/web/pull/7#c5" }));
else console.log("{}");
