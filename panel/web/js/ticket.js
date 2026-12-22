// ---------- one ticket open on the team's path: what comes next, its PRs and what the team asks in its step (package G) ----------
// The ticket and its task are two pages, each whole: "Go to the task" here, "Back to Jira" there (task-ticket.js). renderTicket() is
// called on every repaint, so it only draws when something is different, and what is being written is never lost.
let ticketNow = null; // { project, key, ticket, data, box } of the one on screen
let tkFocus = false, tkMoving = "", tkBackTo = ""; // the focus view, the ticket whose status is being changed, the link to come back to
const tkAll = new Set(); // the tickets with every step of the path in sight
const tkNodes = new Map(); // what keeps its text through a redraw: "ask:KEY", "move:KEY", "norms:project"

// No ticket on screen.
function closeTicket() {
  if (!ticketNow) return;
  ticketNow = actsView = null; tkcShut(); delete document.body.dataset.focus;
}

// ---- what the panel can tell of a norm ----
// Only checks that say nothing but "these pass" can be proved, and only with the task's own checks. Anything else is for a person.
const TK_NEEDS = [ // what the norm says, what the check is called (null: one of screenshots), and its name
  [/^(tests?|e2e)$/, /\btests?\b|e2e|vitest|jest|playwright/i, "ticket.need_tests"],
  [/^(builds?|compila|compile[sn]?)$/, /build|compil|\btsc\b/i, "ticket.need_build"],
  [/^(capturas?|screenshots?)$/, null, "ticket.need_shots"]];
const TK_PASS = /^(verde|verdes|pasan?|pasad[oa]s|green|pass|passes|passing|passed)$/;
const TK_FILLER = /^(y|e|en|los?|las?|el|todos?|todas?|and|the|all|in|are|is|ci|con|with|de|of)$/;
function tkNeeds(check) {
  const words = String(check).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().match(/[\p{L}\d]+/gu) || [], out = new Set();
  let pass = false;
  for (const w of words) {
    const n = TK_NEEDS.find(([re]) => re.test(w));
    if (n) out.add(n); else if (TK_PASS.test(w)) pass = true; else if (!TK_FILLER.test(w)) return [];
  }
  return pass ? [...out] : [];
}
// items: the task's checks or the project's. state: "person" (nobody but a person can tell), or what the checks say.
function tkProof(check, items = []) {
  const needs = tkNeeds(check), by = new Set(), missing = [];
  if (!needs.length) return { state: "person", by: [], missing };
  for (const [, re, name] of needs) {
    const own = items.filter((i) => i.state !== "skip" && (!re ? i.kind === "screens" || i.kind === "design" : i.kind === "command" && re.test(`${i.name} ${i.run || ""}`)));
    if (own.length) own.forEach((i) => by.add(i)); else missing.push(L(name));
  }
  const all = [...by], names = all.map((i) => i.name);
  if (all.some((i) => i.state === "fail")) return { state: "fail", by: all.filter((i) => i.state === "fail").map((i) => i.name), missing };
  if (missing.length) return { state: "person", by: names, missing };
  return { state: all.every((i) => i.state === "pass") ? "pass" : "todo", by: names, missing };
}

// What Claude gets in this project, from the same place as the Contexto tab.
function tkInfo(project) {
  const c = cxInfo.get(project);
  if (!c || (!c.busy && Date.now() - c.at > 60_000)) loadCtxTab(project).then(renderPages);
  return c?.d || null;
}
// Redraws only when `sig` changes; the focus and what was written stay where they were.
function tkDraw(box, sig, make) {
  if (box.dataset.sig === sig && box.firstChild) return false;
  box.dataset.sig = sig;
  const at = box.contains(document.activeElement) ? document.activeElement : null, k = at?.dataset.k;
  const keep = tkAnchor(box);
  box.replaceChildren(...make());
  if (at?.isConnected) at.focus({ preventScroll: true });
  else if (k) box.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
  keep();
  return true;
}
// Everything is drawn anew, so the browser loses what it kept in sight: what is on screen stays where it was when something above
// it (the PRs, the description) comes or changes size. Held by the first thing with a data-k at the top of what is seen.
function tkAnchor(box) {
  let sc = box.parentElement;
  while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
  sc ||= document.scrollingElement;
  if (!sc?.scrollTop) return () => {};
  const top = sc === document.scrollingElement ? 0 : sc.getBoundingClientRect().top, seen = new Set(), twice = new Set();
  const all = [...box.querySelectorAll("[data-k]")];
  for (const n of all) (seen.has(n.dataset.k) ? twice : seen).add(n.dataset.k);
  const a = all.find((n) => !twice.has(n.dataset.k) && n.getClientRects().length && n.getBoundingClientRect().top >= top);
  if (!a) return () => {};
  const k = a.dataset.k, was = a.getBoundingClientRect().top;
  return () => { const b = box.querySelector(`[data-k="${CSS.escape(k)}"]`); if (b?.getClientRects().length) sc.scrollTop += b.getBoundingClientRect().top - was; };
}
function tkButton(k, cls, icon, label, fn) {
  const b = el("button", cls); b.type = "button"; b.dataset.k = k;
  if (icon) b.append(oct(icon));
  b.append(el("span", null, label)); b.onclick = () => fn(b);
  return b;
}
// A box to write, with its button. It is made once and kept until it is sent.
function tkForm(id, label, place, send, run) {
  if (tkNodes.has(id)) return tkNodes.get(id);
  const f = el("form", "tk-form"), t = el("textarea", "input"), b = el("button", "btn", send);
  t.rows = 2; t.placeholder = place; t.setAttribute("aria-label", label); t.dataset.k = "text:" + id; b.disabled = true;
  t.oninput = () => { b.disabled = !t.value.trim(); };
  t.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); f.requestSubmit(); } };
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!t.value.trim() || b.disabled) return;
    b.disabled = t.disabled = true;
    const ok = await run(t.value.trim());
    b.disabled = t.disabled = false;
    if (ok) tkNodes.delete(id);
  };
  f.append(t, b); tkNodes.set(id, f);
  return f;
}

// The tasks that work on it, the last used first.
const tkTasks = (project, key) => state.chats.filter((c) => c.project === project && !c.archived && jiraKeyOf(c) === key).sort((a, b) => b.updated - a.updated);
// With none open, the last archived one that worked on it: the ticket still says so and opens its conversation.
const tkArchived = (project, key) => (state.archivedLinks || []).filter((c) => c.project === project && c.jiraKey === key).sort((a, b) => b.updated - a.updated)[0] || null;

function renderTicket(box, ticket, data) {
  if (!ticket) { closeTicket(); tkDraw(box, "none", () => [el("p", "tk-none", L("ticket.none_open"))]); return; }
  const project = data.project;
  if (ticketNow && (ticketNow.key !== ticket.key || ticketNow.project !== project)) closeTicket();
  ticketNow = Object.assign(ticketNow || { project, key: ticket.key }, { ticket, data, box });
  if (tkFocus) document.body.dataset.focus = "1"; else delete document.body.dataset.focus;
  const tasks = tkTasks(project, ticket.key), id = tasks[0]?.id || ticket.chatId || "";
  if (!flowMem.has(project)) loadFlow(project).then(renderPages, () => {});
  const info = tkInfo(project), quality = tasks[0]?.quality?.items || [];
  const v = { project, ticket, data, info, id, doc: flowMem.get(project)?.data?.doc || null, quality: quality.map(({ name, kind, run, state: s }) => ({ name, kind, run, state: s })),
    tasks: tasks.map((c) => ({ id: c.id, title: c.title, status: c.status, qa: !!c.qa || / · QA · /.test(c.title || "") })),
    archived: tasks.length ? "" : tkArchived(project, ticket.key)?.id || "", review: tkReviewOf(tasks) };
  const sig = JSON.stringify([v.ticket, data.states, data.mine, data.flow, data.error, info?.docs?.length, info?.skills?.length, info?.hasDoc, info?.instructions?.length, id, v.doc, v.quality, v.tasks, v.archived, v.review, deptReviewOf(project), tkReviewOpen.get(ticket.key),
    tkPrMem.get(`${project}|${ticket.key}`)?.t || 0, tkDescMem.get(`${project}|${ticket.key}`)?.t || 0,
    // The Definition of Done: open or not, and when it came (ticket-dod.js), so it shows once it arrives.
    tkDodOpen.has(ticket.key), tkDodData.get(ticket.key)?.t || 0, !!tkDodData.get(ticket.key)?.loading, tkRecordOpen.has(ticket.key), !!cxInfo.get(project)?.error, tkFocus, tkMoving, tkAsking, tkAll.has(ticket.key), tkFactsAll, tkNormsOpen.get(ticket.key), keys.acts?.[0], tkPrBusy, tkDescMore.has(ticket.key), state.role, data.tickets.map((t) => t.key).join()]);
  box.classList.add("tk"); actsView = v;
  if (tkDraw(box, sig, () => tkView(v)) && tkBackTo) { const b = box.querySelector(`[data-k="${CSS.escape(tkBackTo)}"]`); tkBackTo = ""; for (let d = b?.closest("details"); d; d = d.parentElement.closest("details")) d.open = true; b?.focus(); b?.scrollIntoView({ block: "center" }); }
  tkcSync();
}

function tkView(v) {
  const { project, ticket, data } = v, at = data.states.findIndex((s) => flowKey(s.name) === flowKey(ticket.status));
  const head = el("header", "tk-head"), where = el("div", "tk-where"), key = state.jiraSite ? extLink(`https://${state.jiraSite}/browse/${ticket.key}`, ticket.key) : el("span", null, ticket.key);
  where.append(pjIcon(project), el("span", "tk-project", project), key);
  const line = el("div", "tk-line"); line.append(tkTrail(data.states, at, ticket), tkFactsRow(ticket));
  head.append(where, el("h2", null, ticket.summary), line);
  const pm = state.role === "pm", s = data.states[at] || { name: ticket.status, meaning: "", checks: [], unknown: data.states.length > 0 };
  return [tkFocus && tkPager(v), head, tkDesc(v), tkBar(v), tkMoving === ticket.key && tkMove(v, s, tkFacts(v).issue), tkAsking === ticket.key && !v.tasks.length && tkAsk(v),
    !pm && tkPrBox(v), v.review && tkReview(v), // Product reads it too: its questions are often for them
    ...tkNorms(v, s), tkSteps(v, at)].filter(Boolean);
}
// What it is: whose and for how long, in sight; the type, the epic and the rest, behind "See more" (remembered for every ticket).
let tkFactsAll = localStorage.getItem("panelTkFacts") === "1";
function tkFactsRow(ticket) {
  const facts = el("p", "tk-facts"), epic = ticket.epic && (ticket.epic.name || ticket.epic.summary || ticket.epic.key || ticket.epic);
  const list = [["who", "person", ticket.assignee || L("common.unassigned")],
    ["days", "clock", ticket.days > 0 && L(ticket.days === 1 ? "ticket.day_short" : "ticket.days_short", { n: ticket.days }), ticket.days > 0 && L(ticket.days === 1 ? "ticket.day_here" : "ticket.days_here", { n: ticket.days })]];
  const more = [["type", "issue-opened", ticket.type], ["prio", "pulse", ticket.priority, ticket.priority && L("ticket.priority", { p: ticket.priority })],
    ["points", "graph", ticket.points != null && L(ticket.points === 1 ? "ticket.point" : "ticket.points", { n: ticket.points })], ["epic", "zap", epic, epic && L("ticket.epic", { e: epic })]].filter((x) => typeof x[2] === "string" && x[2]);
  for (const [k, icon, text, title] of [...list, ...(tkFactsAll ? more : [])]) if (typeof text === "string" && text) { const f = el("span", k); f.title = title || text; f.append(oct(icon), el("span", null, text)); facts.append(f); }
  if (more.length) {
    const b = tkButton("facts", "tk-link", "", L(tkFactsAll ? "ticket.facts_less" : "ticket.facts_more"), () => { tkFactsAll = !tkFactsAll; localStorage.setItem("panelTkFacts", tkFactsAll ? "1" : "0"); renderPages(); });
    b.setAttribute("aria-expanded", String(tkFactsAll)); facts.append(b);
  }
  return facts;
}
// What the ticket asks, as Jira has it: its first lines, and "Read more". Read on its own, not with the PRs.
const tkDescMore = new Set(); // tickets whose long description you unfolded
// About how many lines it takes (80 characters a line): over 3, it is cut. A picture or a table counts as several.
const tkDescLong = (md) => md.split("\n").reduce((n, l) => n + (/^\s*(!\[|\|)/.test(l) ? 3 : Math.max(1, Math.ceil(l.length / 80))), 0) > 3;
function tkDesc({ project, ticket }) {
  const r = tkDescData(project, ticket.key), d = el("section", "tk-about"), body = el("div", "tk-about-body");
  d.setAttribute("aria-label", L("common.description")); d.append(body);
  if (!r) { d.setAttribute("aria-busy", "true"); body.append(el("span", "cm-sr", L("common.loading")), tkSkel("", [92, 96, 58])); return d; }
  if (!r.description) { body.append(el("p", "tk-quiet", L(r.error ? "ticket.desc_error" : "ticket.no_description"))); return d; }
  body.append(renderMarkdown(r.description));
  // Told from its text, not measured, so the button is there from the start.
  if (tkDescLong(r.description)) {
    const open = tkDescMore.has(ticket.key), more = tkButton("desc-more", "tk-link tk-desc-more", "chevron-down", L(open ? "ticket.desc_less" : "ticket.desc_more"), () => {
      if (!tkDescMore.delete(ticket.key)) tkDescMore.add(ticket.key);
      renderPages();
    });
    more.setAttribute("aria-expanded", String(open)); body.classList.toggle("clamped", !open); d.append(more);
  }
  return d;
}
// In the focus view there is no list: from one of mine to the next.
function tkPager({ project, ticket, data }) {
  const mine = data.tickets.filter((t) => data.mine.includes(t.status)), list = mine.some((t) => t.key === ticket.key) ? mine : data.tickets;
  const i = list.findIndex((t) => t.key === ticket.key), bar = el("nav", "tk-pager"), go = (n) => () => goCamino({ project, ticket: list[n].key });
  bar.setAttribute("aria-label", L("ticket.pager"));
  const prev = tkButton("prev", "btn sm", "", L("quality.previous_label"), go(i - 1)), next = tkButton("next-one", "btn sm", "", L("common.next"), go(i + 1));
  prev.disabled = i <= 0; next.disabled = i >= list.length - 1;
  bar.append(el("span", "num", L("ticket.n_of_m", { n: i + 1, m: list.length })), prev, next, tkButton("focus", "btn sm", "screen-normal", L("ticket.focus_off"), () => { tkFocus = false; renderPages(); }));
  return bar;
}
// Where it is on the path. Pressed, every step with what the team asks in it.
function tkTrail(states, at, ticket) {
  const all = tkAll.has(ticket.key), row = el(states.length ? "button" : "div", "tk-trail"), bars = el("span", "tk-bars"); bars.setAttribute("aria-hidden", "true");
  states.forEach((s, i) => bars.append(el("i", at < 0 ? "" : i < at ? "was" : i === at ? "on" : "")));
  row.append(bars, el("b", null, ticket.status));
  if (at >= 0) row.append(el("span", "tk-count num", L("ticket.step_n_of_m", { n: at + 1, m: states.length })));
  if (!states.length) return row;
  row.type = "button"; row.dataset.k = "trail"; row.setAttribute("aria-expanded", String(all)); row.title = L(all ? "ticket.steps_hide" : "ticket.steps_show"); row.append(oct("chevron-down"));
  row.onclick = () => { if (!tkAll.delete(ticket.key)) tkAll.add(ticket.key); renderPages(); if (tkAll.has(ticket.key)) ticketNow?.box.querySelector(".tk-steps")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); };
  return row;
}
// What Claude has in this ticket's tasks, each thing with its detail in «Contexto y normas».
function tkKnows({ project, ticket, info, data }) {
  // Still on its way: its row, empty, so the steps below stay where they are. If it could not be read, nothing.
  if (!info) { if (cxInfo.get(project)?.error) return null; const b = el("div", "tk-knows"); b.setAttribute("aria-busy", "true"); b.append(tkSkel("", [55, 30])); return b; }
  const list = (x) => (Array.isArray(x) ? x : []), box = el("div", "tk-knows"), skills = list(info.skills).filter((s) => s.team).length, files = list(info.instructions).filter((f) => f.exists).length;
  const go = (k, icon, label) => tkButton("knows:" + k, "tk-link", icon, label, () => tkToNorm({ project, part: k, key: ticket.key, from: "knows:" + k }));
  const items = [info.hasDoc && go("docs", "file", L("ticket.knows_doc", { p: project })), skills && go("skills", "light-bulb", L(skills === 1 ? "ticket.knows_skill" : "ticket.knows_skills", { n: skills })),
    files && go("files", "repo", files === 1 ? "CLAUDE.md" : L("ticket.knows_files", { n: files }))].filter(Boolean);
  if (items.length) box.append(el("span", null, L("ticket.claude_works_with")), ...items);
  else box.append(el("span", null, L("ticket.knows_nothing")), go("docs", "file", L("ticket.see_context")));
  return box;
}
function tkToNorm({ project, state: s = "", i = 0, part = "", key = "", from = "" }) { tkNorm = { project, state: s, i, part, key, from, fresh: true, only: cm.project }; goCamino({ tab: "normas", project }); }

// The steps, when asked for. If not, only one it already went through that fails now.
function tkSteps(v, at) {
  const { ticket, data } = v, all = tkAll.has(ticket.key), fails = (s) => s.checks?.some((c) => tkProof(c, v.quality).state === "fail");
  const when = (i) => (at < 0 ? "next" : i < at ? "was" : i === at ? "on" : "next"), list = data.states.map((s, i) => [s, when(i)]).filter(([s, w]) => all || (w === "was" && fails(s)));
  if (!list.length) return null;
  const ol = el("ol", "tk-steps"); ol.append(...list.map(([s, w]) => tkStep(v, s, w)));
  return ol;
}
// What the step it is in asks for, what Claude starts with and the Definition of Done, folded: open by itself while a norm fails.
const tkNormsOpen = new Map(); // KEY -> open, once you toggled it
function tkNorms(v, s) {
  const { ticket, data } = v, out = [], list = s.checks || [], states = list.map((c) => tkProof(c, v.quality).state), bad = states.filter((x) => x === "fail").length;
  if (!data.states.length) out.push(el("p", "tk-quiet tk-note", L(data.error ? "ticket.no_path_error" : "ticket.no_path")));
  else if (s.unknown) out.push(el("p", "tk-quiet tk-note", L("ticket.status_unknown", { s: ticket.status })));
  const d = el("details", "tk-desc tk-norms-of"), sum = el("summary"), body = el("div", "tk-norms-body");
  sum.dataset.k = "norms"; sum.append(oct("chevron-right", "tk-talk-chev"), oct("checklist"), el("span", null, L("ticket.norms_of")));
  if (bad) sum.append(el("span", "pvtag danger", L(bad === 1 ? "ticket.norm_fails_1" : "ticket.norm_fails_n", { n: bad }))); else if (list.length) sum.append(el("span", "counter num", String(list.length)));
  if (s.meaning) body.append(el("p", "tk-mean", s.meaning));
  if (list.length) body.append(tkChecks(v, s, "on"), el("p", "tk-foot", L("ticket.norms_warn"))); else if (data.states.length && !s.unknown) body.append(el("p", "tk-quiet", L("ticket.no_norms")));
  if (state.role !== "pm" && ["ready", "qa", "deploy", "verify", "done"].includes(s.kind)) body.append(tkDod(v));
  const knows = tkKnows(v); if (knows) body.append(knows);
  d.open = tkNormsOpen.get(ticket.key) ?? bad > 0; d.append(sum, body);
  // Only what you do counts: opened by itself, it closes by itself once nothing fails.
  sum.addEventListener("click", () => tkNormsOpen.set(ticket.key, !d.open));
  out.push(d);
  return out;
}
function tkStep(v, s, when) {
  const li = el("li", "tk-step " + when), mark = el("span", "tk-mark"), body = el("div", "tk-body"), h = el("h3", null, s.name);
  if (when === "on") li.setAttribute("aria-current", "step");
  if (when === "was") h.append(el("small", null, L("ticket.passed")));
  body.append(h);
  if (when === "on") h.append(el("small", null, L("ticket.now_here")));
  if (s.checks?.length) body.append(tkChecks(v, s, when));
  li.append(mark, body);
  return li;
}
const TK_ICON = { pass: "check-circle-fill", fail: "x-circle-fill", todo: "clock", person: "person" };
function tkChecks(v, s, when) {
  const ul = el("ul", "tk-checks");
  s.checks.forEach((c, i) => {
    const li = el("li"), mid = el("div"), k = `norm:${flowKey(s.name)}:${i}`, link = tkButton(k, "tk-link tk-norm", "file", L("ticket.see_norm"), () => tkToNorm({ project: v.project, state: s.name, i, key: v.ticket.key, from: k }));
    link.setAttribute("aria-label", L("ticket.see_norm_c", { c }));
    mid.append(el("span", null, c));
    // A step still to come has nothing to prove yet.
    const p = when === "next" ? null : tkProof(c, v.quality);
    if (p) { li.classList.add(p.state); mid.append(el("small", null, tkProofText(p))); }
    li.append(p ? oct(TK_ICON[p.state]) : el("span", "tk-dot"), mid, link);
    ul.append(li);
  });
  return ul;
}
const tkNames = (list) => new Intl.ListFormat(LANG, { type: "conjunction" }).format(list);
function tkProofText(p) {
  if (p.state === "pass") return L("ticket.proved", { x: tkNames(p.by) });
  if (p.state === "fail") return L("ticket.proved_fail", { x: tkNames(p.by) });
  if (p.state === "todo") return L("ticket.proved_todo", { x: tkNames(p.by) });
  return p.missing.length ? L("ticket.person_missing", { x: tkNames(p.missing) }) : L("ticket.person");
}

// ---- what is done from the menu, on the page ----
function tkAsk({ project, ticket }) {
  const url = ticket.url || (state.jiraSite ? `https://${state.jiraSite}/browse/${ticket.key}` : ""), box = el("div", "tk-ask");
  box.append(tkForm("ask:" + ticket.key, L("ticket.ask_label", { k: ticket.key }), L("ticket.ask_place"), L("ticket.ask_send"), async (text) => {
    const id = await startIn(project, `${text}\n\n${L("ticket.ask_about", { k: ticket.key, s: ticket.summary })} ${url}`.trim(), { title: `${ticket.key} · ${ticket.summary}`.slice(0, 80) });
    if (id) tkAsking = "";
    return id;
  }), tkCancel(() => { tkAsking = ""; }));
  return box;
}
function tkCancel(fn) { return tkButton("cancel", "tk-link tk-cancel", "", L("common.cancel"), () => { fn(); renderPages(); ticketNow?.box.querySelector('[data-k="acts"]')?.focus({ preventScroll: true }); }); }
// In a folder with several repos, where Claude works: the one with the ticket's PR, or the whole folder.
const tkRepos = new Map(); // project|KEY -> repo
function tkRepo({ project, ticket }, repos) {
  const id = project + "|" + ticket.key, sel = el("select", "input"), names = repos.filter((r) => !r.worktreeOf).map((r) => r.name), pr = ticket.pr?.repo?.split("/").pop();
  sel.dataset.k = "repo"; sel.setAttribute("aria-label", L("ticket.where_works"));
  sel.append(new Option(L("ticket.whole_project"), ""), ...names.map((n) => new Option(n, n)));
  sel.value = tkRepos.get(id) ?? (names.includes(pr) ? pr : ""); tkRepos.set(id, sel.value);
  sel.onchange = () => tkRepos.set(id, sel.value);
  return sel;
}
// The Jira tab's own ways to start: they work on the project that is open, so it is, while they run.
async function tkGive(fn, issue, btn) {
  const { project } = ticketNow, was = projView;
  if (!current) projView = project;
  ghRepoName = tkRepos.get(project + "|" + issue.key) || "";
  try { await loadFlow(project).catch(() => {}); await fn(issue, btn); }
  finally { if (!current && projView === project) projView = was; refreshCamino(true); }
}
// Its other statuses, with what the step still needs in sight. Nothing here stops the move.
function tkMove(v, s, issue) {
  const id = "move:" + issue.key, left = (s.checks || []).filter((c) => tkProof(c, v.quality).state !== "pass"), box = el("div", "tk-move");
  if (left.length) box.append(el("p", "tk-left", L("ticket.before_moving", { x: left.join(" · ") })));
  if (!tkNodes.has(id)) { const slot = el("div", "jmoves"); tkNodes.set(id, slot); issueMoves(issue, slot, () => { tkMoving = ""; tkNodes.delete(id); refreshCamino(true); }); }
  box.append(tkNodes.get(id), tkCancel(() => { tkMoving = ""; tkNodes.delete(id); }));
  return box;
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !tkFocus || !ticketNow || e.defaultPrevented || document.querySelector("dialog[open]") || e.target.closest?.("input, textarea, select")) return;
  tkFocus = false; renderPages();
});

// ---------- "¿Estarían de acuerdo los departamentos?" on the ticket ----------
// The departments' review of its task's open PRs (server/dept-review.mjs), the same as under the task's PRs (delivery.js):
// open by itself while a department has doubts, until you fold it.
const tkReviewOpen = new Map(); // KEY -> open, once you toggled it
function tkReviewOf(tasks) {
  const c = tasks.find((x) => !x.qa && x.delivery?.prs?.some((p) => p.state === "open" || p.state === "draft") && x.delivery?.ticket && !x.delivery.ticket.plan?.qa);
  return c && (reviewOn(deptReviewOf(c.project).mode) || c.delivery.review) ? { id: c.id, project: c.project, review: c.delivery.review || null } : null;
}
function tkReview({ ticket, review: { id, project, review: r } }) {
  const d = el("details", "tk-desc tk-review"), s = el("summary"), doubts = (r?.depts || []).filter((x) => x.verdict !== "ok").length, tag = rvTag(r);
  s.dataset.k = "review"; s.append(oct("chevron-right", "tk-talk-chev"), oct("shield-check"), el("span", null, L("review.title")));
  if (tag) s.append(tag);
  d.open = tkReviewOpen.get(ticket.key) ?? (doubts > 0 || r?.state === "running");
  d.append(s);
  d.addEventListener("toggle", () => tkReviewOpen.set(ticket.key, d.open));
  const body = el("div", "tk-desc-body rvbox");
  body.append(...reviewRows(r, dvRow, dvText, { id, key: ticket.key, project, bare: true }));
  d.append(body);
  return d;
}
