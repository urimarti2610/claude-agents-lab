// ---------- «Contexto y normas»: the team's rules step by step, where each one comes from and what Claude gets (package G) ----------
let tkNorm = null; // { project, state, i, part, key, from, fresh }: the norm a ticket came to see, and the way back

const tkGithub = (url) => /^https:\/\/([\w-]+\.)*github\.com(\/|$)/i.test(url || "");
// A document by its name; someone in product sees no GitHub address.
const tkDoc = (url, title) => (url && !(state.role === "pm" && tkGithub(url)) ? extLink(url, title || url) : el("span", null, title || L("team.team_document")));
const tkTeamPrefs = () => { $("#prefsBtn").click(); $("#ptTeam").click(); };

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
  const drew = tkDraw(box, sig, () => {
    const left = el("div", "tk-left-col"), right = el("div", "tk-right-col");
    left.append(...tkNormsCol(project, data, info, flow)); right.append(...tkContextCol(project, info));
    const cols = el("div", "tk-cols"); cols.append(left, right);
    return [tkNorm?.key && tkReturn(project), cols].filter(Boolean);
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

function tkNormsCol(project, data, info, flow) {
  const h = el("h2", null, L("ticket.rules_title")), states = data.states, doc = flow?.doc?.url ? flow.doc : data.doc, some = !!(doc?.url || doc?.title), out = [h];
  const fromDoc = (data.flow ? data.flow === "document" : states.some((s) => s.meaning || s.checks?.length));
  if (fromDoc) {
    const p = el("p", "tk-src"); p.append(document.createTextNode(L("ticket.rules_from") + " "), tkDoc(doc.url, doc.title));
    const rest = [flow?.doc?.section && L("ticket.section", { s: flow.doc.section }), flow?.doc?.checkedAt && L("ticket.read", { t: ago(flow.doc.checkedAt) })].filter(Boolean).join(", ");
    if (rest) p.append(document.createTextNode(", " + rest));
    p.append(document.createTextNode(". " + L("ticket.rules_change"))); out.push(p);
    for (const s of states) out.push(tkNormState(s, info));
  } else {
    const box = el("div", "tk-empty"), b = tkButton("team", "btn", "", L("ticket.set_team_doc"), tkTeamPrefs);
    box.append(el("h3", null, L(some ? "ticket.no_flow_title" : "ticket.no_team_title")), el("p", null, L(!some ? "ticket.no_team" : data.linked ? "ticket.no_flow" : "ctx.no_jira")), b);
    out.push(box);
  }
  out.push(...tkSkills(info));
  return out;
}
function tkNormState(s, info) {
  const sec = el("section", "tk-group"), h = el("h3", null, s.name), items = Array.isArray(info?.quality) ? info.quality : [];
  sec.append(h);
  if (s.meaning || s.who) sec.append(el("p", null, [s.meaning, s.who && L("ticket.moved_by", { q: s.by === "panel" ? L("jira_flow.panel") : s.who })].filter(Boolean).map((t) => t.replace(/\.$/, "") + ".").join(" ")));
  const ul = el("ul", "tk-norms");
  (s.checks || []).forEach((c, i) => {
    const li = el("li"), p = tkProof(c, items), sure = p.state !== "person", who = el("span", "tk-who" + (sure ? " ok" : ""));
    who.append(oct(sure ? "shield-check" : "person"), el("span", null, L(sure ? "ticket.by_panel" : "ticket.by_person")));
    const mid = el("div"); mid.append(el("b", null, c));
    if (sure) mid.append(el("small", null, L("ticket.with", { x: tkNames(p.by) }))); else if (p.missing.length) mid.append(el("small", null, L("ticket.repo_missing", { x: tkNames(p.missing) })));
    if (tkNorm && flowKey(tkNorm.state) === flowKey(s.name) && tkNorm.i === i && !tkNorm.part) { li.dataset.here = ""; li.tabIndex = -1; }
    li.append(mid, who); ul.append(li);
  });
  sec.append(ul.childNodes.length ? ul : el("p", "tk-quiet", L("ticket.no_norms")));
  return sec;
}
// The document's sections that reach Claude as skills, only this role's.
const tkOpenSkills = new Set();
function tkSkills(info) {
  if (!info) return [loading(L("common.loading"))];
  const sec = el("section", "tk-group"), all = Array.isArray(info.skills) ? info.skills : [], team = all.filter((s) => s.team);
  sec.dataset.part = "skills"; tkHere(sec, "skills");
  sec.append(el("h3", null, L("ticket.skills_title", { r: L(TEAM_ROLE_LABEL[state.role] || "team.everyone") })), el("p", null, team.length ? L("ticket.skills_help") : L("ticket.skills_none")));
  if (!team.length) return [sec];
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
  sec.append(ul);
  return [sec];
}
function tkHere(node, part) { if (tkNorm?.part === part) { node.dataset.here = ""; node.tabIndex = -1; } }

// ---- what Claude gets of the project ----
function tkContextCol(project, info) {
  const out = [el("h2", null, L("ticket.context_of", { p: project })), el("p", "tk-src", L("ticket.context_help"))];
  if (!info) return [...out, loading(L("common.loading"))];
  const list = (x) => (Array.isArray(x) ? x : []), group = (part, title, rows, none) => {
    const s = el("section", "tk-ctx"); tkHere(s, part); s.append(el("h3", null, title), ...(rows.length ? rows : [el("p", "tk-quiet", none)])); return s;
  };
  const at = info.docStatus?.checkedAt, docs = list(info.docs).map((d, i) => {
    const name = d.file ? tkButton("doc:" + d.file, "tk-link tk-strong", "", d.title, () => openContextView(project, d.file)) : d.url ? extLink(d.url, d.title) : el("span", null, d.title);
    return cxRow("file", name, "", [el("span", d.error ? "cx-err" : "", d.error || [CX_KIND[d.kind] ? L(CX_KIND[d.kind]) : "", !i && at ? L("common.checked_t", { t: ago(at) }) : ""].filter(Boolean).join(", "))].filter((x) => x.textContent));
  });
  const files = list(info.instructions).filter((f) => f.exists).map((f) => cxRow("repo", f.repo || L("ctx.whole_project"), "", [el("span", null, "CLAUDE.md, " + L(f.lines === 1 ? "ctx.line" : "ctx.lines", { n: f.lines }))]));
  const own = list(info.skills).filter((s) => !s.team).map((s) => cxRow("light-bulb", s.title, "", [el("span", null, s.from || project)]));
  const checks = list(info.quality).map((q) => cxRow("shield-check", q.name, "", [q.mine ? L("ctx.yours") : q.repo, q.kind === "manual" ? L("quality.person_confirms") : ""].filter(Boolean).map((t) => el("span", null, t)), "ok"));
  out.push(group("docs", L("ctx.documents"), docs, L(info.hasDoc ? "ctx.no_copy" : "ctx.no_document")));
  if (state.role !== "pm") out.push(group("files", L("ctx.instructions"), files, L("ctx.no_file"))); // each repo's
  if (own.length) out.push(group("own", L("ticket.own_skills"), own));
  out.push(group("quality", L("ctx.before_done"), checks, L("ctx.no_checks")));
  const ask = el("section", "tk-ctx"); ask.append(el("h3", null, L("ticket.propose")), el("p", "tk-quiet", L("ticket.propose_help")),
    tkForm("norms:" + project, L("ticket.propose"), L("ticket.propose_place"), L("ticket.propose_send"), (text) => { closeTicket(false); return startIn(project, L("ticket.propose_prompt", { t: text }), { title: L("ticket.propose_task") }); }));
  out.push(ask);
  return out;
}
