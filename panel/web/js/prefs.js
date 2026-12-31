$("#spendBtn").onclick = () => { $("#spendDlg").showModal(); loadSpend(); };
$("#spendDays").onchange = loadSpend;
$("#prefsBtn").onclick = () => {
  if (!$("#pMode").options.length) for (const [v, label, help] of MODES) { const o = el("option", null, label); o.value = v; o.title = help; $("#pMode").append(o); }
  fillModels($("#pModel"), prefs.model); fillEfforts($("#pEffort"), prefs.model, prefs.effort); fillAuto($("#pAuto"), prefs.autoModel); $("#pAutoAccept").value = prefs.autoAccept ? "auto" : "ask"; $("#pSuggest").value = state.suggestNearLimit ? "on" : "off"; $("#pDeptReview").value = state.deptReview || "auto"; fillTeamsPc();
  for (const o of $("#pArchiveDays").options) if (o.value !== "0") o.textContent = L("preferences.after_n_days", { n: o.value });
  fillEditors();
  $("#pArchiveDays").value = String(state.archiveDays);
  $("#pLang").value = LANG; $("#pMode").value = prefs.mode; $("#pWorktree").value = prefs.worktree; $("#pMerge").value = prefs.merge; $("#pMascot").value = prefs.mascot === false ? "off" : "on";
  keysDraft = JSON.parse(JSON.stringify(keys)); recording = null; renderKeys();
  chatTextControls(chatText);
  renderVersion(); $("#pUpdMsg").textContent = "";
  ctxNews.clear(); renderPrefProjects(); renderRoleDoc(); renderTeam(); loadBoards();
  $("#prefsDlg").showModal();
};
// Preferences tabs: click, or arrows / Home / End on the list (vertical, and horizontal when the window is narrow).
const prefTabs = [...document.querySelectorAll("#prefsNav [role=tab]")];
function prefsTab(t, focus) {
  for (const x of prefTabs) {
    const on = x === t;
    x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1;
    $("#" + x.getAttribute("aria-controls")).hidden = !on;
  }
  $(".prefspanes").scrollTop = 0;
  if (focus) t.focus();
}
for (const t of prefTabs) t.onclick = () => prefsTab(t);
$("#prefsNav").addEventListener("keydown", (e) => {
  const i = prefTabs.indexOf(document.activeElement); if (i < 0) return;
  const n = prefTabs.length, j = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: n - 1 }[e.key];
  if (j === undefined) return;
  e.preventDefault(); prefsTab(prefTabs[(j + n) % n], true);
});
