// Definition of Done for one ticket (QA): what is still missing before it can be called done, item by item as the team's
// document lists it (rules.mjs). The panel only reports; who moves the ticket is what the team's workflow says. Without a
// Definition of Done in the document, there is nothing to check: the panel doesn't bring one of its own.
//
// Each item is pass | fail | check (a person looks: the panel can't tell) | unknown (GitHub didn't answer). What the panel
// checks, by what the item says (rules.mjs DOD_CHECKS):
//   pr_merged     a PR linked, and every one merged
//   reviewed      each of them approved by someone (GitHub doesn't let authors approve their own)
//   feature_flag  a feature flag named in the PR or the ticket — "check" otherwise, as not all work needs one
//   verified_env  a ticket comment saying it was verified in the environment the item names ("verificado en PRE")
//   tests         the PR changes test files — "check" otherwise, as not all changes need them
//   no_defect     no open bug or blocker linked to it
//   follow_ups    known gaps named in the ticket come with a follow-up ticket
//   (anything else) "check"
import { adfToMarkdown } from "./context.mjs";
import { recordFieldKind } from "./rules.mjs";

const FLAG_RE = /feature[ -]?flags?|\bflag(ged)?\b|toggle|launchdarkly|unleash|split\.io|flipper|growthbook|statsig/i;
const VERIFIED_RE = /verif|tested|probad|validat|validad|works|funciona|passed|\bok\b|✅|looks good|lgtm/i;
const TEST_RE = /(^|\/)(tests?|__tests__|spec|specs|e2e|cypress|playwright)\/|\.(test|spec)\.[a-z]+$|_test\.(go|py|rb)$|(^|\/)test_[^/]+\.py$|Tests?\.(java|kt|cs|swift)$/i;
const GAP_RE = /known (gaps?|issues?|limitations?)|limitaci[oó]n|follow[- ]?ups?|pendiente para despu[eé]s|out of scope|fuera de alcance/i;
const KEY_RE = /\b[A-Z][A-Z0-9_]{0,19}-\d{1,9}\b/;
const BUG_RE = /^(bug|defect|error|fallo|incidencia)$/i;
const text = (v) => (v && typeof v === "object" ? adfToMarkdown(v) : String(v || ""));

const fold = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// A comment that names the environment as a word ("PRE", "staging") and says it was verified there.
const inEnv = (body, env) => !!env && new RegExp(`(^|[^a-z0-9])${env.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(fold(body)) && VERIFIED_RE.test(body);

/**
 * issue: Jira's issue with description, comment, issuelinks. prs: its PRs as the readiness check reads them (state, approvals).
 * details: PR url -> { body, files: [path] } or null when GitHub failed. dod: the team's Definition of Done (rules.mjs), or null.
 * Pure. Without `dod`, { defined: false } and nothing else to say.
 */
export function dodCheck({ issue, prs = [], details = {}, dod = null }) {
  const f = issue?.fields || {}, desc = text(f.description), comments = (f.comment?.comments || []).map((c) => ({ author: c.author?.displayName || "", body: text(c.body), at: c.created || "" }));
  const live = prs.filter((p) => p.state === "OPEN" || p.state === "MERGED");
  const merged = live.filter((p) => p.state === "MERGED");
  const known = live.map((p) => details[p.url]).filter(Boolean);
  const base = { key: issue?.key || "", prs: live.map((p) => ({ repo: p.repo, number: p.number, url: p.url, state: p.state, approvals: p.approvals || [] })) };
  if (!dod?.items?.length) return { ...base, defined: false, title: "", items: [], missing: [], done: null, verified: null, defects: [], gaps: [] };
  const open = (x) => x && x.fields?.status?.statusCategory?.key !== "done";
  const defects = (f.issuelinks || []).map((l) => ({ other: l.inwardIssue || l.outwardIssue, blocks: !!l.inwardIssue && /blocked by|bloquead[oa] por/i.test(l.type?.inward || "") }))
    .filter(({ other, blocks }) => open(other) && (blocks || BUG_RE.test(other.fields?.issuetype?.name || ""))).map(({ other }) => ({ key: other.key, summary: other.fields?.summary || "", status: other.fields?.status?.name || "" }));
  // A known gap must name its follow-up: in the same text, or as a linked ticket.
  const gaps = [desc, ...comments.map((c) => c.body)].flatMap((t) => t.split(/\n+/)).filter((l) => GAP_RE.test(l));
  const linked = (f.issuelinks || []).some((l) => /relate|follow|clone|split/i.test(`${l.type?.name} ${l.type?.inward} ${l.type?.outward}`));
  let verified = null;
  const state = (it) => {
    switch (it.check) {
      case "pr_merged": return !live.length || merged.length < live.length ? "fail" : "pass";
      case "reviewed": return !live.length ? "fail" : live.every((p) => (p.approvals || []).length) ? "pass" : "fail";
      case "feature_flag": return [desc, ...live.map((p) => p.title || ""), ...known.map((d) => d.body || "")].some((t) => FLAG_RE.test(t)) ? "pass" : "check";
      case "verified_env": {
        const hit = comments.filter((c) => inEnv(c.body, it.env));
        if (hit.length) verified ||= { env: it.env, author: hit.at(-1).author, at: hit.at(-1).at, text: hit.at(-1).body.slice(0, 200) };
        return !it.env ? "check" : hit.length ? "pass" : "fail";
      }
      case "tests": return !live.length ? "fail" : known.length < live.length ? "unknown" : known.some((d) => (d.files || []).some((p) => TEST_RE.test(p))) ? "pass" : "check";
      case "no_defect": return defects.length ? "fail" : "pass";
      case "follow_ups": return !gaps.length || gaps.every((l) => KEY_RE.test(l)) || linked ? "pass" : "fail";
      default: return "check";
    }
  };
  const items = dod.items.map((it) => ({ text: it.text, check: it.check || "", state: state(it) }));
  const missing = items.filter((x) => x.state === "fail").map((x) => x.text);
  return { ...base, defined: true, title: dod.title || "", items, missing, done: !missing.length, verified, defects, gaps: gaps.slice(0, 5).map((l) => l.trim().slice(0, 200)) };
}

// ---------- Change Quality Record ----------
// The record the team's document asks for some changes (its own "Change Quality Record" section: when, and which fields),
// ready to paste as a ticket comment. Filled only with what the ticket and its PRs say; the rest is left for a person, marked
// as such. A rollback plan is never written by the panel. Without that section in the document, there is no record.
const WORDS = {
  en: { fill: "TO FILL IN", prs: "PRs", verified: "Verified in {e} by {a} on {d}", none: "None stated in the ticket.",
    approved: "approved by {x}", notApproved: "not approved yet", merged: "merged", open: "open", ticket: "Ticket" },
  es: { fill: "POR RELLENAR", prs: "PRs", verified: "Verificado en {e} por {a} el {d}", none: "El ticket no menciona ninguno.",
    approved: "aprobada por {x}", notApproved: "sin aprobar aún", merged: "mergeada", open: "abierta", ticket: "Ticket" },
};
const fill = (t, v) => t.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
/**
 * The record as Markdown, and which of its fields a person still has to fill in. `dod`: dodCheck's result. `record`: the team's
 * (rules.mjs), or null → null. Pure.
 */
export function changeRecord({ dod, record = null, summary = "", url = "", lang = "en" }) {
  if (!record?.fields?.length) return null;
  const t = WORDS[lang] || WORDS.en, todo = [], blank = (k) => { todo.push(k); return `_${t.fill}_`; };
  const prs = dod.prs.map((p) => `- ${p.url} (${p.state === "MERGED" ? t.merged : t.open}; ${p.approvals.length ? fill(t.approved, { x: p.approvals.join(", ") }) : t.notApproved})`);
  const v = dod.verified;
  const validation = v ? [`- ${fill(t.verified, { e: v.env.toUpperCase(), a: v.author || "?", d: String(v.at || "").slice(0, 10) })}: “${v.text.replace(/\s+/g, " ").trim()}”`] : [];
  const gaps = dod.gaps.map((g) => `- ${g}`);
  const body = (field) => {
    switch (recordFieldKind(field)) {
      case "summary": return [`${summary || blank(field)}${url ? ` (${t.ticket}: ${url})` : ""}`, ...(prs.length ? ["", `${t.prs}:`, ...prs] : [])];
      case "validation": return validation.length ? validation : [blank(field)];
      case "gaps": return gaps.length ? gaps : [t.none];
      case "prs": return prs.length ? prs : [blank(field)];
      default: return [blank(field)];
    }
  };
  const md = [`### ${record.title || "Change Quality Record"} — ${dod.key}`, "", ...record.fields.flatMap((f) => [`**${f}**`, "", ...body(f), ""])].join("\n");
  return { title: record.title || "", when: record.when || "", markdown: md, todo };
}
