// The security of every project for the start page: grouped by repo, what is off, and what could not be read.
import { DEV, HOME } from "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const bin = path.join(HOME, "bin"), DB = path.join(HOME, "gh.json");
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, "gh"), `#!/usr/bin/env node
const fs = require("node:fs"), a = process.argv.slice(2), db = JSON.parse(fs.readFileSync(${JSON.stringify(DB)}, "utf8"));
const val = (k) => a.find((x) => x.startsWith(k + "="))?.slice(k.length + 1), q = a[1] === "graphql";
const name = q ? val("owner") + "/" + val("name") : a[1].split("/").slice(1, 3).join("/"), r = db[name];
const say = (x) => { if (typeof x === "string") { console.error(x); process.exit(1); } console.log(JSON.stringify(x)); };
if (r.down) say("could not reach github.com");
else say(q ? { data: { repository: { nameWithOwner: name, url: "", visibility: r.visibility, viewerPermission: r.permission || "ADMIN", defaultBranchRef: { name: "main" } } } }
  : /dependabot/.test(a[1]) ? r.alerts : /code-scanning/.test(a[1]) ? r.code : r.secrets);
`, { mode: 0o755 });
process.env.PATH = bin + path.delimiter + process.env.PATH;
const db = {}, put = () => fs.writeFileSync(DB, JSON.stringify(db));
const repo = (dir, full, data) => {
  const d = path.join(DEV, dir); fs.mkdirSync(d, { recursive: true });
  execFileSync("git", ["init", "-q", d]);
  if (full) { execFileSync("git", ["-C", d, "remote", "add", "origin", `https://github.com/${full}.git`]); db[full] = data; }
};
const OFF = { alerts: "Dependabot alerts are disabled for this repository.", code: "no analysis found", secrets: "Secret scanning is disabled on this repository." };
const dep = (number) => ({ number, html_url: "u", security_advisory: { severity: "high" }, dependency: { package: { name: "lodash", ecosystem: "npm" }, manifest_path: "pnpm-lock.yaml" }, security_vulnerability: { first_patched_version: { identifier: "4.17.21" } } });
repo("shop/api", "acme/api", { visibility: "PRIVATE", alerts: [dep(1), dep(2)], code: "Advanced Security must be enabled", secrets: [{ number: 3, secret: "sk-live-hidden", secret_type: "stripe" }] });
repo("shop/web", "acme/web", { visibility: "PRIVATE", ...OFF });
repo("blog", "acme/blog", { visibility: "PUBLIC", ...OFF });
repo("theirs", "other/lib", { visibility: "PUBLIC", permission: "WRITE", ...OFF });
repo("copy", "acme/blog", db["acme/blog"]);
repo("locked", "acme/locked", { visibility: "PUBLIC", alerts: "HTTP 403: Resource not accessible", code: [], secrets: [] });
repo("lost", "acme/lost", { down: true });
repo("notes", "");
put();

const { securityOverview } = await import("../security.mjs");
const { saveConfig } = await import("../config.mjs");

test("every repo once, its alerts grouped, what can be turned on, and what was not read", async () => {
  const { repos, failed } = await securityOverview(), of = Object.fromEntries(repos.map((r) => [r.repo, r]));
  assert.deepEqual(Object.keys(of), ["acme/api", "acme/blog", "acme/locked", "acme/web", "other/lib"]);
  assert.deepEqual(failed, ["lost"]);
  assert.deepEqual([of["acme/api"].project, of["acme/api"].repoName, of["acme/api"].groups.map((g) => [g.kind, g.alerts.length])], ["shop", "api", [["dep", 2], ["secret", 1]]]);
  assert.deepEqual([of["acme/api"].off, of["acme/api"].unread], [[], false], "code scanning that has to be paid for is neither off nor a failure");
  assert.deepEqual(of["acme/blog"].off, ["alerts", "codeql", "secret-scanning"]);
  assert.deepEqual(of["acme/web"].off, ["alerts", "codeql"], "secret scanning is not offered in a private repo");
  assert.deepEqual(of["other/lib"].off, [], "only an admin can turn things on");
  assert.equal(of["acme/locked"].unread, true);
  assert.ok(!JSON.stringify(repos).includes("sk-live-hidden"), "the secret itself never leaves the server");
});

test("what failed is asked again; product reads nothing", async () => {
  db["acme/locked"].alerts = [dep(9)]; db["acme/lost"] = { visibility: "PUBLIC", alerts: [], code: [], secrets: [] }; put();
  const { repos, failed } = await securityOverview(), locked = repos.find((r) => r.repo === "acme/locked");
  assert.deepEqual([failed, locked.unread, locked.groups.length], [[], false, 1]);
  saveConfig({ role: "pm" });
  assert.deepEqual(await securityOverview(), { repos: [], failed: [] });
});
