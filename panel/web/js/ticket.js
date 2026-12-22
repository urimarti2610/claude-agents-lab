// ---------- one ticket open on the team's path: its steps, what the team asks in each one and its conversation (package G) ----------
// The conversation is #main, the only one there is: with a task, it shows beside the steps (ticket.css). renderTicket() is called
// on every repaint, so it only draws when something is different, and what is being written is never lost.
let ticketNow = null; // { project, key, ticket, data, box, hash, talk, failed } of the one on screen
let tkOpening = "";   // the task being opened for it
let tkAt = null;      // what had the focus just before openChat() takes it
let tkFocus = false, tkMoving = "", tkBackTo = ""; // the focus view, the ticket whose status is being changed, the link to come back to
const tkPast = new Set(); // the tickets whose past steps are unfolded
const tkNodes = new Map(); // what keeps its text through a redraw: "ask:KEY", "move:KEY", "norms:project"
const tkWide = matchMedia("(min-width: 1181px)");
tkWide.addEventListener("change", () => renderPages());
// Beside the ticket when there is room, unless it was hidden (remembered for every ticket). Hidden, its task is not open at all,
// as on a phone: what it asks counts and notifies like any other's.
const tkBeside = () => tkWide.matches && pref("panelTalk", "1");
const tkKeepTalk = (on) => { if (tkWide.matches) localStorage.setItem("panelTalk", on ? "1" : "0"); };
function tkHideTalk() {
  tkKeepTalk(false); if (!ticketNow) return;
  ticketNow.talk = false; ticketNow.want = "";
  if (ticketHolds()) { leaveTask(); renderSide(); }
  tkShowTalk(); renderPages(); ticketNow.box.querySelector('[data-k="show"]')?.focus({ preventScroll: true });
}
$("#talkHide").onclick = tkHideTalk;

const ticketHolds = () => pageNow.name === "camino" && !!ticketNow && current?.project === ticketNow.project && jiraKeyOf(current) === ticketNow.key;
// openChat() asks before changing the page: true when what it opened stays on the path.
function ticketStays() {
  if (pageNow.name !== "camino" || !ticketNow) return false;
  const own = ticketHolds();
  if (!own && tkOpening !== current?.id) return false;
  history.replaceState(null, "", ticketNow.hash); // openChat() had put the task's
  tkAt = document.activeElement;
  if (!own) return true; // the ticket changed meanwhile: tkTalk() lets go of it
  if (!tkOpening) { ticketNow.talk = true; tkKeepTalk(true); } // given to Claude from here: on a phone, its conversation comes first
  tkShowTalk();
  return true;
}
// Its column is there from the start when its task is opening beside it, waiting for it: the ticket does not narrow later.
const tkGoing = () => pageNow.name === "camino" && !!ticketNow && tkBeside() && !!tkOpening && ticketNow.want === tkOpening;
function tkShowTalk() {
  const holds = ticketHolds() && (tkBeside() || ticketNow.talk), wait = !holds && tkGoing(), on = holds || wait;
  if (on) document.body.dataset.ticket = "chat"; else delete document.body.dataset.ticket;
  if (wait) document.body.dataset.tkWait = "1"; else delete document.body.dataset.tkWait;
  let bar = $("#tkBack");
  if (!on) return bar?.remove();
  if (!bar) { bar = el("div"); bar.id = "tkBack"; $(".layout").before(bar); }
  const b = el("button", "btn sm"); b.type = "button"; b.append(oct("chevron-right", "tk-flip"), document.createTextNode(L("ticket.back_to", { k: ticketNow.key })));
  b.onclick = () => { ticketNow.talk = false; tkShowTalk(); renderPages(); ticketNow.box.querySelector('[data-k="talk"]')?.focus(); };
  if (bar.dataset.key !== ticketNow.key) { bar.dataset.key = ticketNow.key; bar.replaceChildren(b, el("span", null, ticketNow.ticket.summary)); }
}
// Opens its task beside it. One at a time: if the ticket changes meanwhile, the last one wins.
async function tkTalk(id, talk = false) {
  if (talk) { ticketNow.talk = true; tkKeepTalk(true); }
  if (current?.id === id) return tkShowTalk();
  ticketNow.want = id;
  if (tkOpening) return;
  let last = "";
  while (ticketNow?.want && ticketNow.want !== current?.id) {
    last = tkOpening = ticketNow.want;
    try { await openChat(last); } finally { tkOpening = ""; }
    if (current?.id !== last) { if (ticketNow) { ticketNow.failed = last; ticketNow.want = ""; } break; }
  }
  if (ticketNow) tkShowTalk(); // its column, kept while it opened: now the conversation, or gone if it could not be opened
  if (pageNow.name !== "camino") return;
  if (last && current?.id === last && !(ticketHolds() && (tkBeside() || ticketNow.talk))) { // another ticket, or hidden while it opened
    leaveTask(); renderSide(); }
  else if (!talk && document.activeElement === $("#text")) tkRefocus(); // picking a ticket from the list keeps the keyboard there
}
function tkRefocus() {
  const at = tkAt, k = at?.dataset?.k; $("#text").blur();
  if (at?.isConnected) at.focus({ preventScroll: true }); else if (k) $("#pageCamino").querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
}
// Its task in the project's page, where the tabs with the checks and GitHub are: beside the ticket there is only the conversation.
function tkWhole(go = (id) => goPage("proyecto", { chat: id })) { const { id } = current; closeTicket(false); return go(id); }
// No ticket on screen. `leave` false: another page is opening its own task, nothing else to let go of.
function closeTicket(leave = true) {
  if (!ticketNow) return;
  const held = ticketHolds();
  ticketNow = null; delete document.body.dataset.ticket; delete document.body.dataset.tkWait; delete document.body.dataset.focus; $("#tkBack")?.remove();
  if (leave !== false && held) leaveTask();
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
  ticketNow = Object.assign(ticketNow || { project, key: ticket.key, hash: "#camino", talk: false }, { ticket, data, box });
  if (location.hash.startsWith("#camino")) ticketNow.hash = location.hash;
  if (tkFocus) document.body.dataset.focus = "1"; else delete document.body.dataset.focus;
  const tasks = tkTasks(project, ticket.key), id = tasks[0]?.id || ticket.chatId || "";
  if (tkBeside() && id && !ticketHolds() && ticketNow.failed !== id) tkTalk(id);
  tkShowTalk();
  if (!flowMem.has(project)) loadFlow(project).then(renderPages, () => {});
  const holds = ticketHolds(), info = tkInfo(project), quality = (holds ? current.quality : tasks[0]?.quality)?.items || [];
  const v = { project, ticket, data, info, holds, id, doc: flowMem.get(project)?.data?.doc || null, quality: quality.map(({ name, kind, run, state: s }) => ({ name, kind, run, state: s })),
    tasks: tasks.map((c) => ({ id: c.id, title: c.title, status: c.status, qa: !!c.qa || / · QA · /.test(c.title || ""), on: current?.id === c.id })),
    archived: tasks.length ? "" : tkArchived(project, ticket.key)?.id || "", review: tkReviewOf(tasks) };
  const sig = JSON.stringify([v.ticket, data.states, data.mine, data.flow, data.error, info?.docs?.length, info?.skills?.length, info?.hasDoc, info?.instructions?.length, holds, id, v.doc, v.quality, v.tasks, v.archived, v.review, deptReviewOf(project), tkReviewOpen.get(ticket.key),
    tkPrMem.get(`${project}|${ticket.key}`)?.t || 0, tkDescMem.get(`${project}|${ticket.key}`)?.t || 0,
    // The Definition of Done: open or not, and when it came (ticket-dod.js), so it shows once it arrives.
    tkDodOpen.has(ticket.key), tkDodData.get(ticket.key)?.t || 0, !!tkDodData.get(ticket.key)?.loading, tkRecordOpen.has(ticket.key), !!cxInfo.get(project)?.error, tkWide.matches, tkBeside(), tkFocus, tkMoving, tkPast.has(ticket.key), tkDescMore.has(ticket.key), state.role, data.tickets.map((t) => t.key).join()]);
  box.classList.add("tk");
  if (tkDraw(box, sig, () => tkView(v)) && tkBackTo) { const b = box.querySelector(`[data-k="${CSS.escape(tkBackTo)}"]`); tkBackTo = ""; b?.focus(); b?.scrollIntoView({ block: "center" }); }
}

function tkView(v) {
  const { project, ticket, data } = v, at = data.states.findIndex((s) => flowKey(s.name) === flowKey(ticket.status));
  const head = el("header", "tk-head"), where = el("div", "tk-where"), focus = tkButton("focus", "btn sm", tkFocus ? "screen-normal" : "screen-full", L(tkFocus ? "ticket.focus_off" : "ticket.focus"), () => { tkFocus = !tkFocus; renderPages(); });
  focus.title = L(tkFocus ? "ticket.focus_off" : "ticket.focus_title");
  const key = state.jiraSite ? extLink(`https://${state.jiraSite}/browse/${ticket.key}`, ticket.key) : el("span", null, ticket.key);
  where.append(pjIcon(project), el("span", "tk-project", project), key);
  // What it is, each with its icon: the short value in sight, the whole sentence on hover.
  const facts = el("p", "tk-facts"), epic = ticket.epic && (ticket.epic.name || ticket.epic.summary || ticket.epic.key || ticket.epic);
  [["type", "issue-opened", ticket.type], ["who", "person", ticket.assignee || L("common.unassigned")], ["epic", "zap", epic, epic && L("ticket.epic", { e: epic })], ["prio", "pulse", ticket.priority, ticket.priority && L("ticket.priority", { p: ticket.priority })],
    ["points", "graph", ticket.points != null && L(ticket.points === 1 ? "ticket.point" : "ticket.points", { n: ticket.points })],
    ["days", "clock", ticket.days > 0 && L(ticket.days === 1 ? "ticket.day_short" : "ticket.days_short", { n: ticket.days }), ticket.days > 0 && L(ticket.days === 1 ? "ticket.day_here" : "ticket.days_here", { n: ticket.days })]]
    .forEach(([k, icon, text, title]) => { if (typeof text === "string" && text) { const f = el("span", k); f.title = title || text; f.append(oct(icon), el("span", null, text)); facts.append(f); } });
  head.append(where, el("h2", null, ticket.summary), tkTrail(data.states, at, ticket.status), facts);
  const show = tkWide.matches && !tkBeside() && tkShow(v), bar = tkFocus ? tkPager(v) : where;
  if (show) bar.append(show);
  // Its task on its own page: the one beside it, else the last one used, archived too.
  const task = (v.tasks.find((t) => t.on) || v.tasks[0])?.id || v.archived || v.id;
  if (task) { const b = tkButton("whole", "btn primary tk-whole", "comment-discussion", L("ticket.open_task"), () => openWhole(task)); b.title = L("ticket.open_task_help"); bar.append(b); }
  bar.append(focus);
  return [tkFocus && bar, head, tkDesc(v), tkKnows(v), tkSteps(v, at)].filter(Boolean);
}
// What the ticket asks, as Jira has it: open unless you folded it (remembered for every ticket). Read on its own, not with the PRs.
let tkDescOpen = localStorage.getItem("panelTkDesc") !== "0";
const tkDescMore = new Set(); // tickets whose long description you unfolded
// About how many lines it takes (80 characters a line): over 6, it is cut. A picture or a table counts as several.
const tkDescLong = (md) => md.split("\n").reduce((n, l) => n + (/^\s*(!\[|\|)/.test(l) ? 3 : Math.max(1, Math.ceil(l.length / 80))), 0) > 6;
function tkDesc({ project, ticket }) {
  const r = tkDescData(project, ticket.key), d = el("details", "tk-desc"), s = el("summary");
  s.dataset.k = "desc"; s.append(oct("chevron-right", "tk-talk-chev"), oct("file"), el("span", null, L("common.description")));
  d.open = tkDescOpen; d.append(s);
  d.addEventListener("toggle", () => { tkDescOpen = d.open; localStorage.setItem("panelTkDesc", d.open ? "1" : "0"); });
  const body = el("div", "tk-desc-body");
  if (!r) { body.setAttribute("aria-busy", "true"); body.append(el("span", "cm-sr", L("common.loading")), tkSkel("tk-skel-desc", [92, 84, 96, 88, 90, 58])); }
  else if (r.description) {
    body.append(renderMarkdown(r.description));
    // A long one shows its first lines, with "Read more": told from its text, not measured, so the button is there from the start.
    if (tkDescLong(r.description)) {
      const open = tkDescMore.has(ticket.key), more = tkButton("desc-more", "tk-link tk-desc-more", "chevron-down", L(open ? "ticket.desc_less" : "ticket.desc_more"), () => {
        if (!tkDescMore.delete(ticket.key)) tkDescMore.add(ticket.key);
        renderPages();
      });
      more.setAttribute("aria-expanded", String(open));
      body.classList.toggle("clamped", !open);
      d.append(body, more);
      return d;
    }
  }
  else body.append(el("p", "tk-quiet", L(r.error ? "ticket.desc_error" : "ticket.no_description")));
  d.append(body);
  return d;
}
// With the conversation hidden, the way back to it, which says when Claude is waiting there.
function tkShow(v) {
  const t = v.tasks.find((x) => x.status === "waiting") || v.tasks[0];
  if (!t && !v.id) return null;
  const asks = t?.status === "waiting", b = tkButton("show", "btn sm tk-show" + (asks ? " asks" : ""), asks ? "alert" : "comment-discussion", L(asks ? "ticket.talk_waits" : "ticket.talk_show"), () => tkTalk(t?.id || v.id, true));
  b.title = L("ticket.talk_show");
  return b;
}
// In the focus view there is no list: from one of mine to the next.
function tkPager({ project, ticket, data }) {
  const mine = data.tickets.filter((t) => data.mine.includes(t.status)), list = mine.some((t) => t.key === ticket.key) ? mine : data.tickets;
  const i = list.findIndex((t) => t.key === ticket.key), bar = el("nav", "tk-pager"), go = (n) => () => goCamino({ project, ticket: list[n].key });
  bar.setAttribute("aria-label", L("ticket.pager"));
  const prev = tkButton("prev", "btn sm", "", L("quality.previous_label"), go(i - 1)), next = tkButton("next", "btn sm", "", L("common.next"), go(i + 1));
  prev.disabled = i <= 0; next.disabled = i >= list.length - 1;
  bar.append(el("span", "num", L("ticket.n_of_m", { n: i + 1, m: list.length })), prev, next);
  return bar;
}
function tkTrail(states, at, status) {
  const row = el("div", "tk-trail"), bars = el("span", "tk-bars"); bars.setAttribute("aria-hidden", "true");
  states.forEach((s, i) => bars.append(el("i", at < 0 ? "" : i < at ? "was" : i === at ? "on" : "")));
  row.append(bars, el("b", null, status));
  if (at >= 0) row.append(el("span", "tk-count num", L("ticket.step_n_of_m", { n: at + 1, m: states.length })));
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

function tkSteps(v, at) {
  const { ticket, data } = v, ol = el("ol", "tk-steps");
  if (at < 0) ol.append(tkStep(v, { name: ticket.status, meaning: "", checks: [], unknown: data.states.length > 0 }, "on"));
  // The steps it already went through, folded when there are several: what matters is the one it is in. One that fails stays in sight.
  const fold = at > 1 && !tkPast.has(ticket.key) && !data.states.slice(0, at).some((s) => s.checks?.some((c) => tkProof(c, v.quality).state === "fail"));
  if (at > 1) {
    const li = el("li", "tk-step was"), b = tkButton("past", "tk-link tk-past", "chevron-down", L(fold ? "ticket.past_show" : "ticket.past_hide", { n: at }), () => { if (!tkPast.delete(ticket.key)) tkPast.add(ticket.key); renderPages(); });
    b.setAttribute("aria-expanded", String(!fold)); li.append(el("span", "tk-mark"), b); ol.append(li);
  }
  data.states.forEach((s, i) => { if (!fold || i >= at) ol.append(tkStep(v, s, at < 0 ? "next" : i < at ? "was" : i === at ? "on" : "next")); });
  if (!data.states.length) return ol;
  const some = el("div"); some.append(ol, el("p", "tk-foot", L("ticket.norms_warn")));
  return some;
}
function tkStep(v, s, when) {
  const li = el("li", "tk-step " + when), mark = el("span", "tk-mark"), body = el("div", "tk-body"), h = el("h3", null, s.name);
  if (when === "on") li.setAttribute("aria-current", "step");
  if (when === "was") h.append(el("small", null, L("ticket.passed")));
  body.append(h);
  if (when === "on") body.append(tkNowBox(v, s));
  else if (s.checks?.length) body.append(tkChecks(v, s, when));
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

// ---- the step it is in ----
function tkNowBox(v, s) {
  const box = el("div", "tk-now"), { ticket, data, project } = v, task = v.tasks.find((t) => t.on) || v.tasks[0], pm = state.role === "pm";
  const path = data.states.length > 0 && !s.unknown, mine = !path || data.mine.some((n) => flowKey(n) === flowKey(ticket.status));
  if (s.meaning) box.append(el("p", "tk-mean", s.meaning));
  if (!data.states.length) { const p = el("p", "tk-quiet", L(data.error ? "ticket.no_path_error" : "ticket.no_path")); box.append(p); }
  else if (s.unknown) box.append(el("p", "tk-quiet", L("ticket.status_unknown", { s: ticket.status })));
  else if (s.checks?.length) box.append(tkChecks(v, s, "on"));
  else { const p = el("p", "tk-quiet", L("ticket.no_norms")); box.append(p); }
  const say = el("p", "tk-say"), acts = el("div", "tk-acts"), qa = ["ready", "qa"].includes(s.kind), main = mine && tkMoving !== ticket.key ? " primary" : "";
  if (task) {
    say.append(oct(STATUS_ICON[task.status] || "check-circle", "st-" + task.status + (task.status === "working" ? " spin" : "")), el("span", null, L({ waiting: "ticket.task_waiting", working: "ticket.task_working" }[task.status] || "ticket.task_idle")));
    if (!tkWide.matches || !v.holds) acts.append(tkButton("talk", "btn" + (task.status === "waiting" ? " primary" : ""), "comment-discussion", L("ticket.see_talk"), () => tkTalk(task.id, true)));
  } else if (v.archived) {
    say.append(oct("archive"), el("span", null, L("ticket.task_archived")));
    acts.append(tkButton("talk", "btn", "comment-discussion", L("ticket.see_talk"), () => tkTalk(v.archived, true)));
  } else if (s.kind !== "done") say.append(oct("person"), el("span", null, L(!path ? "ticket.not_started" : mine ? "ticket.yours" : "ticket.not_yours")));
  if (say.childNodes.length) box.append(say);
  if (!pm) { const prs = tkPrBox(v); if (prs) box.append(prs); }
  if (v.review) box.append(tkReview(v)); // Product reads it too: its questions are often for them
  if (!pm && ["ready", "qa", "deploy", "verify", "done"].includes(s.kind)) box.append(tkDod(v));
  const give = !pm && !task && ["todo", "progress", "review", ""].includes(s.kind || ""), test = !pm && qa && !v.tasks.some((t) => t.qa);
  const issue = { ...ticket, url: ticket.url || (state.jiraSite ? `https://${state.jiraSite}/browse/${ticket.key}` : ""), category: ticket.category || (s.kind === "done" ? "done" : s.kind === "todo" ? "new" : "indeterminate") };
  const repos = state.projects.find((p) => p.name === project && p.workspace)?.repos || [];
  if ((give || test) && repos.length) acts.append(tkRepo(v, repos));
  if (give) acts.append(tkButton("give", "btn" + main, "play", L("common.give_claude"), (b) => tkGive(giveToClaude, issue, b)));
  if (test) acts.append(tkButton("test", "btn" + main, "checklist", L("ticket.test_with_claude"), (b) => tkGive(qaIssue, issue, b)));
  // The next step of the path, one click away; "Change status" keeps the others.
  const at = data.states.findIndex((x) => flowKey(x.name) === flowKey(ticket.status)), nx = s.kind !== "done" && at >= 0 && data.states[at + 1]?.name;
  if (nx && tkMoving !== ticket.key) { const b = tkButton("next", "btn", "chevron-right", L("jira_flow.move_to_x", { x: nx }), (x) => moveNext(issue, project, nx, x)); b.title = L("jira_flow.move_to_x_title", { k: ticket.key, x: nx }); acts.append(b); }
  const move = tkButton("move", "btn", "", L("ticket.change_status"), () => { tkMoving = tkMoving === ticket.key ? "" : ticket.key; tkNodes.delete("move:" + ticket.key); renderPages(); });
  move.setAttribute("aria-expanded", String(tkMoving === ticket.key)); acts.append(move);
  box.append(acts);
  if (tkMoving === ticket.key) box.append(tkMove(v, s, issue));
  if (v.tasks.length > 1) box.append(tkOthers(v));
  // What people said on the ticket in Jira: read and answered here.
  box.append(tkCmtBox("jira:" + ticket.key, "jira", ticket.key, L("ticket.jira_talk")));
  if (!task) box.append(tkForm("ask:" + ticket.key, L("ticket.ask_label", { k: ticket.key }), L("ticket.ask_place"), L("ticket.ask_send"), (text) =>
    startIn(project, `${text}\n\n${L("ticket.ask_about", { k: ticket.key, s: ticket.summary })} ${issue.url}`.trim(), { title: `${ticket.key} · ${ticket.summary}`.slice(0, 80) })));
  return box;
}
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
  box.append(tkNodes.get(id));
  return box;
}
function tkOthers(v) {
  const box = el("div", "tk-others"); box.append(el("span", null, L("ticket.its_tasks")));
  for (const t of v.tasks) { const b = tkButton("task:" + t.id, "tk-link", "", t.title, () => tkTalk(t.id, true)); if (t.on) b.setAttribute("aria-current", "true"); box.append(b); }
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
