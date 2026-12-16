// Top bar → the role select (Yo soy), saved in the panel's config: who uses this panel. The Proyecto tab shows each one what they look at
// first; a DEV gets its short version (sprint, new ticket, blockers and epics), without the triage.
const ROLE_HELP = {
  dev: "roles.tasks_branches_prs_quality_project",
  qa: "roles.whats_ready_test_first_jira",
  em: "roles.how_team_doing_first_project",
  pm: "roles.product_first_project_tab_shows",
  solo: "pages.just_me_help",
};
function renderRole() {
  const s = $("#roleSel"), role = state.role || "dev";
  s.value = role; s.title = `${L("common.i_am")} ${role === "solo" ? L("pages.just_me") : role.toUpperCase()}. ${L(ROLE_HELP[role])}`;
}
// Preferences → Equipo: what the team's document says of you. It's followed until you pick another role, and one click goes back to it.
function renderRoleDoc() {
  const d = state.docRole, from = $("#pRoleDoc");
  $("#pRoleBox").hidden = !d;
  if (!d) return;
  const says = L("roles.t_s_document_says_r", { t: d.team, r: L(TEAM_ROLE_LABEL[d.role]) });
  from.replaceChildren(document.createTextNode(says));
  if (!state.roleSet && state.role === d.role) return;
  const b = el("button", "linkbtn", L("roles.use_what_document_says")); b.type = "button";
  b.onclick = async () => { b.disabled = true; await saveRole(""); renderRoleDoc(); renderTeam(); };
  from.append(" ", b);
}
$("#roleSel").onchange = () => saveRole($("#roleSel").value);
async function saveArchiveDays() {
  const days = Number($("#pArchiveDays").value);
  if (days === state.archiveDays) return;
  try { await api("/api/archive-days", { days }); state.archiveDays = days; await refreshState(); }
  catch (e) { toast(e.message, 5000, "error"); }
}
async function saveSuggest() {
  const on = $("#pSuggest").value === "on";
  if (on === !!state.suggestNearLimit) return;
  try { await api("/api/suggestions", { nearLimit: on }); state.suggestNearLimit = on; renderSuggest(); }
  catch (e) { toast(e.message, 6000, "error"); }
}
// Empty: back to whatever the team's document says.
async function saveRole(role) {
  const sel = $("#roleSel"); sel.disabled = true;
  try {
    const r = await api("/api/role", { role });
    state.role = r.role; applyRole(); applyPages(); await refreshState().catch(() => {});
    if (proRole() && role && role !== "dev") setSbTab("pro"); // their view, right away
  } catch (e) { toast(e.message, 6000, "error"); }
  sel.disabled = false; renderRole();
}
function applyRole() {
  document.body.dataset.role = state.role || "dev"; renderRole();
  $("#sbtPro").hidden = !proRole();
  // Product sees nothing of GitHub: neither the reviews asked of you nor how a PR is merged (role.css hides the rest).
  const product = state.role === "pm", was = $("#revBtn").hidden;
  $("#revBtn").hidden = $("#pMergeRow").hidden = product;
  if (was && !product) { loadReviews(); if (sideChat()) refreshRepos(); }
  if (roleShown !== state.role) { roleShown = state.role; cxInfo.clear(); cxTexts.clear(); } // what a project says changes with it
  // First load: the role arrives after the page, so the tab you used last (or the role's own) opens now.
  if (proFirst && proRole() && (localStorage.getItem("panelSbTab") || firstTab()) === "pro") setSbTab("pro", false);
  proFirst = false;
}
let proFirst = true, roleShown = "";
