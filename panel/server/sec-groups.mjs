// The open security alerts of a repo, grouped by what fixes them: one dependency update per package (every
// advisory of a package goes away with its highest patched version), one code change per code-scanning rule, and
// the exposed secrets together. The page offers to fix them all, or a few groups, in one task or one task each.
const RANK = { critical: 4, high: 3, medium: 2, low: 1 };
const worst = (list) => list.reduce((w, a) => ((RANK[a.severity] || 0) > (RANK[w] || 0) ? a.severity : w), "low");

// "1.2.10" > "1.2.9"; a pre-release ("2.0.0-rc.1") ranks below its release.
export function versionCmp(a, b) {
  const parts = (v) => String(v).replace(/^v/, "").split(/[-+]/)[0].split(".").map((x) => Number.parseInt(x, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return /-/.test(String(b)) - /-/.test(String(a));
}

export function securityGroups(repo, security = {}) {
  const groups = new Map();
  const add = (key, base, alert) => {
    const grp = groups.get(key) || groups.set(key, { key, ...base, alerts: [] }).get(key);
    grp.alerts.push(alert);
    return grp;
  };
  for (const a of security.alerts || []) {
    const g = add(`dep:${a.ecosystem || ""}:${a.package}`, { kind: "dep", name: a.package, ecosystem: a.ecosystem || "", manifests: [], fixedIn: null, noPatch: false },
      { source: `gh:${repo}:dependabot#${a.number}`, number: a.number, url: a.url, severity: a.severity, id: a.cve || a.ghsa || "", summary: a.summary || "" });
    if (a.manifest && !g.manifests.includes(a.manifest)) g.manifests.push(a.manifest);
    if (!a.fixedIn) g.noPatch = true;
    else if (!g.fixedIn || versionCmp(a.fixedIn, g.fixedIn) > 0) g.fixedIn = a.fixedIn;
  }
  for (const a of security.code?.alerts || []) {
    const g = add(`code:${a.tool || ""}:${a.rule || a.number}`, { kind: "code", name: a.rule || "#" + a.number, tool: a.tool || "", description: a.description || "", paths: [] },
      { source: `gh:${repo}:code-scanning#${a.number}`, number: a.number, url: a.url, severity: a.severity, where: `${a.path || ""}${a.line ? ":" + a.line : ""}`, message: a.message || "" });
    if (a.path && !g.paths.includes(a.path)) g.paths.push(a.path);
  }
  for (const a of security.secrets?.alerts || []) {
    add("secret", { kind: "secret", name: "secrets" },
      { source: `gh:${repo}:secret-scanning#${a.number}`, number: a.number, url: a.url, severity: a.validity === "active" ? "critical" : "high", type: a.type || "" });
  }
  return [...groups.values()].map((g) => ({ ...g, severity: worst(g.alerts) }))
    .sort((x, y) => RANK[y.severity] - RANK[x.severity] || y.alerts.length - x.alerts.length || x.key.localeCompare(y.key));
}
