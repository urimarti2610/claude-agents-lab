// Bugs and quality (QA, EM): whether each bug carries the labels the team's document asks (rules.mjs parseBugLabels), the labels
// the team already uses (to propose from), and the quality review's numbers — escaped bugs, reopen rate, recurrence — over a
// window (28 days by default).
//
// The label rules are the team's: "one of <prefix>-*" groups, some only once the bug is closed, and the labels that mark an
// escaped or a recurring bug. Without them the panel checks no label and doesn't count escaped or recurring bugs: it never
// brings rules of its own. Read only: the panel proposes, a person labels.
const DAY = 86_400_000;
const ms = (d) => (d ? Date.parse(d) : NaN);
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const MAX = 100;
const low = (l) => String(l).toLowerCase();
// Labels the team's rules talk about: those of its groups and its own flags.
const ruled = (rules, l) => !!rules && (rules.groups.some((g) => low(l).startsWith(g.prefix)) || rules.flags.some((f) => f.label === low(l)));

/** The labels of a bug, by the team's groups: { prefix: [...] }. */
export function groupsOf(labels = [], rules = null) {
  const out = Object.fromEntries((rules?.groups || []).map((g) => [g.prefix, []]));
  for (const l of labels) { const g = (rules?.groups || []).find((x) => low(l).startsWith(x.prefix)); if (g) out[g.prefix].push(l); }
  return out;
}
/** What a bug's labels break of the team's rules: missing or repeated groups (as their "prefix-*"); nothing without rules. */
export function labelGaps(labels = [], done = false, rules = null) {
  const g = groupsOf(labels, rules), missing = [], repeated = [];
  for (const x of rules?.groups || []) {
    if (!g[x.prefix].length && (!x.closed || done)) missing.push(x.prefix + "*");
    if (g[x.prefix].length > 1) repeated.push(x.prefix + "*");
  }
  return { missing, repeated, ok: !missing.length && !repeated.length };
}
/** The labels of the team's rules already in use, by group, the most used first: what to propose from. */
export function vocabulary(issues = [], rules = null) {
  const count = new Map();
  for (const i of issues) for (const l of i.fields?.labels || []) if (ruled(rules, l)) count.set(l, (count.get(l) || 0) + 1);
  const out = { ...Object.fromEntries((rules?.groups || []).map((g) => [g.prefix + "*", []])), flags: [] };
  for (const [l, n] of [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    const g = (rules?.groups || []).find((x) => low(l).startsWith(x.prefix));
    (g ? out[g.prefix + "*"] : out.flags).push({ label: l, uses: n });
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
export function qualityMetrics({ issues = [], categories = {}, targets = {}, days = 28, site = "", now = Date.now(), rules = null }) {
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
  // Escaped and recurring: only with the label the team's rules give each; otherwise unavailable, never zero.
  const escaped = rules?.escape ? created.filter((i) => has(i, rules.escape)) : null, recurring = rules?.recurrence ? created.filter((i) => has(i, rules.recurrence)) : null;
  return {
    days, created: created.length,
    escaped: escaped ? { label: rules.escape, count: escaped.length, tickets: escaped.map(brief) } : { unavailable: true, count: null, tickets: [] },
    reopenRate: { reopened: reopened.length, resolved: resolved.length, pct: rate, max, flag: rate != null && max != null ? rate >= max : null, tickets: reopened.map(brief) },
    recurrence: recurring ? { label: rules.recurrence, count: recurring.length, pct: created.length ? Math.round((1000 * recurring.length) / created.length) / 10 : null, tickets: recurring.map(brief) }
      : { unavailable: true, count: null, pct: null, tickets: [] },
    unavailable: ["ci_health", "observability"],
  };
}

/** Bugs whose labels break the team's rules, each with what is missing or repeated; none without rules. Pure. */
export function labelReport(issues = [], site = "", rules = null) {
  if (!rules?.groups.length) return [];
  return issues.map((i) => {
    const f = i.fields || {}, done = f.status?.statusCategory?.key === "done";
    return { key: i.key, summary: f.summary || "", status: f.status?.name || "", category: f.status?.statusCategory?.key || "new", type: f.issuetype?.name || "",
      priority: f.priority?.name || "", labels: (f.labels || []).filter((l) => ruled(rules, l)), url: site ? `https://${site}/browse/${i.key}` : "", ...labelGaps(f.labels, done, rules) };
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
    // `rules`: the team's bug label rules (rules.mjs parseBugLabels), or null.
    async report(cfg, { key, targets = {}, rules = null }) {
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
        rules: !!rules, labels: labelReport([...byKey.values()], cfg.site, rules), vocabulary: vocabulary(used.issues || [], rules),
        metrics: qualityMetrics({ issues: moved.issues || [], categories: cats, targets, days, site: cfg.site, now: now(), rules }),
        more: !moved.isLast && !!moved.nextPageToken,
      };
    },
  };
}
