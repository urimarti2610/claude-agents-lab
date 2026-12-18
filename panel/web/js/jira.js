// ---------- Jira: what the path and the ticket share (the tickets themselves are on the path, camino.js) ----------
// Something changed a ticket (it moved, a PR was merged, a task was archived): the path reads Jira again when it is on screen.
function jiraChanged(fresh = true) { if (pageNow.name === "camino") refreshCamino(fresh); }
// The skill with the workflow: the project's own team's, else the one in Preferences.
// The team's rule for PR titles (its document's Configuración): only then does the panel point out a title without a Jira key.
const teamPrTitleKey = (project) => (state.projectTeams?.[project] ? state.projectTeams[project].config?.prTitle : state.team?.config?.prTitle) === "key";
const teamFlowSkill = (project) => (state.projectTeams?.[project] ? state.projectTeams[project].flowSkill : state.team?.flow?.skill || "");
// A ticket's type as a small Jira-like glyph (bug, story, task…), muted: it only tells, the name is in the tooltip.
const JTYPE = {
  bug: '<rect x="2" y="2" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2.6"/>',
  story: '<path d="M4 1.75h8c.41 0 .75.34.75.75v11.4a.5.5 0 0 1-.8.4L8 11.3l-3.95 3a.5.5 0 0 1-.8-.4V2.5c0-.41.34-.75.75-.75Z"/>',
  task: '<rect x="2" y="2" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m5 8.2 2 2 4-4.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  subtask: '<rect x="1.75" y="1.75" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="6.25" y="6.25" width="8" height="8" rx="1.5"/>',
  epic: '<path d="M9.3 1.2 3.4 8.9a.5.5 0 0 0 .4.8h3.1l-1.1 4.9c-.1.5.5.8.8.4l5.9-7.7a.5.5 0 0 0-.4-.8H9l1.1-4.9c.1-.5-.5-.8-.8-.4Z"/>',
  other: '<rect x="2" y="2" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/>',
};
function jiraTypeIcon(type) {
  const t = String(type || "").toLowerCase();
  const kind = /sub/.test(t) ? "subtask" : /bug|error|defect|fallo|incid/.test(t) ? "bug" : /stor|histori/.test(t) ? "story"
    : /epic|épica/.test(t) ? "epic" : /task|tarea|tasca|spike|chore/.test(t) ? "task" : "other";
  const s = document.createElementNS(SVGNS, "svg");
  s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("class", "jtype jt-" + kind); s.setAttribute("role", "img"); s.setAttribute("aria-label", type || kind);
  s.innerHTML = `<title></title>${JTYPE[kind]}`; s.firstChild.textContent = type || ""; // constant markup; the name only as text
  return s;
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
