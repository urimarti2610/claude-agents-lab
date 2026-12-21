// ---------- «Contexto y normas»: the team's rules step by step, where each one comes from and what Claude gets (package G) ----------
let tkNorm = null; // { project, state, i, part, key, from, fresh }: the norm a ticket came to see, and the way back

const tkGithub = (url) => /^https:\/\/([\w-]+\.)*github\.com(\/|$)/i.test(url || "");
// A document by its name; someone in product sees no GitHub address.
const tkDoc = (url, title) => (url && !(state.role === "pm" && tkGithub(url)) ? extLink(url, title || url) : el("span", null, title || L("team.team_document")));
const tkTeamPrefs = () => { $("#prefsBtn").click(); $("#ptTeam").click(); };

const NM_NAV = { flow: "norms.nav_flow", skills: "norms.nav_skills", docs: "ctx.documents", claude: "norms.nav_claude", checks: "norms.nav_checks", dept: "norms.nav_dept", propose: "ticket.propose" };
function renderNormas(box, project, data) {
  // A project without Jira has no path, but it may have the team's rules and its own context.
  const flow = flowMem.get(project)?.data || null, linked = !!state.jiraLinks?.[project];
  if (!data && linked) { tkDraw(box, "wait", () => [loading(L("common.loading"))]); return; }
  data = { flow: "", doc: null, ...data, linked, states: data?.states?.length ? data.states : flow?.steps || [] };
  if (tkNorm && tkNorm.project !== project) tkNorm = null;
  const info = tkInfo(project);
  if (!flow) loadFlow(project).then(renderPages, () => {});
  box.classList.add("tk", "tk-rules");
  const sig = JSON.stringify([project, data.states, data.flow, data.doc, info && [info.docs, info.skills, info.quality, info.instructions, info.docStatus, info.hasDoc], flow?.doc, tkNorm && [tkNorm.state, tkNorm.i, tkNorm.part, tkNorm.key], state.role]);
  const sig2 = sig + JSON.stringify([nmEditing(project), state.sharedDocs?.[project]?.url, nmDocForm.has(project)]);
  const drew = tkDraw(box, sig2, () => {
    // An index on the left, every part in its own card on the right: each one says where it comes from and how it is changed.
    const parts = [...tkNormsCol(project, data, info, flow), ...tkContextCol(project, info)];
    const nav = el("nav", "nm-nav"), body = el("div", "nm-body"), page = el("div", "nm-page");
    nav.setAttribute("aria-label", L("camino.norms"));
    for (const p of parts) {
      const t = NM_NAV[p.id.slice(3)] ? L(NM_NAV[p.id.slice(3)]) : p.querySelector(":scope > .nm-head h2")?.textContent; if (!t) continue;
      const a = tkButton("nav:" + p.id, "nm-link", p.dataset.icon, t, () => { p.scrollIntoView({ block: "start", behavior: "smooth" }); p.querySelector("h2")?.focus({ preventScroll: true }); });
      nav.append(a);
    }
    body.append(...parts); page.append(nav, body);
    return [tkNorm?.key && tkReturn(project), page].filter(Boolean);
  });
  if (tkNorm?.fresh) { const to = box.querySelector("[data-here]"); if (to) { tkNorm.fresh = false; to.focus({ preventScroll: true }); to.scrollIntoView({ block: "center" }); } }
  return drew;
}
function tkReturn(project) {
  const bar = el("div", "tk-return"), { key, from, only } = tkNorm;
  bar.append(tkButton("back", "btn sm", "chevron-right", L("ticket.back_to", { k: key }), () => {
    tkBackTo = from; tkNorm = null; if (cm.project !== only) cmPick(only); // looking at a norm doesn't leave its project chosen
    goCamino({ project, ticket: key }); if (document.activeElement.dataset.k === from) document.activeElement.scrollIntoView({ block: "center" });
  }));
  bar.querySelector("svg")?.classList.add("tk-flip");
  return bar;
}

// A part of the page: its heading, where it comes from, the buttons that change it, and what it has.
function nmCard(id, icon, title, sub, acts, children) {
  const sec = el("section", "nm-card"), head = el("div", "nm-head"), say = el("div"), h = el("h2", null, title);
  sec.id = "nm-" + id; sec.dataset.icon = icon; h.tabIndex = -1; h.prepend(oct(icon));
  say.append(h, ...(sub ? [typeof sub === "string" ? el("p", "tk-src", sub) : sub] : []));
  const bar = el("div", "nm-acts"); bar.append(...acts.filter(Boolean)); head.append(say, bar);
  sec.append(head, ...children.filter(Boolean));
  return sec;
}
const nmBtn = (k, icon, label, fn, cls = "btn sm") => tkButton(k, cls, icon, label, fn);
function nmExt(url, icon, label) { const a = extLink(url, ""); a.className = "btn sm"; a.dataset.k = "ext:" + url; a.append(oct(icon), el("span", null, label)); return a; }

function tkNormsCol(project, data, info, flow) {
  const states = data.states, doc = flow?.doc?.url ? flow.doc : data.doc, some = !!(doc?.url || doc?.title), out = [];
  const fromDoc = (data.flow ? data.flow === "document" : states.some((s) => s.meaning || s.checks?.length));
  // The rules are changed where they are written: the team's document, for everyone at once.
  const canOpen = doc?.url && !(state.role === "pm" && tkGithub(doc.url));
  const acts = [canOpen && nmExt(doc.url, "link-external", L("norms.edit_in_doc")), nmBtn("team", "gear", L(some ? "norms.change_team_doc" : "ticket.set_team_doc"), tkTeamPrefs)];
  if (fromDoc) {
    const p = el("p", "tk-src"); p.append(document.createTextNode(L("ticket.rules_from") + " "), tkDoc(doc.url, doc.title));
    const rest = [flow?.doc?.section && L("ticket.section", { s: flow.doc.section }), flow?.doc?.checkedAt && L("ticket.read", { t: ago(flow.doc.checkedAt) })].filter(Boolean).join(", ");
    if (rest) p.append(document.createTextNode(", " + rest));
    p.append(document.createTextNode(". " + L("ticket.rules_change")));
    const ol = el("ol", "nm-steps"); ol.append(...states.map((s, i) => tkNormState(s, info, i)));
    out.push(nmCard("flow", "checklist", L("ticket.rules_title"), p, acts, [ol]));
  } else {
    const box = el("div", "tk-empty");
    box.append(el("h3", null, L(some ? "ticket.no_flow_title" : "ticket.no_team_title")), el("p", null, L(!some ? "ticket.no_team" : data.linked ? "ticket.no_flow" : "ctx.no_jira")));
    out.push(nmCard("flow", "checklist", L("ticket.rules_title"), "", acts, [box]));
  }
  out.push(...tkSkills(info, project), nmDeptCard(project, doc));
  return out;
}
// The departments' review (server/dept-review.mjs): who reviews a Jira task's PR, as its section in the document says;
// without one, the example to copy and where to paste it.
const NM_DEPT_MODE = { auto: "norms.dept_auto", manual: "norms.dept_manual", off: "norms.dept_off" };
function nmDeptCard(project, teamDoc) {
  const r = deptReviewOf(project), shared = state.sharedDocs?.[project]?.url || "", acts = [];
  const copy = nmBtn("dept-copy", "copy", L("norms.dept_copy"), async () => { try { await navigator.clipboard.writeText(L("norms.dept_example")); toast(L("project_tab.example_copied"), 2500, "success"); } catch (e) { toast(e.message, "error"); } });
  let sec;
  if (r.list?.length) {
    const p = el("p", "tk-src"); p.append(document.createTextNode(L("ticket.rules_from") + " "), tkDoc(r.from?.url, r.from?.title));
    p.append(document.createTextNode(". " + L(NM_DEPT_MODE[r.docMode] || NM_DEPT_MODE.auto) + (r.mode !== r.docMode && r.mode !== "none" ? " " + L("norms.dept_yours", { m: L(NM_DEPT_MODE[r.mode]) }) : "")));
    if (r.from?.url && !(state.role === "pm" && tkGithub(r.from.url))) acts.push(nmExt(r.from.url, "link-external", L("norms.edit_in_doc")));
    const ul = el("ul", "tk-norms");
    for (const x of r.list) {
      const li = el("li"), mid = el("div"), who = el("span", "tk-who" + (x.role ? " ok" : ""));
      who.append(oct("person"), el("span", null, x.role ? L("norms.dept_mentions", { r: L(TEAM_ROLE_LABEL[x.role] || x.role.toUpperCase()) }) : L("norms.dept_nobody")));
      mid.append(el("b", null, x.name)); if (x.look) mid.append(el("small", null, x.look));
      li.append(mid, who); ul.append(li);
    }
    sec = nmCard("dept", "shield-check", L("norms.nav_dept"), p, acts, [ul]);
  } else {
    // Paste it where the project's rules live: its shared document, else its team's.
    const url = shared || teamDoc?.url || "";
    if (url && !ctxHides(url)) acts.push(nmExt(url, "link-external", L("norms.edit_doc")));
    acts.push(copy);
    const box = el("div", "tk-empty");
    box.append(el("h3", null, L("norms.dept_none_title")), el("p", null, L("norms.dept_none")), renderMarkdown(L("norms.dept_example")));
    sec = nmCard("dept", "shield-check", L("norms.nav_dept"), L("norms.dept_help"), acts, [box]);
  }
  tkHere(sec, "dept");
  return sec;
}
function tkNormState(s, info, n) {
  const li = el("li", "nm-step"), items = Array.isArray(info?.quality) ? info.quality : [], top = el("div", "nm-stepname");
  top.append(el("span", "nm-num num", String(n + 1)), el("h3", null, s.name));
  if (s.who) top.append(el("span", "nm-by", L("ticket.moved_by", { q: s.by === "panel" ? L("jira_flow.panel") : s.who })));
  li.append(top);
  if (s.meaning) li.append(el("p", "nm-meaning", s.meaning));
  const ul = el("ul", "tk-norms");
  (s.checks || []).forEach((c, i) => {
    const li = el("li"), p = tkProof(c, items), sure = p.state !== "person", who = el("span", "tk-who" + (sure ? " ok" : ""));
    who.append(oct(sure ? "shield-check" : "person"), el("span", null, L(sure ? "ticket.by_panel" : "ticket.by_person")));
    const mid = el("div"); mid.append(el("b", null, c));
    if (sure) mid.append(el("small", null, L("ticket.with", { x: tkNames(p.by) }))); else if (p.missing.length) mid.append(el("small", null, L("ticket.repo_missing", { x: tkNames(p.missing) })));
    if (tkNorm && flowKey(tkNorm.state) === flowKey(s.name) && tkNorm.i === i && !tkNorm.part) { li.dataset.here = ""; li.tabIndex = -1; }
    li.append(mid, who); ul.append(li);
  });
  li.append(ul.childNodes.length ? ul : el("p", "tk-quiet", L("ticket.no_norms")));
  return li;
}
// The document's sections that reach Claude as skills, only this role's.
const tkOpenSkills = new Set();
function tkSkills(info, project) {
  const manage = nmBtn("tools", "plug", L("ctx.manage"), () => openTools(project));
  const title = L("ticket.skills_title", { r: L(TEAM_ROLE_LABEL[state.role] || "team.everyone") });
  if (!info) return [nmCard("skills", "light-bulb", title, "", [manage], [loading(L("common.loading"))])];
  const all = Array.isArray(info.skills) ? info.skills : [], team = all.filter((s) => s.team), own = all.filter((s) => !s.team);
  const ul = el("ul", "tk-norms");
  for (const s of team) {
    const li = el("li"), mid = el("div"), who = el("span", "tk-who skill"); who.append(oct("light-bulb"), el("span", null, L("ticket.by_skill")));
    if (s.body) {
      const d = el("details"), sum = el("summary"), md = el("div", "tk-md"); sum.dataset.k = "skill:" + s.name; sum.append(el("b", null, s.title), oct("chevron-down"));
      d.open = tkOpenSkills.has(s.name); d.ontoggle = () => { d.open ? tkOpenSkills.add(s.name) : tkOpenSkills.delete(s.name); if (d.open && !md.firstChild) md.append(renderMarkdown(s.body)); };
      if (d.open) md.append(renderMarkdown(s.body));
      d.append(sum, md); mid.append(d);
    } else mid.append(el("b", null, s.title));
    mid.append(el("small", null, L("ticket.skill_from", { d: s.from, r: L(TEAM_ROLE_LABEL[s.role] || "team.everyone") })));
    li.append(mid, who); ul.append(li);
  }
  for (const s of own) { const li = el("li"), mid = el("div"), who = el("span", "tk-who"); who.append(oct("repo"), el("span", null, L("norms.own_skill"))); mid.append(el("b", null, s.title), el("small", null, s.from || project)); li.append(mid, who); ul.append(li); }
  const sec = nmCard("skills", "light-bulb", title, team.length ? L("ticket.skills_help") : L("ticket.skills_none"), [manage], [ul.childNodes.length ? ul : null]);
  tkHere(sec, "skills"); if (tkNorm?.part === "own") tkHere(sec, "own");
  return [sec];
}
function tkHere(node, part) { if (tkNorm?.part === part) { node.dataset.here = ""; node.tabIndex = -1; } }

// ---- what Claude gets of the project ----
const nmDocForm = new Set(); // projects whose document link is being changed
function tkContextCol(project, info) {
  if (!info) return [nmCard("docs", "file", L("ctx.documents"), L("ticket.context_help"), [], [loading(L("common.loading"))])];
  const list = (x) => (Array.isArray(x) ? x : []), none = (t) => el("p", "tk-quiet", t), out = [];
  // Documents: the project's, as Claude gets them; changed where they are written, or by linking another one.
  const at = info.docStatus?.checkedAt, docs = list(info.docs).map((d, i) => {
    const name = d.file ? tkButton("doc:" + d.file, "tk-link tk-strong", "", d.title, () => openContextView(project, d.file)) : d.url ? extLink(d.url, d.title) : el("span", null, d.title);
    return cxRow("file", name, "", [el("span", d.error ? "cx-err" : "", d.error || [CX_KIND[d.kind] ? L(CX_KIND[d.kind]) : "", !i && at ? L("common.checked_t", { t: ago(at) }) : ""].filter(Boolean).join(", "))].filter((x) => x.textContent));
  });
  const shared = state.sharedDocs?.[project], editing = nmDocForm.has(project), done = (ok) => { nmDocForm.delete(project); if (ok) loadCtxTab(project).then(renderPages); else renderPages(); };
  const docActs = [shared?.url && !ctxHides(shared.url) && nmExt(shared.url, "link-external", L("norms.edit_doc")),
    !editing && nmBtn("doc-link", "pencil", L(info.hasDoc ? "norms.change_doc" : "project_tab.link_document"), () => { nmDocForm.add(project); renderPages(); }),
    nmBtn("doc-new", "plus", L("ctx.write_one"), () => openNewDoc(project))];
  const docSec = nmCard("docs", "file", L("ctx.documents"), L("ticket.context_help"), docActs,
    [editing && docEditor(project, info.hasDoc ? { url: info.docUrl } : null, done), ...(docs.length ? docs : [none(L(info.hasDoc ? "ctx.no_copy" : "ctx.no_document"))])]);
  tkHere(docSec, "docs"); out.push(docSec);
  // Each repo's CLAUDE.md, written right here (norms-edit.js). Product sees no repos.
  if (state.role !== "pm") { const c = nmCard("claude", "repo", L("ctx.instructions"), L("norms.claude_sub"), [], nmInstructions(project, info)); tkHere(c, "files"); out.push(c); }
  const checks = list(info.quality).map((q) => cxRow("shield-check", q.name, "", [q.mine ? L("ctx.yours") : q.repo, q.kind === "manual" ? L("quality.person_confirms") : ""].filter(Boolean).map((t) => el("span", null, t)), "ok"));
  const q = nmCard("checks", "shield-check", L("ctx.before_done"), L("norms.checks_sub"), [nmBtn("quality", "pencil", L("ctx.manage"), () => openQuality(undefined, project))], checks.length ? checks : [none(L("ctx.no_checks"))]);
  tkHere(q, "quality"); out.push(q);
  out.push(nmCard("propose", "comment", L("ticket.propose"), L("ticket.propose_help"), [],
    [tkForm("norms:" + project, L("ticket.propose"), L("ticket.propose_place"), L("ticket.propose_send"), (text) => { closeTicket(false); return startIn(project, L("ticket.propose_prompt", { t: text }), { title: L("ticket.propose_task") }); })]));
  return out;
}
