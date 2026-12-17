// ---------- Jira tab in the new pages: one main action per ticket, the rest in "···" ----------
// jira.js still reads Jira and groups the tickets; here is what each one looks like when pagesOn(). "Clásica" keeps issueRow().
const jrPr = () => state.role !== "pm"; // whoever works in product sees nothing from GitHub
// What a status is for: the team's workflow says it; without one, its name does.
function jrKind(i, step) {
  if (i.category === "done") return "done";
  if (step?.kind) return step.kind;
  if (i.category === "new") return "todo";
  return /review|revisi/i.test(i.status) ? "review" : QA_STATUS_RE.test(i.status) ? "qa" : "progress";
}

// "···": items are { icon, label, title, fn } or { icon, label, href }. One open at a time; Esc or a click outside closes it.
function jrMenu(label, items, focusKey) {
  const d = el("details", "menu jr-menu"), s = el("summary", "btn sm"), pop = el("div", "pop jr-pop");
  s.setAttribute("aria-label", label); s.title = label; s.append(oct("kebab-horizontal"));
  if (focusKey) s.dataset.jrf = d.dataset.jrm = focusKey;
  for (const x of items.filter(Boolean)) {
    const b = x.href ? extLink(x.href, "") : el("button"); if (!x.href) b.type = "button";
    b.append(oct(x.icon), document.createTextNode(x.label)); if (x.title) b.title = x.title;
    b.addEventListener("click", () => { d.open = false; x.fn?.(b); });
    pop.append(b);
  }
  d.append(s, pop);
  // Upwards when it doesn't fit below; asked again when entries arrive late.
  d.jrPlace = () => {
    const side = $("#memory").getBoundingClientRect(), at = s.getBoundingClientRect(), need = pop.offsetHeight + 12;
    d.classList.toggle("up", Math.min(side.bottom, innerHeight) - at.bottom < need && at.top - Math.max(side.top, 0) > need);
  };
  d.addEventListener("toggle", () => {
    if (!d.open) return d.classList.remove("up");
    document.querySelectorAll("#jira .jr-menu[open]").forEach((o) => { if (o !== d) o.open = false; });
    d.jrPlace();
  });
  return d;
}
document.addEventListener("click", (e) => document.querySelectorAll("#jira .jr-menu[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; }));
$("#jira").addEventListener("keydown", (e) => {
  const d = e.key === "Escape" && document.querySelector("#jira .jr-menu[open]");
  if (d) { e.preventDefault(); e.stopPropagation(); d.open = false; d.firstChild.focus(); }
});

// The two boxes a ticket can have open, kept as they are when the list is read again: where to move it, and the dev's checks.
let jrMove = null, jrChecks = null; // { project, key, status, el }
const jrKept = (x, i, project) => x && x.project === project && x.key === i.key && x.status === i.status;
function jrPanel(title, i, close) {
  const box = el("div", "jr-panel"), head = el("div", "jr-phead", el("b", null, title)), x = el("button", "iconbtn sm"), body = el("div", "jr-pbody");
  x.type = "button"; x.title = L("common.close"); x.setAttribute("aria-label", L("common.close")); x.append(oct("x"));
  x.onclick = () => { close(); box.remove(); document.querySelector(`#jiraBody [data-jrf="${CSS.escape("menu:" + i.key)}"]`)?.focus(); };
  head.append(x); box.append(head, body);
  return { box, body };
}
function jrOpenMoves(i, project, row) {
  if (jrMove) jrMove.el.remove();
  const { box, body } = jrPanel(L("jira.move_x", { x: i.key }), i, () => { jrMove = null; });
  body.classList.add("jmoves");
  jrMove = { project, key: i.key, status: i.status, el: box };
  row.append(box);
  issueMoves(i, body).then(() => body.querySelector("select")?.focus());
}
async function jrOpenChecks(i, project, row) {
  if (jrChecks) jrChecks.el.remove();
  const { box, body } = jrPanel(L("jira.devs_checks_x", { x: i.key }), i, () => { jrChecks = null; });
  body.classList.add("qr-detail"); body.append(loading(L("common.loading")));
  jrChecks = { project, key: i.key, status: i.status, el: box };
  row.append(box);
  const k = `${project}|${i.key}`;
  try {
    let r = qaMemGet(qaTicketMem, k);
    if (!r) { r = await api(`/api/jira/ticket?project=${encodeURIComponent(project)}&key=${encodeURIComponent(i.key)}`); qaTicketMem.set(k, { t: Date.now(), data: r }); }
    qaRenderDetail(body, r);
  } catch (e) { body.replaceChildren(el("div", "jnote", e.message)); }
}
// The e2e items need to know whether the project has Playwright: asked when the menu opens, and kept five minutes.
function jrE2eItems(row, project) { qaSetupFor(project).then((s) => { if (row.isConnected) { qaE2eButtons(row, project, s); row.querySelector(".jr-menu[open]")?.jrPlace(); } }, () => {}); }

const JR_OWNER = { working: "jira.claude_works_it", waiting: "jira.claude_needs_you", idle: "jira.claude_finished" };
function jrRow(i, project) {
  const row = el("div", "jissue jr-row"), step = flowStep(project, i.status), kind = jrKind(i, step);
  row.dataset.key = i.key; row.dataset.cat = i.category;
  const top = el("div", "jtop"), key = extLink(i.url, i.key, "jkey"); key.title = L("jira.open_jira"); key.dataset.jrf = "key:" + i.key;
  top.append(jiraTypeIcon(i.type), key, cmtBadge("jira:" + i.key), el("span", "jmeta", i.assignee || L("common.unassigned")));
  // While one of its actions runs: the ticket says so, whichever button it came from.
  const run = (fn) => async (b) => {
    if (row.getAttribute("aria-busy") === "true") return;
    const wait = el("div", "jr-wait"); wait.setAttribute("role", "status"); wait.append(oct("sync", "spin"), document.createTextNode(L("jira.one_moment")));
    row.setAttribute("aria-busy", "true"); row.append(wait);
    try { await fn(b); } finally { row.removeAttribute("aria-busy"); wait.remove(); }
  };
  const owner = linkedTask(project, (c) => jiraKeyOf(c) === i.key && !c.qa), live = owner && !owner.archived;
  const qaTask = linkedTask(project, (c) => c.qa && !c.qaKind && jiraKeyOf(c) === i.key), qaOpen = qaTask && !qaTask.archived;

  // Everything this ticket allows. The first that fits its status is the button; the rest wait in "···".
  const can = {
    again: owner?.archived && { icon: "history", label: L("jira.continue_claude"), title: L("jira.reactivates_archived_task_k_conversation", { k: i.key }), fn: run((b) => reopenTask(owner, b)) },
    give: !live && kind !== "done" && { icon: "play", label: L(owner ? "common.new_task" : "common.give_claude"), title: L("jira.marks_progress_assigns_opens_new"), fn: run((b) => giveToClaude(i, b)) },
    qa: { icon: "checklist", label: L(qaOpen ? "jira.open_qa" : "jira.test_qa"), title: qaOpen ? L("jira.open_qa_task_k", { k: i.key }) : L("jira.opens_task_where_claude_tests"), fn: run((b) => (qaOpen ? openLinked(qaTask) : qaIssue(i, b))) },
    start: kind === "todo" && { icon: "person", label: L("jira.start_myself"), title: L("jira.only_marks_progress_assigns"), fn: run((b) => startIssue(i, b).then(() => refreshJira(true), () => {})) },
    move: { icon: "git-branch", label: L("jira.change_status"), title: L("jira_flow.change_status_x", { x: i.key }), fn: () => jrOpenMoves(i, project, row) },
    checks: jrPr() && kind !== "todo" && { icon: "shield-check", label: L("qa.devs_checks"), fn: () => jrOpenChecks(i, project, row) },
    old: owner?.archived && { icon: "archive", label: L("jira.see_archived_task"), fn: () => openLinked(owner) },
    jira: { icon: "link-external", label: L("jira.open_jira"), href: i.url },
  };
  const order = kind === "done" ? [] : qaRole() || kind === "ready" || kind === "qa" ? ["qa"] : kind === "deploy" || kind === "verify" ? ["move"] : live ? [] : ["again", "give"];
  const first = order.find((k) => can[k]);

  const acts = el("div", "jr-acts");
  const own = live && jrOwner(owner, i);
  if (own && !first) acts.append(own);
  if (first) {
    const x = can[first], b = el("button", "btn sm", x.label); b.type = "button"; b.title = x.title || ""; b.dataset.jrf = "main:" + i.key;
    b.onclick = () => x.fn(b); acts.append(b);
  }
  // The next status of the workflow, one click away (the "···" keeps "Change status" for any other).
  const nx = kind !== "done" && nextStatusFor(project, i);
  if (nx) {
    const b = el("button", "btn sm jr-next"); b.type = "button"; b.dataset.jrf = "next:" + i.key;
    b.append(oct("chevron-right"), el("span", null, L("jira_flow.move_to_x", { x: nx })));
    b.title = L("jira_flow.move_to_x_title", { k: i.key, x: nx });
    b.onclick = run((x) => moveNext(i, project, nx, x));
    acts.append(b);
  }
  const menu = jrMenu(L("jira.more_x", { x: i.key }), Object.entries(can).filter(([k, x]) => x && k !== first).map(([, x]) => x), "menu:" + i.key);
  menu.addEventListener("toggle", () => { if (menu.open && kind !== "done" && kind !== "todo") jrE2eItems(row, project); });
  acts.append(menu);
  const title = el("div", "jsum", i.summary);
  row.append(title, top, ...[jrPr() && owner && deliveryLine(owner), own && first && own].filter(Boolean), acts);
  for (const x of [jrMove, jrChecks]) if (jrKept(x, i, project)) row.append(x.el);
  return row;
}
// The Claude task that has this ticket: how it is doing, and a click to open it.
function jrOwner(t, i) {
  const b = el("button", "jr-own " + t.status); b.type = "button"; b.dataset.jrf = "own:" + i.key;
  b.append(statusIcon(t), el("span", null, L(JR_OWNER[t.status] || JR_OWNER.idle)));
  b.title = L("github.open_claude_task_working_k", { k: i.key }); b.onclick = () => openLinked(t);
  return b;
}

// Reading the list again must not close the menu you opened nor move the focus: note both before, and put them back after.
function jrKeep(box) {
  const f = box.contains(document.activeElement) ? document.activeElement : null, menu = box.querySelector(".jr-menu[open]")?.dataset.jrm;
  return () => {
    if (menu) { const d = box.querySelector(`[data-jrm="${CSS.escape(menu)}"]`); if (d) d.open = true; }
    if (!f || f === document.activeElement) return;
    if (f.isConnected) f.focus({ preventScroll: true });
    else if (f.dataset.jrf) box.querySelector(`[data-jrf="${CSS.escape(f.dataset.jrf)}"]`)?.focus({ preventScroll: true });
  };
}

// ---- around the list: its own "···", choosing the Jira project, and what there is below it ----
let jrOf = ""; // "project key role" those belong to
function jrAround(project, j) {
  const pages = pagesOn();
  $("#jrMenu")?.remove();
  if (!pages || !j.linked) { $("#jrMore").hidden = true; $("#jrPick").replaceChildren(); jrOf = ""; return; }
  const open = (k) => () => { const d = $(`#jrMore [data-k="${k}"]`); d.open = true; d.scrollIntoView({ block: "start" }); d.firstChild.focus(); };
  const more = !proRole(); // the team's roles have these in Proyecto
  const m = jrMenu(L("jira.more_jira"), [
    { icon: "graph", label: L("jira.board"), title: L("jira.x_board", { x: j.linked }), href: j.boardUrl },
    j.backlogUrl && { icon: "tasklist", label: "Backlog", href: j.backlogUrl },
    (more || esManager()) && { icon: "checklist", label: L("common.triage"), fn: () => openTriage(project) },
    { icon: "git-branch", label: L("common.jira_workflow"), fn: open("flow") },
    more && { icon: "clock", label: L("jira.sprint_blockers_epics"), fn: open("status") },
    more && { icon: "sparkle-fill", label: L("jira.report_claude"), fn: open("reports") },
    { icon: "gear", label: L("jira.change_jira_project"), fn: () => jrPickProject(project, j.linked) },
  ]);
  m.id = "jrMenu"; $("#jira .jhead").append(m);
  const of = JSON.stringify([project, j.linked, state.role]);
  if (jrOf === of) return;
  jrOf = of; $("#jrPick").replaceChildren();
  const fold = (k, label, load) => {
    const d = el("details", "jr-fold"), s = el("summary"), body = el("div", "jr-fbody"); d.dataset.k = k;
    s.append(oct("chevron-right"), el("span", null, label)); d.append(s, body);
    d.addEventListener("toggle", async () => {
      if (!d.open) return;
      if (!body.firstChild) body.append(loading(L("common.loading")));
      try { body.replaceChildren(...(await load()).filter(Boolean)); } catch (e) { body.replaceChildren(el("div", "jnote", e.message)); }
    });
    return d;
  };
  // These sections are the Proyecto tab's, which name the project through proProject.
  const status = () => api(`/api/estado?project=${encodeURIComponent(project)}&light=1`);
  $("#jrMore").replaceChildren(...[
    fold("flow", L("common.jira_workflow"), async () => flowBody(await loadFlow(project))),
    more && fold("status", L("jira.sprint_blockers_epics"), async () => {
      const d = await status(); proOn(project);
      const out = [esSections.sprint(d), esSections.flow(d), ...(d.overview ? [pvSections.blocked(d.overview), pvSections.epics(d.overview)] : [])].filter(Boolean);
      out[0].open = true; if (d.overview?.blocked?.issues?.length) out.at(-2).open = true;
      return [d.jira.error && el("div", "jnote", d.jira.error), ...out];
    }),
    more && fold("reports", L("jira.report_claude"), async () => { proOn(project); const b = esSections.actions({ project }); b.open = true; return [b]; }),
  ].filter(Boolean));
  $("#jrMore").hidden = false;
}
// Change or remove a project's Jira project (the first link is made in Contexto).
// done(key): after Jira has been linked ("" when it was removed).
function jrLinkForm(project, linked = "", done = () => {}) {
  const form = el("form", "jr-link"), sel = el("select", "input"), ok = el("button", "btn sm primary", L("common.link"));
  sel.setAttribute("aria-label", L("jira.jira_project")); sel.append(new Option(L("common.loading"), "")); sel.disabled = ok.disabled = true;
  const acts = el("div", "jr-acts"); acts.append(ok);
  const save = async (key, b) => {
    b.disabled = true;
    try { await api("/api/jira/link", { project, key }); toast(key ? `${project} → ${key}` : L("jira.p_unlinked", { p: project })); await refreshState(); done(key); }
    catch (e) { toast(e.message, 6000, "error"); b.disabled = false; }
  };
  form.onsubmit = (e) => { e.preventDefault(); if (sel.value) save(sel.value, ok); else { toast(L("jira.pick_project"), "warning"); sel.focus(); } };
  if (linked) { const off = el("button", "btn sm danger", L("jira.unlink")); off.type = "button"; off.onclick = () => save("", off); acts.append(off); }
  form.append(sel, acts);
  api("/api/jira/projects").then((r) => {
    sel.replaceChildren(new Option(L("jira.pick_jira_project"), ""), ...r.projects.map((p) => new Option(`${p.key} · ${p.name}`, p.key)).sort((a, b) => a.text.localeCompare(b.text, LANG, { sensitivity: "base", numeric: true })));
    if (linked) sel.value = linked;
    sel.disabled = ok.disabled = false;
  }, (e) => form.replaceChildren(el("div", "jnote", e.message)));
  return form;
}
function jrPickProject(project, linked) {
  const { box, body } = jrPanel(L("jira.change_jira_project"), { key: "" }, () => {});
  body.append(jrLinkForm(project, linked, (key) => { box.remove(); if (key) refreshJira(true); else setSbTab("ctx"); }));
  $("#jrPick").replaceChildren(box); box.scrollIntoView({ block: "start" }); box.querySelector("button").focus({ preventScroll: true });
}
// A new ticket's type and epic.
function jrFields(project) {
  const type = el("select", "input"), epic = el("select", "input"), box = el("div", "jr-two");
  const field = (label, sel) => { const f = el("label", "field"); f.append(document.createTextNode(label), sel); return f; };
  type.append(new Option(L("jira.default_type"), ""));
  epic.append(new Option(L("common.no_epic"), ""));
  box.append(field(L("common.type"), type), field(L("project_tab.epic_optional"), epic));
  // Once, the first time the form is opened.
  box.jrLoad = () => {
    box.jrLoad = null;
    epic.append(...[...$("#jiraEpic").options].filter((o) => JR_KEY.test(o.value)).map((o) => new Option(o.text, o.value)));
    if (JR_KEY.test($("#jiraEpic").value)) epic.value = $("#jiraEpic").value;
    api(`/api/jira/types?project=${encodeURIComponent(project)}`).then((r) => {
      const want = state.role === "qa" ? /^(bug|error|fallo)$/i : /^(task|tarea)$/i;
      if (!r.types.length || type.value) return;
      type.replaceChildren(...r.types.map((t) => new Option(t.name, t.id)));
      type.value = (r.types.find((t) => want.test(t.name)) || r.types[0]).id;
    }, () => {}); // Jira picks its usual type
  };
  return { box, value: () => ({ type: type.value, epic: epic.value }) };
}
const JR_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

// What the new pages add around the classic pieces; hidden in "clásica".
(() => {
  const pick = el("div"), more = el("div"), add = $("#jiraAdd"); pick.id = "jrPick"; more.id = "jrMore"; more.hidden = true;
  $("#jiraBody").before(pick); $("#jiraBody").after(more);
  add.append(el("span", "jr-lbl", L("jira.new_ticket")));
  add.addEventListener("click", () => { if (!jiraForm?.el.hidden) jiraForm?.el.querySelector(".jr-two")?.jrLoad?.(); });
})();
