// The team's own rules, read from its document (the team document and the other pages of its Team section): the
// Definition of Done, the Definition of Ready and the Change Quality Record. Each is a list the team writes in its own
// words; the panel only recognises, item by item, the ones it can check on its own (a merged PR, an estimate…) and
// leaves the rest for a person. Without a list, the panel checks nothing: it never makes a rule up.
// Pure: the pages' Markdown comes in, so it can be tested without Confluence.

const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const clean = (s) => String(s ?? "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]{1,3}/g, "").replace(/\s+/g, " ").trim();
const MAX_ITEMS = 30, MAX_TEXT = 300;

export const DOD_RE = /^(definition of done|definici[oó]n de (hecho|terminado|done|listo para cerrar)|dod)\b/i;
export const DOR_RE = /^(definition of ready|definici[oó]n de (listo|preparado|ready)|dor|ready to (start|work)|listo para (empezar|trabajar))\b/i;
export const RECORD_RE = /^(change quality record|registro de calidad( del cambio)?|cqr)\b/i;

// What the panel can check of a Definition of Done item, by what it says. Order matters: "verified in PRE" is not "tests",
// "PR reviewed" is not "PR merged".
const DOD_CHECKS = [
  ["verified_env", /\b(verif\w*|probad[oa]s?|tested|validad[oa]s?|validated|comprobad[oa]s?|checked)\b.*\b(en|in|on)\s+[a-z]/],
  ["reviewed", /\b(review\w*|revisad[oa]s?|revision|aprobad[oa]s?|approv\w*|code review)\b/],
  ["pr_merged", /\b(merge\w*|mergead[oa]s?|fusionad[oa]s?|integrad[oa]s?)\b/],
  ["feature_flag", /\b(feature ?flags?|flags?|toggles?)\b/],
  ["tests", /\b(tests?|testing|pruebas? (unitarias|automaticas|automatizadas|e2e)|unit|e2e|cobertura|coverage)\b/],
  ["no_defect", /\b(bugs?|defect\w*|defectos?|blocker\w*|bloqueante\w*|incidencias?)\b/],
  ["follow_ups", /\b(follow[- ]?ups?|seguimientos?|known gaps?|huecos?|limitacion\w*|limitations?)\b/],
];
// The same for a Definition of Ready item. Each is something a ticket's fields can show.
const DOR_CHECKS = [
  ["criteria", /\b(criterios? de aceptacion|acceptance criteria|\bac\b|dado.*cuando.*entonces|given.*when.*then)/],
  ["qa_reviewed", /\bqa\b.*\b(revis\w*|review\w*|aprob\w*|approv\w*)|\b(revis\w*|review\w*)\b.*\bqa\b/],
  ["estimate", /\b(estimad[oa]s?|estimacion\w*|estimates?|estimated|story points?|puntos)\b/],
  ["design", /\b(dise[nñ]os?|design\w*|figma|mockups?|maquetas?)\b/],
  ["dependencies", /\b(dependenc\w*|depends|blocked by|bloquead[oa]s? por)\b/],
  ["context", /\b(context\w*|antecedentes|background)\b/],
  ["epic", /\b(epicas?|epics?)\b/],
  ["assignee", /\b(asignad[oa]s?|assigned|assignee|responsables?|owner)\b/],
  ["description", /\b(descripcion|description)\b/],
];
const checkOf = (table, text) => table.find(([, re]) => re.test(fold(text)))?.[0] || "";
// The environment a "verified in PRE" item names: the word after en / in / on.
const envOf = (text) => fold(text).match(/\b(?:en|in|on)\s+(?:el |la |the )?(?:entorno (?:de )?|environment )?([a-z][a-z0-9-]{1,20})\b/)?.[1] || "";

// A section's lines: under a heading that matches `re` (until one at its level or above), or a whole page with that title.
function sectionOf(pages, re) {
  for (const p of pages) {
    if (re.test(clean(p.title || ""))) return { lines: String(p.markdown || "").split("\n").filter((l) => !/^\s*# /.test(l) && !/^\s*(Fuente|Source): /.test(l)), title: clean(p.title) };
    const lines = String(p.markdown || "").split("\n");
    let fence = false;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
      const h = !fence && lines[i].match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (!h || !re.test(clean(h[2]).replace(/^[^\p{L}\p{N}]+/u, ""))) continue;
      const out = [];
      for (let j = i + 1, f2 = false; j < lines.length; j++) {
        if (/^\s*(```|~~~)/.test(lines[j])) f2 = !f2;
        const n = !f2 && lines[j].match(/^(#{1,6})\s/);
        if (n && n[1].length <= h[1].length) break;
        out.push(lines[j]);
      }
      return { lines: out, title: clean(h[2]) };
    }
  }
  return null;
}
// The list's items (bullets, numbered lines, task items or a table's first column), and the text before the first one.
function itemsOf(lines) {
  const items = [], intro = [];
  for (const raw of lines) {
    if (/^\s*#{1,6}\s/.test(raw)) continue;
    const bullet = raw.match(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/);
    const row = !bullet && /^\s*\|/.test(raw) && raw.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
    const text = bullet ? clean(bullet[1]) : row && !row.every((c) => /^:?-*:?$/.test(c)) ? clean(row[0]) : "";
    if (text) { if (items.length < MAX_ITEMS) items.push(text.slice(0, MAX_TEXT)); }
    else if (!row && !items.length && raw.trim()) intro.push(clean(raw));
  }
  // A table's header row ("Item", "Criterio"…) is not an item.
  if (items.length > 1 && lines.some((l) => /^\s*\|\s*:?-{2,}/.test(l)) && /^(item|criteri\w*|requisit\w*|check|punto|que|what)$/i.test(fold(items[0]))) items.shift();
  return { items, intro: intro.join(" ").slice(0, MAX_TEXT * 2) };
}

/**
 * The team's rules from its pages ([{ title, markdown }], the team document first):
 * dod: { title, items: [{ text, check, env? }] } | null; dor: { title, items: [{ text, check }] } | null;
 * record: { title, when, fields: [text] } | null; bugLabels: parseBugLabels's. `check` is "" when the panel can't tell and a person looks.
 */
export function parseRules(pages = []) {
  const list = pages.filter((p) => p && p.markdown != null);
  const dodSec = sectionOf(list, DOD_RE), dorSec = sectionOf(list, DOR_RE), recSec = sectionOf(list, RECORD_RE);
  const dod = dodSec && itemsOf(dodSec.lines).items.map((text) => {
    const check = checkOf(DOD_CHECKS, text);
    return check === "verified_env" ? { text, check, env: envOf(text) } : { text, check };
  });
  const dor = dorSec && itemsOf(dorSec.lines).items.map((text) => ({ text, check: checkOf(DOR_CHECKS, text) }));
  const rec = recSec && itemsOf(recSec.lines);
  return {
    dod: dod?.length ? { title: dodSec.title, items: dod } : null,
    dor: dor?.length ? { title: dorSec.title, items: dor } : null,
    record: rec?.items.length ? { title: recSec.title, when: rec.intro, fields: rec.items } : null,
    bugLabels: parseBugLabels(list),
    deptReview: parseDeptReview(list),
  };
}

/** A field of the Change Quality Record the panel can fill from the ticket and its PRs ("" when a person writes it). */
export function recordFieldKind(text) {
  const t = fold(text);
  if (/rollback|vuelta atras|revert|marcha atras/.test(t)) return ""; // never written by the panel
  if (/\b(resumen|summary|que cambia|what changes|descripcion|description)\b/.test(t)) return "summary";
  if (/\b(validacion|validation|verificacion|verification|pruebas realizadas|testing done|probado|tested)\b/.test(t)) return "validation";
  if (/\b(huecos?|gaps?|follow[- ]?ups?|seguimientos?|limitacion\w*|limitations?)\b/.test(t)) return "gaps";
  if (/\b(prs?|pull requests?)\b/.test(t)) return "prs";
  return "";
}

// ---------- bug labels ----------
// The team's rules for its bugs' labels, from an "Etiquetas de bugs" / "Bug labels" section, one rule per line:
//   "Una de quality-impact-*"                          → exactly one label with that prefix
//   "Una de quality-root-cause-* antes de cerrarlo"     → the same, once the bug is closed
//   "quality-escape: el bug llegó a producción"         → a label that marks escaped bugs (the quality numbers count them)
//   "quality-recurrence: ya había pasado"               → a label that marks recurring bugs
// Without the section, the panel checks no label and doesn't count escaped or recurring bugs.
export const BUG_LABELS_RE = /^(etiquetas (de|en) (los )?bugs|bug labels|labels (of|for) bugs|etiquetado de bugs)\b/i;
const LABEL_RE = /[a-z0-9][a-z0-9_.-]{0,60}/i;
export function parseBugLabels(pages = []) {
  const sec = sectionOf(pages.filter((p) => p && p.markdown != null), BUG_LABELS_RE);
  if (!sec) return null;
  const groups = [], flags = [];
  let escape = "", recurrence = "";
  for (const text of itemsOf(sec.lines).items) {
    // A prefix ends in "-" (its "*" may be gone with the Markdown): "quality-impact-*", "quality-impact-".
    const t = fold(text), group = text.replace(/`/g, "").match(/(?:^|\s)([a-z0-9][a-z0-9_.]*(?:-[a-z0-9_.]+)*-)\*?(?=$|[\s),.;:])/i);
    if (group) {
      const prefix = group[1].toLowerCase();
      if (!groups.some((g) => g.prefix === prefix)) groups.push({ prefix, closed: /\b(cerrar\w*|cerrad[oa]s?|clos\w*|resolv\w*|resuelt[oa]s?|done|hecho)\b/.test(t), text });
      continue;
    }
    const label = text.replace(/`/g, "").match(new RegExp(`^(${LABEL_RE.source})\\s*(?::|—|–|-\\s)`, "i"))?.[1]?.toLowerCase();
    if (!label) continue;
    flags.push({ label, text });
    if (!escape && /escap\w*|produccion|production|prod\b|clientes? lo|customers?/.test(t)) escape = label;
    else if (!recurrence && /recurr\w*|repet\w*|repit\w*|otra vez|de nuevo|again|ya habia|happened before/.test(t)) recurrence = label;
  }
  return groups.length || flags.length ? { title: sec.title, groups, flags, escape, recurrence } : null;
}

// ---------- the departments' review ----------
// Who looks at what a ticket's task delivered before its PR is taken as good (server/dept-review.mjs), from a
// "Revisión por departamentos" / "Department review" section, one department per line, and an optional line before them
// that says when:
//   Cuándo: al abrir el PR | a mano | nunca
//   - Producto (PM): ¿es lo que pide el ticket, ni más ni menos?
//   - Ingeniería (DEV): ¿el diseño y el refactor son correctos?
//   - QA: ¿se cumple cada criterio de aceptación?
// The role in brackets (or the name) says whom a question mentions (the team document's people). Without the section,
// no review: the panel never makes departments up.
export const DEPT_REVIEW_RE = /^(revisi[oó]n (por |de (los )?)departamentos|department(s'?|al)? reviews?|review by departments)\b/i;
const MAX_DEPTS = 6;
const ROLE_OF = [["pm", /\b(pm|po|producto|product\w*|negocio|business)\b/], ["qa", /\b(qa|calidad|quality|testing|tester\w*)\b/], ["em", /\b(em|managers?|gestion|delivery)\b/], ["dev", /\b(dev\w*|ingenier\w*|engineer\w*|desarroll\w*|tech\w*|tecnic\w*|arquitect\w*)\b/]];
export function deptReviewMode(text) {
  const t = fold(text);
  if (/\b(nunca|never|no se hace|desactivad[ao]|apagad[ao]|off|disabled?)\b/.test(t)) return "off";
  if (/\b(a mano|manual\w*|cuando (se )?(pida|pidan|pide)|on request|on demand|when asked|by hand)\b/.test(t)) return "manual";
  return "auto";
}
export function parseDeptReview(pages = []) {
  const sec = sectionOf(pages.filter((p) => p && p.markdown != null), DEPT_REVIEW_RE);
  if (!sec) return null;
  const { items, intro } = itemsOf(sec.lines), depts = [];
  for (const text of items) {
    const m = text.match(/^([^:]{1,60}?)\s*[:—–]\s*(.*)$/), head = (m ? m[1] : text).trim(), look = m ? m[2].trim() : "";
    const tag = head.match(/\(([^)]{1,20})\)\s*$/)?.[1] || "", name = head.replace(/\s*\([^)]*\)\s*$/, "").trim().slice(0, 40);
    if (!name || depts.length >= MAX_DEPTS) continue;
    const role = ROLE_OF.find(([, re]) => re.test(fold(tag)))?.[0] || ROLE_OF.find(([, re]) => re.test(fold(name)))?.[0] || "";
    depts.push({ id: `d${depts.length + 1}`, name, role, look });
  }
  return depts.length ? { title: sec.title, mode: deptReviewMode(intro), depts } : null;
}
