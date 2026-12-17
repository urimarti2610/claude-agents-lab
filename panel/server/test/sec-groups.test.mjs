// Security alerts grouped by what fixes them.
import test from "node:test";
import assert from "node:assert/strict";
import { securityGroups, versionCmp } from "../sec-groups.mjs";

test("versions compare by number, a pre-release below its release", () => {
  assert.ok(versionCmp("1.2.10", "1.2.9") > 0);
  assert.ok(versionCmp("v2.0.0", "1.9.9") > 0);
  assert.ok(versionCmp("2.0.0-rc.1", "2.0.0") < 0);
  assert.equal(versionCmp("1.0", "1.0.0"), 0);
});

test("one group per package, with its highest patched version; code by rule; secrets together; worst first", () => {
  const groups = securityGroups("o/r", {
    alerts: [
      { number: 1, package: "lodash", ecosystem: "npm", manifest: "panel/pnpm-lock.yaml", severity: "medium", fixedIn: "4.17.19", cve: "CVE-1" },
      { number: 2, package: "lodash", ecosystem: "npm", manifest: "panel/pnpm-lock.yaml", severity: "high", fixedIn: "4.17.21", ghsa: "GHSA-2" },
      { number: 3, package: "lodash", ecosystem: "npm", manifest: "web/pnpm-lock.yaml", severity: "low", fixedIn: "4.17.20" },
      { number: 4, package: "left-pad", ecosystem: "npm", manifest: "pnpm-lock.yaml", severity: "low", fixedIn: null },
    ],
    code: { alerts: [
      { number: 7, rule: "js/xss", tool: "CodeQL", severity: "high", path: "a.js", line: 3 },
      { number: 8, rule: "js/xss", tool: "CodeQL", severity: "medium", path: "b.js", line: 9 },
    ] },
    secrets: { alerts: [{ number: 5, type: "AWS key", validity: "active" }, { number: 6, type: "Slack token", validity: "unknown" }] },
  });
  assert.deepEqual(groups.map((g) => [g.key, g.severity, g.alerts.length]), [
    ["secret", "critical", 2], ["dep:npm:lodash", "high", 3], ["code:CodeQL:js/xss", "high", 2], ["dep:npm:left-pad", "low", 1],
  ]);
  const lodash = groups[1];
  assert.equal(lodash.fixedIn, "4.17.21");
  assert.equal(lodash.noPatch, false);
  assert.deepEqual(lodash.manifests, ["panel/pnpm-lock.yaml", "web/pnpm-lock.yaml"]);
  assert.deepEqual(lodash.alerts.map((a) => a.source), ["gh:o/r:dependabot#1", "gh:o/r:dependabot#2", "gh:o/r:dependabot#3"]);
  assert.equal(groups[3].noPatch, true);
  assert.deepEqual(groups[2].paths, ["a.js", "b.js"]);
  assert.equal(groups[0].alerts[0].source, "gh:o/r:secret-scanning#5");
});

test("nothing open, or a scanner that is off: no groups", () => {
  assert.deepEqual(securityGroups("o/r", {}), []);
  assert.deepEqual(securityGroups("o/r", { enabled: false, alerts: [], code: { enabled: false, alerts: [] } }), []);
});
