// ---------- undo and fork ----------
async function undoFrom(e) {
  const id = current.id;
  let r;
  try { r = await api(`/api/chats/${id}/rewind`, { uuid: e.uuid, dryRun: true }); } catch (err) { return toast(err.message, 6000, "error"); }
  if (!r.files.length) return toast(L("chat.no_file_changed_since_message"), 4000, "info");
  $("#undoWhat").textContent = L("chat.these_go_back_how_before", { m: e.text.slice(0, 80), n: r.files.length, a: r.insertions, d: r.deletions });
  $("#undoFiles").replaceChildren(...r.files.map((f) => el("li", null, f)));
  $("#undoGo").onclick = async (ev) => {
    ev.preventDefault(); $("#undoGo").disabled = true;
    try { const x = await api(`/api/chats/${id}/rewind`, { uuid: e.uuid }); toast(L("chat.undone_n_files_restored", { n: x.files.length }), 4000, "success"); $("#undoDlg").close(); }
    catch (err) { toast(err.message, 6000, "error"); }
    $("#undoGo").disabled = false;
  };
  $("#undoDlg").showModal();
}
async function forkTask(body, text) {
  const from = current.id;
  try {
    const r = await api(`/api/chats/${from}/fork`, body);
    await refreshState(); await openChat(r.id); location.hash = r.id;
    // From a message: it waits in the box, to send as is or change it.
    if (text) { $("#text").value = text; autosize(); histMark(); $("#text").focus(); }
    toast(L("chat.task_forked_original_unchanged"), 4000, "success");
  } catch (err) { toast(err.message, 6000, "error"); }
}
const forkFrom = (e) => forkTask({ uuid: e.uuid }, e.text);
$("#forkBtn").onclick = () => { $("#moreMenu").open = false; if (current) forkTask({}); };

// ---------- preferences for new tasks ----------
const wantWorktree = (busy) => prefs.worktree === "always" || (prefs.worktree === "busy" && busy);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]);
