// Definition of Done for one ticket (QA): what is still missing before it can be called done. The panel only reports; who
// moves the ticket is what the team's workflow says.
//
// Items, each pass | fail | check (a person looks: the panel can't tell) | unknown (GitHub didn't answer):
//   pr_merged     a PR linked, and every one merged
//   reviewed      each of them approved by someone (GitHub doesn't let authors approve their own)
//   feature_flag  a feature flag named in the PR or the ticket — "check" otherwise, as only user-facing work needs one
//   qa_pre        a ticket comment saying it was verified in PRE (pre-production)
//   tests         the PR changes test files — "check" otherwise, as only logic needs them
//   design        conformity with the design, when it is UI: always "check"
//   no_defect     no open bug or blocker linked to it
//   follow_ups    known gaps named in the ticket come with a follow-up ticket
import { adfToMarkdown } from "./context.mjs";

const FLAG_RE = /feature[ -]?flags?|\bflag(ged)?\b|toggle|launchdarkly|unleash|split\.io|flipper|growthbook|statsig/i;
const PRE_RE = /(^|[^a-z])(pre|pre-?prod(uction)?|preproducci[oó]n)([^a-z]|$)/i;
const VERIFIED_RE = /verif|tested|probad|validat|validad|works|funciona|passed|\bok\b|✅|looks good|lgtm/i;
const TEST_RE = /(^|\/)(tests?|__tests__|spec|specs|e2e|cypress|playwright)\/|\.(test|spec)\.[a-z]+$|_test\.(go|py|rb)$|(^|\/)test_[^/]+\.py$|Tests?\.(java|kt|cs|swift)$/i;
const GAP_RE = /known (gaps?|issues?|limitations?)|limitaci[oó]n|follow[- ]?ups?|pendiente para despu[eé]s|out of scope|fuera de alcance/i;
const KEY_RE = /\b[A-Z][A-Z0-9_]{0,19}-\d{1,9}\b/;
const BUG_RE = /^(bug|defect|error|fallo|incidencia)$/i;
const text = (v) => (v && typeof v === "object" ? adfToMarkdown(v) : String(v || ""));

/**
 * issue: Jira's issue with description, comment, issuelinks. prs: its PRs as the readiness check reads them (state, approvals).
 * details: PR url -> { body, files: [path] } or null when GitHub failed. Pure.
 */
export function dodCheck({ issue, prs = [], details = {} }) {
  const f = issue?.fields || {}, desc = text(f.description), comments = (f.comment?.comments || []).map((c) => ({ author: c.author?.displayName || "", body: text(c.body), at: c.created || "" }));
  const live = prs.filter((p) => p.state === "OPEN" || p.state === "MERGED");
  const merged = live.filter((p) => p.state === "MERGED");
  const known = live.map((p) => details[p.url]).filter(Boolean);
  const items = {};
  items.pr_merged = !live.length || merged.length < live.length ? "fail" : "pass";
  items.reviewed = !live.length ? "fail" : live.every((p) => (p.approvals || []).length) ? "pass" : "fail";
  items.feature_flag = [desc, ...live.map((p) => p.title || ""), ...known.map((d) => d.body || "")].some((t) => FLAG_RE.test(t)) ? "pass" : "check";
  const pre = comments.filter((c) => PRE_RE.test(c.body) && VERIFIED_RE.test(c.body));
  items.qa_pre = pre.length ? "pass" : "fail";
  items.tests = !live.length ? "fail" : known.length < live.length ? "unknown" : known.some((d) => (d.files || []).some((p) => TEST_RE.test(p))) ? "pass" : "check";
  items.design = "check";
  const open = (x) => x && x.fields?.status?.statusCategory?.key !== "done";
  const defects = (f.issuelinks || []).map((l) => ({ other: l.inwardIssue || l.outwardIssue, blocks: !!l.inwardIssue && /blocked by|bloquead[oa] por/i.test(l.type?.inward || "") }))
    .filter(({ other, blocks }) => open(other) && (blocks || BUG_RE.test(other.fields?.issuetype?.name || ""))).map(({ other }) => ({ key: other.key, summary: other.fields?.summary || "", status: other.fields?.status?.name || "" }));
  items.no_defect = defects.length ? "fail" : "pass";
  // A known gap must name its follow-up: in the same text, or as a linked ticket.
  const gaps = [desc, ...comments.map((c) => c.body)].flatMap((t) => t.split(/\n+/)).filter((l) => GAP_RE.test(l));
  const linked = (f.issuelinks || []).some((l) => /relate|follow|clone|split/i.test(`${l.type?.name} ${l.type?.inward} ${l.type?.outward}`));
  items.follow_ups = !gaps.length || gaps.every((l) => KEY_RE.test(l)) || linked ? "pass" : "fail";
  const missing = Object.entries(items).filter(([, v]) => v === "fail").map(([k]) => k);
  return {
    key: issue?.key || "", items, missing, done: !missing.length,
    prs: live.map((p) => ({ repo: p.repo, number: p.number, url: p.url, state: p.state, approvals: p.approvals || [] })),
    preComment: pre.length ? { author: pre.at(-1).author, at: pre.at(-1).at, text: pre.at(-1).body.slice(0, 200) } : null,
    defects, gaps: gaps.slice(0, 5).map((l) => l.trim().slice(0, 200)),
  };
}
