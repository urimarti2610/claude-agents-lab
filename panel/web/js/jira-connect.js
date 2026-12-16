// ---------- Jira connection (top bar) ----------
let jiraStatus = { configured: false };
function setJiraStatus(st) {
  jiraStatus = st;
  $("#jiraDot").classList.toggle("on", !!st.configured);
  $("#jiraBtnLabel").textContent = st.configured ? "Jira" : L("common.connect_jira");
  $("#jiraBtn").title = st.configured ? L("jira.jira_connected_s", { s: st.site }) : L("common.connect_jira");
  renderTabs();
  // First time: the tab you used last (GitHub excepted: it doesn't open by itself). Later: stay where you are.
  const want = jiraFirst ? localStorage.getItem("panelSbTab") || firstTab() : sbTab; jiraFirst = false;
  setSbTab(want === "gh" && sbTab !== "gh" ? "det" : want, false);
}
let jiraFirst = true;
async function loadJiraStatus() { try { setJiraStatus(await api("/api/jira/status")); } catch {} }
$("#jiraBtn").onclick = () => {
  const on = jiraStatus.configured;
  $("#jiraConnect").hidden = on; $("#jiraConnected").hidden = !on;
  $("#jDisconnect").hidden = !on; $("#jSave").hidden = on;
  $("#jiraWho").textContent = on ? L("jira.connected_s_e", { s: jiraStatus.site, e: jiraStatus.email }) : "";
  for (const i of ["#jSite", "#jEmail", "#jToken"]) $(i).required = !on;
  if (!on) { $("#jSite").value = jiraStatus.site || ""; $("#jToken").value = ""; }
  $("#jiraDlg").showModal();
  if (!on) ($("#jSite").value ? $("#jEmail") : $("#jSite")).focus();
};
$("#jSave").onclick = async (e) => {
  e.preventDefault();
  if (!$("#jiraForm").reportValidity()) return;
  $("#jSave").disabled = true;
  try {
    const r = await api("/api/jira/config", { site: $("#jSite").value, email: $("#jEmail").value, token: $("#jToken").value });
    $("#jToken").value = "";
    $("#jiraDlg").close();
    toast(L("jira.jira_connected_n", { n: r.name }));
    await loadJiraStatus(); setSbTab($("#sbtJira").hidden && pagesOn() ? "ctx" : "jira"); // not linked yet: that is in Contexto
  } catch (err) { toast(err.message, 6000, "error"); }
  finally { $("#jSave").disabled = false; }
};
$("#jDisconnect").onclick = async () => {
  try { await api("/api/jira/disconnect", {}); $("#jiraDlg").close(); toast(L("jira.jira_disconnected")); await loadJiraStatus(); } catch (err) { toast(err.message, "error"); }
};
$("#jiraDlg").addEventListener("close", () => { $("#jToken").value = ""; });
loadJiraStatus();
document.addEventListener("click", (ev) => { const d = $("#foldMenu"); if (d.open && !d.contains(ev.target)) d.open = false; });

