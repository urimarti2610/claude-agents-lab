async function saveProjLang() {
  const map = state.publishLang || {};
  const changed = [...document.querySelectorAll("#pProjects select[data-lang]")].filter((s) => s.value !== (map[s.dataset.lang] || ""));
  for (const s of changed) {
    try { await api("/api/projects/lang", { project: s.dataset.lang, lang: s.value }); }
    catch (e) { toast(L("preferences.couldnt_save_language_p_e", { p: s.dataset.lang, e: e.message }), 6000, "error"); }
  }
  if (changed.length) await refreshState().catch(() => {});
}
async function saveProjQualityPr() {
  const changed = [...document.querySelectorAll("#pProjects select[data-qualpr]")].filter((s) => (s.value === "auto") !== (state.qualityAutoPr?.[s.dataset.qualpr] !== false));
  for (const s of changed) {
    try { await api("/api/projects/quality-pr", { project: s.dataset.qualpr, auto: s.value === "auto" }); }
    catch (e) { toast(`${s.dataset.qualpr}: ${e.message}`, 6000, "error"); }
  }
  if (changed.length) { await refreshState().catch(() => {}); if (current) renderQuality(current); }
}
$("#pRootBtn").onclick = () => pickRoot();
$("#pSetup").onclick = () => { $("#prefsDlg").close(); openSetup(); };
$("#pSave").onclick = async () => {
  await saveSuggest();
  await saveArchiveDays();
  await saveProjLang();
  await saveProjQualityPr();
  await saveProjDoc();
  prefs = { model: $("#pModel").value, autoModel: $("#pAuto").value, autoAccept: $("#pAutoAccept").value === "auto", effort: $("#pEffort").value, mode: $("#pMode").value, worktree: $("#pWorktree").value, plus: $("#pPlus").value, merge: $("#pMerge").value, mascot: $("#pMascot").value === "on" };
  localStorage.setItem("panelPrefs", JSON.stringify(prefs));
  chatText = readChatText(); localStorage.setItem("panelChatText", JSON.stringify(chatText));
  if (keysDraft) { keys = keysDraft; localStorage.setItem("panelKeys", JSON.stringify(keys)); keyHints(); }
  if ($("#pLang").value !== LANG) { localStorage.setItem("panelLang", $("#pLang").value); location.reload(); return; }
  toast(L("preferences.preferences_saved")); renderSide();
};
// "+" on a project: a new empty task right away, with the saved defaults.
async function quickNew(project, btn) {
  const p = state.projects.find((x) => x.name === project);
  const busy = state.chats.some((c) => c.project === project);
  const worktree = !!p?.branch && wantWorktree(busy);
  if (btn) btn.disabled = true;
  try {
    const { id } = await api("/api/chats", { project, mode: prefs.mode, ...newModel(), worktree });
    await refreshState(); openChat(id); location.hash = id;
    toast(L(worktree ? "preferences.new_task_own_copy" : "common.new_task"));
  } catch (e) { toast(e.message, 6000, "error"); }
  finally { if (btn) btn.disabled = false; }
}

