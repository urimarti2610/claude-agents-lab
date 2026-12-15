#!/usr/bin/env node
// A stand-in for `gh`: writes down what it was asked, and answers about one repo.
const args = process.argv.slice(2);
require("node:fs").appendFileSync(process.env.FAKE_GH_CALLS, JSON.stringify(args) + "\n");
if (args[0] === "repo" && args[1] === "view") console.log(JSON.stringify({
  nameWithOwner: "acme/web", url: "https://github.com/acme/web", defaultBranchRef: { name: "main" }, squashMergeAllowed: true, mergeCommitAllowed: false,
  rebaseMergeAllowed: false, deleteBranchOnMerge: false, visibility: "PRIVATE", viewerPermission: process.env.FAKE_GH_PERMISSION || "WRITE" }));
else console.log("{}");
