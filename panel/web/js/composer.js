if (TOUCH) $("#text").rows = 1; // it grows as you write; until then the room is for the conversation
function autosize() { const t = $("#text"); t.style.height = "auto"; t.style.height = Math.min(260, t.scrollHeight + 2) + "px"; }
$("#text").addEventListener("input", (e) => { autosize(); saveDraft(); histMark(/^delete/.test(e.inputType) ? "del" : /^insert(Text|CompositionText)?$/.test(e.inputType) ? "type" : ""); });
$("#text").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendText(); } });
$("#sendBtn").onclick = sendText;
$("#newText").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); $("#createBtn").click(); } });

// Permission modes (same as Shift+Tab in the terminal).
const MODES = [
  ["default", L("common.ask"), L("chat.asks_before_changing_files_running")],
  ["acceptEdits", L("common.accept_edits"), L("chat.edits_files_without_asking_still")],
  ["auto", "Auto", L("chat.decides_what_safe_own_asks")],
  ["plan", L("common.plan_only"), L("chat.researches_proposes_plan_touches_nothing")],
];
for (const sel of [$("#mode"), $("#newMode")]) for (const [v, label, help] of MODES) { const o = el("option", null, (sel.id === "mode" ? "" : L("chat.mode")) + label); o.value = v; o.title = help; sel.append(o); }
$("#mode").addEventListener("change", async (e) => {
  if (!current) { e.target.className = "m-" + e.target.value; e.target.blur(); return; } // empty task: used when it's created
  try { const r = await api(`/api/chats/${current.id}/mode`, { mode: e.target.value }); current.mode = r.mode; toast(MODES.find((m) => m[0] === r.mode)?.[2] || L("chat.mode_changed"), 4000, "info"); }
  catch (err) { toast(err.message, 6000, "error"); }
  renderHeader(); e.target.blur();
});
$("#title").addEventListener("change", () => api(`/api/chats/${current.id}/rename`, { title: $("#title").value }).catch((e) => toast(e.message, "error")));
$("#title").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } });
$("#title").addEventListener("input", (e) => { if (/\n/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*\n\s*/g, " "); fitTitle(); }); // pasted lines: a name is one
$("#stopBtn").onclick = $("#stopItem").onclick = () => api(`/api/chats/${current.id}/stop`, {}).catch((e) => toast(e.message, "error"));
$("#termBtn").onclick = () => api(`/api/chats/${current.id}/terminal`, {}).then(() => toast(L("chat.opening_terminal"), "info")).catch((e) => toast(e.message, 5000, "error"));
async function archiveChat(id) {
  const c = state.chats.find((x) => x.id === id) || (current?.id === id ? current : null), x = (c?.title || "").replace(JIRA_IN_TITLE, "") || c?.title || L("left_panel.untitled");
  try {
    const r = await api(`/api/chats/${id}/archive`, {});
    const was = current?.id === id ? current.project : null;
    // Its copy (worktree) is deleted with it, unless it has changes not committed: then it stays, and says why.
    await refreshState();
    const kept = r.kept?.length, undo = { label: L("common.undo"), fn: () => unarchiveChat(id, !!was) };
    showToast(kept ? L("chat.task_archived_separate_copy_stays", { x, r: r.kept[0].reason }) : L("chat.task_archived", { x }), kept ? 8000 : 4000, kept ? "info" : "success", undo);
    // Archiving the open task: its folder stays open.
    if (was && current?.id === id) openProject(was);
    else jiraChanged(false); // its ticket keeps the link, now as archived
  } catch (e) { toast(e.message, 5000, "error"); }
}
// Back to the list, with its copy and branch. `open`: go to it too (it was the one on screen).
async function unarchiveChat(id, open) {
  try {
    const r = await api(`/api/chats/${id}/unarchive`, {});
    await refreshState();
    if (open || current?.id === id) await openChat(id); else jiraChanged(false);
    toast(L(r.gone ? "github.task_reactivated_but_claude_no" : "chat.task_reactivated"), r.gone ? 8000 : 0, r.gone ? "warning" : "success");
  } catch (e) { toast(e.message, 6000, "error"); }
}
$("#archBtn").onclick = () => current && archiveChat(current.id);
$("#unarchBtn").onclick = async () => {
  if (!current?.archived) return;
  const id = current.id, b = $("#unarchBtn"); b.disabled = true;
  await unarchiveChat(id);
  b.disabled = false;
};

