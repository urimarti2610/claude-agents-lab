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
$("#stopBtn").onclick = () => api(`/api/chats/${current.id}/stop`, {}).catch((e) => toast(e.message, "error"));
$("#termBtn").onclick = () => api(`/api/chats/${current.id}/terminal`, {}).then(() => toast(L("chat.opening_terminal"), "info")).catch((e) => toast(e.message, 5000, "error"));
async function archiveChat(id) {
  try {
    const r = await api(`/api/chats/${id}/archive`, {});
    const was = current?.id === id ? current.project : null;
    // Its copy (worktree) is deleted with it, unless it has changes not committed: then it stays, and says why.
    await refreshState();
    if (r.kept?.length) toast(L("chat.task_archived_separate_copy_stays", { r: r.kept[0].reason }), 8000, "info");
    else toast(L("chat.task_archived"));
    // Archiving the open task: its folder stays open, to look at its PRs, Actions and Jira calmly.
    if (was && current?.id === id) openProject(was);
    else refreshJira(); // its ticket keeps the link, now as archived
  } catch (e) { toast(e.message, 5000, "error"); }
}
$("#archBtn").onclick = () => current && archiveChat(current.id);
$("#unarchBtn").onclick = async () => {
  if (!current?.archived) return;
  const id = current.id, b = $("#unarchBtn"); b.disabled = true;
  try { await api(`/api/chats/${id}/unarchive`, {}); await refreshState(); if (current?.id === id) await openChat(id); toast(L("chat.task_reactivated")); }
  catch (e) { toast(e.message, 6000, "error"); }
  finally { b.disabled = false; }
};

