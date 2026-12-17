// The team's Jira workflow, read from the team document (a "Flujo de Jira" heading): which statuses there are, in which
// order, what each one means and who moves a ticket there. The panel uses it to not move tickets where they don't belong
// (a merged PR is not "done" when QA and the deploy come after), to find what waits for QA and to show the sprint by status.
// Pure: the document and Jira's statuses come in, so it can be tested without either.

const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const same = (s) => fold(s).replace(/[^a-z0-9]/g, ""); // "To Do" = "ToDo" = "to do"
const clean = (s) => String(s ?? "").replace(/\\\|/g, "|").replace(/[*_`]{1,3}/g, "").replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ").trim();
const MAX_STATES = 20;

export const FLOW_TITLE_RE = /\b(flujos?|workflows?)\b|\b(estados|statuses|columnas)\b.*\b(jira|tickets?|tablero|board)\b|\b(jira|tickets?|tablero|board)\b.*\b(estados|statuses|columnas)\b/i;

// What a status is for, from its name. Order matters: "Post Deploy verification" is not a deploy, "Ready for QA" is not in QA.
const KINDS = [
  ["done", /^(done|hech[oa]|cerrad[oa]|closed|resolved|resuelt[oa]|terminad[oa]|finalizad[oa]|completad[oa]|verificad[oa]|verified)$/],
  ["verify", /post.?deploy|verif|smoke|comprobar en prod/],
  ["ready", /\b(ready|list[oa]|para|pendiente|waiting|awaiting|to|por)\b.{0,12}\b(qa|uat|test|testing|probar|pruebas)\b/],
  ["deploy", /deploy|desplieg|desplegar|release|produccion|production/],
  ["review", /review|revision|revisar|\bpr\b|pull request/],
  ["qa", /\b(qa|uat|test|tests|testing|pruebas?|probando|validacion|validation|validating)\b/],
  ["progress", /progress|progreso|en curso|doing|desarrollo|development|\bwip\b/],
  ["todo", /\bto ?do\b|por hacer|backlog|pendiente|^open$|^abiert[oa]$|selected/],
];
export const kindOf = (name) => { const t = fold(name).replace(/[_-]+/g, " ").trim(); return KINDS.find(([, re]) => re.test(t))?.[0] || ""; };
// Statuses between the merge and the end: where a project has one, a merged PR doesn't finish its ticket.
export const AFTER_MERGE = new Set(["ready", "qa", "deploy", "verify"]);

// Who moves it: the panel only when the document says so; Jira (its automations) or a person otherwise.
function byOf(text) {
  const t = fold(text);
  return !t ? "" : /\bpanel\b/.test(t) ? "panel" : /jira|autom|github|\bbot\b/.test(t) ? "jira" : "person";
}

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(clean);
function fromTable(lines) {
  const rows = [];
  for (const l of lines) {
    if (/^\s*\|/.test(l)) rows.push(cells(l));
    else if (rows.length) break; // the first table only
  }
  const data = rows.filter((r) => !r.every((c) => /^:?-*:?$/.test(c)) || r.some((c) => c && !/-/.test(c)));
  if (data.length < 2) return [];
  const head = data[0].map(fold), find = (re) => head.findIndex((h) => re.test(h));
  const titled = /estado|status|columna|column/.test(head[0]) || find(/mueve|significa|meaning|when|cuando|moved/) > 0;
  const by = titled ? find(/mueve|mover|quien|who|moved|moves/) : -1;
  const checks = titled ? find(/comprobar|en cuenta|check|requisit|condici|antes/) : -1;
  let what = titled ? find(/significa|cuando|meaning|when|descri/) : 1;
  if (what < 1) what = [1, 2, 3].find((i) => i !== by && i !== checks) ?? 1;
  return data.slice(titled ? 1 : 0).map((r) => ({ name: r[0], meaning: r[what] || "", who: by > 0 ? r[by] || "" : "", checks: checks > 0 && r[checks] ? [r[checks]] : [] }));
}
const MOVES_RE = /[([]?\s*(?:(?:lo|la)\s+mueve|moved by)\s*:?\s*([^)\].;]+)[)\]]?\.?/i;
function fromList(lines) {
  const out = [];
  let order = [];
  for (const raw of lines) {
    const indent = raw.match(/^\s*/)[0].length, bullet = /^\s*(?:[-*+]|\d+[.)])\s+/.test(raw);
    const l = clean(raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")).replace(/&gt;/g, ">");
    if (!l) continue;
    // "To do > In progress > … > Done": the order in one line.
    const chain = l.split(/\s*(?:>|→|➜|->|=>)\s*/).map((x) => x.trim()).filter(Boolean);
    if (chain.length >= 3 && chain.every((x) => x.length <= 50)) { if (!order.length) order = chain; continue; }
    if (bullet && indent >= 2 && out.length) { out.at(-1).checks.push(l); continue; }
    const m = l.match(/^(.{2,50}?)\s*(?::|—|–|\s-\s|=)\s*(.+)$/);
    if (!m || !(order.some((o) => same(o) === same(m[1])) || kindOf(m[1]))) continue;
    const w = m[2].match(MOVES_RE);
    out.push({ name: m[1].trim(), meaning: m[2].replace(MOVES_RE, "").trim(), who: w ? w[1].trim() : "", checks: [] });
  }
  if (!order.length) return out;
  return order.map((name) => ({ meaning: "", who: "", checks: [], ...out.find((s) => same(s.name) === same(name)), name }));
}

/** The team's workflow from its document's sections ([{ role, title, name, body }]); null when there is none. */
export function parseFlow(skills = []) {
  const found = skills.filter((s) => FLOW_TITLE_RE.test(s.title || "")).sort((a, b) => (a.role !== "all") - (b.role !== "all"));
  for (const s of found) {
    const lines = String(s.body || "").split("\n");
    const seen = new Set();
    const read = (list) => list.filter((x) => x.name && same(x.name) && !seen.has(same(x.name)) && seen.add(same(x.name)))
      .slice(0, MAX_STATES).map((x) => ({ name: x.name.slice(0, 60), kind: kindOf(x.name), meaning: x.meaning.slice(0, 300), who: x.who.slice(0, 60), by: byOf(x.who), checks: x.checks.map((c) => c.slice(0, 300)).slice(0, 10) }));
    let states = read(fromTable(lines));
    if (states.length < 3) { seen.clear(); states = read(fromList(lines)); }
    if (states.filter((x) => x.kind).length >= 3) return { skill: s.name, role: s.role, title: s.title, states };
  }
  return null;
}

/**
 * The workflow over a Jira project's own statuses ([{ id, name, category, en }]), or null when that project works another way:
 * the team's document also reaches someone's side projects, with three columns and no QA. Jira names its own statuses in
 * each person's language ("En curso"); `en` is the untranslated one ("In Progress"), and a step matched by it takes the
 * name Jira shows, the one its tickets and transitions carry.
 */
export function matchFlow(flow, statuses = []) {
  if (!flow?.states?.length) return null;
  const by = new Map(statuses.flatMap((s) => [[same(s.en || ""), s], [same(s.name), s]]));
  const states = flow.states.map((s) => { const j = by.get(same(s.name)); return { ...s, name: j && same(j.name) !== same(s.name) ? j.name : s.name, id: j ? String(j.id) : "", category: j?.category || "" }; });
  const hits = states.filter((s) => s.id).length;
  if (hits < 3 || hits / states.length < 0.6) return null;
  const known = new Set(states.map((s) => same(s.name)));
  return { ...flow, states, missing: states.filter((s) => !s.id).map((s) => s.name), extra: [...new Set(statuses.filter((s) => !known.has(same(s.name))).map((s) => s.name))] };
}
export const stateIndex = (flow, name) => flow.states.findIndex((s) => same(s.name) === same(name));
export const stateOf = (flow, name) => flow?.states[stateIndex(flow, name)] || null;

// Where a ticket goes when someone starts it, and when its PR is merged.
export const startState = (flow) => flow.states.find((s) => s.kind === "progress") || null;
export function mergedState(flow) {
  const from = Math.max(...flow.states.map((s, i) => (["progress", "review"].includes(s.kind) ? i : -1)));
  if (from < 0) return null;
  const after = flow.states.slice(from + 1);
  return after.find((s) => /\bmerge|fusion/.test(fold(s.meaning))) || after[0] || null;
}
// Where a ticket waits while its PR is reviewed ("In code review" before any other review, such as a design one).
export function reviewState(states) {
  const list = states.filter((s) => s.kind === "review");
  return list.find((s) => /\b(code|codigo|pr|pull request)\b/.test(fold(s.name))) || list[0] || null;
}
// The statuses a move forward would jump over.
// The status that follows `from` among `tos` (the ones Jira lets it go to), in `order` (names, first to last). null: none.
export function nextStatus(order, from, tos) {
  const at = (n) => order.findIndex((x) => same(x) === same(n)), a = at(from);
  if (a < 0) return null;
  let best = null, b = Infinity;
  for (const t of tos) { const i = at(t); if (i > a && i < b) [best, b] = [t, i]; }
  return best;
}
export function skipped(flow, from, to) {
  const a = stateIndex(flow, from), b = stateIndex(flow, to);
  return a < 0 || b < 0 ? [] : flow.states.slice(a + 1, Math.max(a + 1, b)).filter((s) => s.id).map((s) => s.name);
}

/**
 * A project's statuses ([{ id, name, category }]) in the order its board shows them: `columns` are the status ids of the
 * board's columns, left to right. One the board leaves out goes after the status the team's workflow puts before it, or
 * else after the ones of its category (to do, in progress, done).
 */
export function statusOrder(statuses, columns = [], flow = null) {
  const out = [], rank = { new: 0, indeterminate: 1, done: 2 }, byId = new Map(statuses.map((s) => [String(s.id), s]));
  const add = (s, at) => { if (s && !out.includes(s)) out.splice(at, 0, s); };
  for (const id of columns) add(byId.get(String(id)), out.length);
  let prev = null;
  for (const f of flow?.states || []) {
    const s = byId.get(f.id);
    if (!s) continue;
    add(s, prev ? out.indexOf(prev) + 1 : 0);
    prev = s;
  }
  for (const s of statuses) add(s, out.findLastIndex((x) => (rank[x.category] ?? 0) <= (rank[s.category] ?? 0)) + 1);
  return out.map((s) => s.name);
}

// What the page shows of each step: besides the document's own words, what the panel does there.
export function flowSteps(flow) {
  const start = startState(flow), review = reviewState(flow.states), merged = mergedState(flow);
  return flow.states.map((s) => ({
    name: s.name, kind: s.kind, meaning: s.meaning, who: s.who, by: s.by, checks: s.checks, category: s.category || "", inJira: !!s.id,
    panel: s === start ? "start" : s === merged ? (s.by === "panel" ? "merge" : "merge-jira") : s === review && s.by === "panel" ? "review" : "",
  }));
}

// ---------- how the team tests a ticket, and where it goes then ----------
// From the QA section of the team document: its bullets are the steps, and two of them say where the ticket goes
// ("OK → Ready for Deployment", "error? -> pasar a To Do").
const QA_TITLE_RE = /\bqa\b|\bprob(ar|amos|ando)\b|\bprueb|\btest/;
const FAIL_RE = /^(error(es)?|ko|mal|fall[aoe]s?|fail(s|ed|ure)?|bugs?|rechazad[oa]|rejected|(no|not) (ok|pasa|funciona|va|esta)|(va|sale|esta) mal|algo falla|it fails|hay (un |algun )?(error(es)?|fallos?|bugs?)|con (errores|fallos))\b/;
const OK_RE = /^(ok|okay|bien|correcto|pasa|pass(es|ed)?|funciona|works|it works|aprobado|approved|todo (ok|bien|correcto|pasa|funciona)|(va|sale|esta) (todo )?(ok|bien)|sin (errores|fallos))\b/;
const MOVE = "(?:(?:se|lo|la)\\s+)?(?:pasar?(?:lo|la)?|mover(?:lo|la)?|mueve|devolver(?:lo|la)?|volver|vuelve|move(?:\\s+it)?|send(?:\\s+it)?|goes|back)\\s+(?:back\\s+)?(?:al?|to)\\s+(?:estado\\s+|status\\s+)?";
const OUTCOME_RE = new RegExp(`^(.{1,40}?)\\s*([?:,|]|→|➜|[-=]+>|>|\\s[—–-]\\s|(?=\\b${MOVE}))([\\s?:,|→➜>=–—-]*)(.+)$`, "i");
const MOVE_RE = new RegExp(`^${MOVE}`, "i");
function outcome(line) {
  const m = line.replace(/^[^\p{L}\p{N}]+/u, "").match(OUTCOME_RE);
  if (!m) return null;
  const head = fold(m[1]).replace(/^(si|if|cuando|when)\s+/, "").replace(/^(it|todo) (?=pass|fail|pasa|funciona|va)/, "").trim(), rest = m[4].trim();
  const result = FAIL_RE.test(head) ? "fail" : OK_RE.test(head) ? "ok" : "";
  const to = rest.replace(MOVE_RE, "").replace(/^["'«“]+/, "").trim().slice(0, 120);
  // "Fallos: cómo se reportan" is a step: where the ticket goes takes an arrow, a verb or something like a status.
  return result && to && (/[→➜>]/.test(m[2] + m[3]) || to !== rest || kindOf(to)) ? { result, to } : null;
}

/**
 * How the team tests, from its document's sections: { title, body, steps: [text], ok, fail } (`ok` and `fail`: where the
 * ticket goes, as written), or null when nothing there is about QA. Without bullets, the steps are the QA section's other skills.
 */
export function parseQaPlan(skills = []) {
  const about = skills.filter((s) => !FLOW_TITLE_RE.test(s.title || "") && (s.role === "qa" || (s.role === "all" && QA_TITLE_RE.test(fold(s.title)))))
    .sort((a, b) => (b.role === "qa") - (a.role === "qa"));
  const read = about.map((s) => {
    const plan = { title: s.title, body: String(s.body || ""), steps: [], ok: "", fail: "" };
    for (const raw of plan.body.split("\n")) {
      const bullet = /^\s{0,1}(?:[-*+]|\d+[.)])\s+/.test(raw);
      const l = clean(raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "").replace(/^\s*\||\|\s*$/g, "")).replace(/&gt;/g, ">");
      const o = l && outcome(l);
      if (o) plan[o.result] ||= o.to;
      else if (bullet && l && plan.steps.length < 10) plan.steps.push(l.slice(0, 160));
    }
    return plan;
  });
  const plan = read.find((p) => p.ok || p.fail) || read.find((p) => p.steps.length && QA_TITLE_RE.test(fold(p.title))) || read[0];
  if (!plan) return null;
  if (!plan.steps.length) plan.steps = about.filter((s) => s.role === "qa" && s.title !== plan.title).map((s) => s.title).slice(0, 10);
  return plan;
}
/** The status a text starts with ("To Do y avisar al dev" → "To Do"), or "". The longest one wins. */
export const statusIn = (text, names) => [...names].sort((a, b) => b.length - a.length).find((n) => same(n) && same(text).startsWith(same(n))) || "";
/** Without an "OK → …" in the document: the workflow's status after QA. */
export function testedState(flow) {
  const at = flow.states.findLastIndex((s) => s.kind === "qa");
  return at < 0 ? null : flow.states.slice(at + 1).find((s) => s.id) || null;
}
