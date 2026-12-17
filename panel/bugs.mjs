// Bugs and quality (QA, EM): whether each bug carries the team's quality labels, the labels the team already uses (to propose
// from), and the quality review's numbers — escaped bugs, reopen rate, recurrence — over a window (28 days by default).
//
// The label rules: exactly one quality-impact-*, one quality-discovery-* and one quality-component-*; a quality-root-cause-*
// before the bug is closed; quality-escape, quality-known-issue and quality-recurrence only when they apply. Priority stays the
// severity, so there is no severity label. Read only: the panel proposes, a person labels.
const DAY = 86_400_000;
const ms = (d) => (d ? Date.parse(d) : NaN);
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export const ONE_OF = ["impact", "discovery", "component"];
export const FLAGS = ["quality-escape", "quality-known-issue", "quality-recurrence"];
const MAX = 100;

// The quality labels of a bug, by group: { impact: [...], discovery: [...], component: [...], "root-cause": [...] }.
export function groupsOf(labels = []) {
  const out = { impact: [], discovery: [], component: [], "root-cause": [] };
  for (const l of labels) {
    const m = String(l).toLowerCase().match(/^quality-(impact|discovery|component|root-cause)-.+/);
    if (m) out[m[1]].push(l);
  }
  return out;
}
/** What a bug's labels break: missing or repeated groups, and a closed bug without its root cause. */
export function labelGaps(labels = [], done = false) {
  const g = groupsOf(labels), missing = ONE_OF.filter((k) => !g[k].length), repeated = ONE_OF.filter((k) => g[k].length > 1);
  if (done && !g["root-cause"].length) missing.push("root-cause");
  if (g["root-cause"].length > 1) repeated.push("root-cause");
  return { missing, repeated, ok: !missing.length && !repeated.length };
}
/** The quality-* labels already in use, by group, the most used first: what to propose from. */
export function vocabulary(issues = []) {
  const count = new Map();
  for (const i of issues) for (const l of i.fields?.labels || []) if (/^quality-/i.test(l)) count.set(l, (count.get(l) || 0) + 1);
  const out = { impact: [], discovery: [], component: [], "root-cause": [], flags: [] };
  for (const [l, n] of [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    const g = Object.keys(groupsOf([l])).find((k) => groupsOf([l])[k].length);
    (g ? out[g] : out.flags).push({ label: l, uses: n });
  }
  return out;
}
// The status category after each status change, oldest first.
function statusChanges(issue, categories) {
  const out = [];
  for (const h of issue.changelog?.histories || []) for (const it of h.items || []) {
    if (!/^status$/i.test(it.field || "")) continue;
    out.push({ at: ms(h.created), from: categories[String(it.from)] || categories[fold(it.fromString)] || "", to: categories[String(it.to)] || categories[fold(it.toString)] || "" });
  }
  return out.sort((a, b) => a.at - b.at);
}
/** The days of the window: the "(28 days)" of reopen_rate_max, else 28. */
export const windowDays = (targets = {}) => Math.min(365, Math.max(1, Number(String(targets.reopen_rate_max?.raw || "").match(/(\d+)\s*(d\b|days?|d[ií]as?)/i)?.[1]) || 28));

/**
 * The quality review's numbers over `days` days. Pure. `issues`: bugs updated in the window, with their changelog and labels.
 * resolved: moved to a done status in the window; reopened: moved out of one in it; escaped and recurrence: created in it with
 * that label. What has no source here (CI health, observability) is "unavailable", never zero.
 */
export function qualityMetrics({ issues = [], categories = {}, targets = {}, days = 28, site = "", now = Date.now() }) {
  const from = now - days * DAY, url = (k) => (site ? `https://${site}/browse/${k}` : "");
  const brief = (i) => ({ key: i.key, summary: i.fields?.summary || "", status: i.fields?.status?.name || "", category: i.fields?.status?.statusCategory?.key || "new", type: i.fields?.issuetype?.name || "", url: url(i.key) });
  const created = issues.filter((i) => ms(i.fields?.created) >= from);
  const has = (i, l) => (i.fields?.labels || []).some((x) => x.toLowerCase() === l);
  const resolved = [], reopened = [];
  for (const i of issues) {
    const ch = statusChanges(i, categories).filter((c) => c.at >= from);
    if (ch.some((c) => c.to === "done" && c.from !== "done")) resolved.push(i);
    if (ch.some((c) => c.from === "done" && c.to && c.to !== "done")) reopened.push(i);
  }
  const rate = resolved.length ? Math.round((1000 * reopened.length) / resolved.length) / 10 : null, max = targets.reopen_rate_max?.num ?? null;
  const escaped = created.filter((i) => has(i, "quality-escape")), recurring = created.filter((i) => has(i, "quality-recurrence"));
  return {
    days, created: created.length,
    escaped: { count: escaped.length, tickets: escaped.map(brief) },
    reopenRate: { reopened: reopened.length, resolved: resolved.length, pct: rate, max, flag: rate != null && max != null ? rate >= max : null, tickets: reopened.map(brief) },
    recurrence: { count: recurring.length, pct: created.length ? Math.round((1000 * recurring.length) / created.length) / 10 : null, tickets: recurring.map(brief) },
    unavailable: ["ci_health", "observability"],
  };
}

/** Bugs whose labels break the rules, each with what is missing or repeated. Pure. */
export function labelReport(issues = [], site = "") {
  return issues.map((i) => {
    const f = i.fields || {}, done = f.status?.statusCategory?.key === "done";
    return { key: i.key, summary: f.summary || "", status: f.status?.name || "", category: f.status?.statusCategory?.key || "new", type: f.issuetype?.name || "",
      priority: f.priority?.name || "", labels: (f.labels || []).filter((l) => /^quality-/i.test(l)), url: site ? `https://${site}/browse/${i.key}` : "", ...labelGaps(f.labels, done) };
  }).filter((b) => !b.ok);
}

/** jira: jira.mjs's client (its `cached`). */
export function createBugs({ jira, L, now = () => Date.now() }) {
  const search = (cfg, body, ttl = 60_000) => jira.cached(cfg, "/rest/api/3/search/jql", ttl, body);
  async function categories(cfg) {
    const list = await jira.cached(cfg, "/rest/api/3/status", DAY).catch(() => []);
    const out = {};
    for (const s of Array.isArray(list) ? list : []) { const k = s.statusCategory?.key; if (k) { out[String(s.id)] = k; out[fold(s.name)] = k; } }
    return out;
  }
  return {
    /** Label gaps of the open bugs and those that moved in the window, the labels in use, and the quality metrics. */
    async report(cfg, { key, targets = {} }) {
      const type = String(targets.bug_type?.raw || "Bug").replace(/["\\]/g, "").slice(0, 60), days = windowDays(targets);
      const scope = `project = "${key}" AND issuetype = "${type}"`, fields = ["summary", "status", "issuetype", "labels", "priority", "created"];
      const [open, moved, used, cats] = await Promise.all([
        search(cfg, { jql: `${scope} AND statusCategory != Done ORDER BY created DESC`, maxResults: MAX, fields }),
        search(cfg, { jql: `${scope} AND updated >= -${days}d ORDER BY created DESC`, maxResults: MAX, fields, expand: "changelog" }),
        search(cfg, { jql: `${scope} AND labels is not EMPTY ORDER BY created DESC`, maxResults: MAX, fields: ["labels"] }, 600_000).catch(() => ({ issues: [] })),
        categories(cfg),
      ]);
      const byKey = new Map([...(open.issues || []), ...(moved.issues || [])].map((i) => [i.key, i]));
      return {
        type, days, open: (open.issues || []).length,
        labels: labelReport([...byKey.values()], cfg.site), vocabulary: vocabulary(used.issues || []),
        metrics: qualityMetrics({ issues: moved.issues || [], categories: cats, targets, days, site: cfg.site, now: now() }),
        more: !moved.isLast && !!moved.nextPageToken,
      };
    },
  };
}
