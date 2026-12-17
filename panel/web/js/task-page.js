// ---------- task page ----------
// Each task keeps its own unsent text, and so does an open folder's empty task (until its first message creates it).
const draftKey = (id) => "panelDraft:" + id;
const draftId = () => current?.id || (projView ? "project:" + projView : null);
function saveDraft() {
  const id = draftId(); if (!id) return;
  const v = $("#text").value;
  if (v.trim()) localStorage.setItem(draftKey(id), v); else localStorage.removeItem(draftKey(id));
}
function loadDraft() {
  const id = draftId();
  let v = id ? localStorage.getItem(draftKey(id)) : null;
  // A draft left by a link (importDrafts) lives on the task: copy it here once, then this window's own draft rules.
  if (v == null && current?.draft && !localStorage.getItem("panelDraftUsed:" + current.id)) {
    v = current.draft; localStorage.setItem(draftKey(current.id), v); localStorage.setItem("panelDraftUsed:" + current.id, "1");
  }
  $("#text").value = v || ""; autosize(); histReset();
}

// Undo/redo for the box you write to Claude. The page also changes its text (send, a / command, a suggestion,
// another task's draft), and the browser's own undo forgets everything at each of those; this history doesn't,
// so Ctrl+Z also brings back what you just sent.
const textHist = { stack: [], i: -1, at: 0, kind: "" };
const textSnap = () => { const t = $("#text"); return { v: t.value, s: t.selectionStart, e: t.selectionEnd }; };
function histReset() { textHist.stack = [textSnap()]; textHist.i = 0; textHist.kind = ""; }
// After every change: typing in one go (same kind, under a second apart) is one step; anything else a new one.
function histMark(kind = "") {
  const h = textHist, snap = textSnap(), now = Date.now();
  if (h.stack[h.i]?.v === snap.v) { h.stack[h.i] = snap; return; }
  h.stack.length = h.i + 1;
  if (kind && kind === h.kind && now - h.at < 1000 && h.i > 0) h.stack[h.i] = snap;
  else { h.stack.push(snap); h.i++; }
  if (h.stack.length > 200) { h.stack.shift(); h.i--; }
  h.at = now; h.kind = kind;
}
function histStep(d) {
  const h = textHist, snap = h.stack[h.i + d]; if (!snap) return;
  h.i += d; h.kind = "";
  const t = $("#text"); t.value = snap.v; t.setSelectionRange(snap.s, snap.e);
  autosize(); saveDraft(); renderSuggest(); hideCmdPop();
}

// The conversation follows its end while new text arrives, until the user scrolls up;
// scrolling back to the end (or "Ir al final") follows again.
let follow = true, userScrollAt = -Infinity; // not 0: in the page's first second that would count as a scroll of yours
function toEnd() { const sc = $("#scroller"); sc.scrollTop = sc.scrollHeight; }
function updToBottom() {
  const sc = $("#scroller"), gap = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
  if (gap < 40) follow = true;
  // Only a scroll the user made stops following: the page growing or shrinking does not.
  else if (performance.now() - userScrollAt < 1000) follow = false;
  $("#toBottom").hidden = gap < 120;
}
$("#scroller").addEventListener("scroll", updToBottom, { passive: true });
for (const ev of ["wheel", "touchmove", "pointerdown", "keydown"])
  $("#scroller").addEventListener(ev, () => { userScrollAt = performance.now(); }, { passive: true });
// Text, images and folded rows can grow after they are painted, and the composer can take room.
new ResizeObserver(() => { if (follow) toEnd(); }).observe($("#log"));
new ResizeObserver(() => { if (follow) toEnd(); }).observe($("#scroller"));
// The right panel scrolls on its own, as tall as the conversation's visible area.
new ResizeObserver(([e]) => $("#scroller").style.setProperty("--sc-h", e.contentRect.height + "px")).observe($("#scroller"));
$("#toBottom").onclick = () => { follow = true; userScrollAt = -Infinity; const sc = $("#scroller"); sc.scrollTo({ top: sc.scrollHeight, behavior: "smooth" }); };

// Opening another task: right away, drop what the side panel shows of the previous one (another project's Jira,
// another repo's GitHub, its context and tokens) instead of leaving it there until the new data arrives.
function sideSwitching(next) {
  $("#sbContext").replaceChildren(); $("#sbTokens").replaceChildren(); $("#sbExt").replaceChildren();
  $("#sbDetails").setAttribute("aria-busy", "true");
  if (!next) return;
  if (jiraFor !== next.project) {
    jiraSeq++; jiraFor = null;
    $("#jiraBody").replaceChildren(loading(L("common.loading"))); $("#cntJira").hidden = true;
  }
  if (proProject !== next.project) { proSeq++; proKey = ""; $("#proSub").textContent = next.project; $("#proBody").replaceChildren(loading(L("common.loading"))); }
  const want = ghWant(next);
  if (ghFor !== next.project + "\n" + want) {
    ghSeq++; ghFor = null;
    $("#ghBody").replaceChildren(loading(L("common.loading"))); $("#ghRepos").hidden = true; ghTabState("loading");
  } else setBusy(ghRefresh, $("#ghBody"), true); // same repo: dimmed until it's redrawn for this task
}
// An open folder with no task selected: the right panel shows that project's GitHub and Jira.
let projView = null;
function sideChat() { return current || (projView ? { id: "project:" + projView, project: projView, repo: "", pseudo: true } : null); }
function openProject(p) {
  saveDraft();
  sideSwitching({ id: "project:" + p, project: p });
  $("#sbDetails").setAttribute("aria-busy", "false");
  current = null; projView = p; pageOpened(p); location.hash = pageNow.name === "proyecto" ? "p/" + encodeURIComponent(p) : "";
  $("#composer").classList.remove("archived"); $("#archBar").hidden = true; // left by a task just archived
  closeGitMenu(); renderAgentsSide(); // the dock and the "Subagentes" list belonged to the task left behind
  if (termUI.open) { $("#termPane").hidden = true; $("#mainWrap").classList.remove("withTerm"); }
  $("#welcome").hidden = true; $("#main").hidden = false; $("#main").classList.add("projmode");
  identicon($("#heroAvatar"), p); $("#heroProject").textContent = p;
  // An empty task: just the box to write in. The task is created with the first message.
  loadDraft(); $("#pending").replaceChildren(); $("#toBottom").hidden = true; $("#suggest").hidden = true; hideCmdPop();
  $("#mode").value = prefs.mode; $("#mode").className = "m-" + prefs.mode;
  fillModels($("#model"), prefs.model); fillEfforts($("#effort"), prefs.model, prefs.effort); folderModelPicked = false;
  $("#sbAgentsBox").hidden = true; renderDetails({ project: p }); renderProjectQuality(p);
  if (!narrow.matches && $("#scroller").classList.contains("noside")) setRight(true);
  renderSide(); refreshRepos(); refreshJira(); refreshGh(); refreshProject(); $("#text").focus();
}
function closeFolder(p) {
  openFolders.delete(p); localStorage.setItem("panelOpenFolders", JSON.stringify([...openFolders]));
  if (projView === p) { projView = null; $("#main").classList.remove("projmode"); $("#main").hidden = true; $("#welcome").hidden = false; }
  renderSide();
}
async function openChat(id) {
  if (attention.delete(id)) renderSide();
  closeTaskToasts(id);
  if (current?.id !== id) saveDraft();
  const switching = current?.id !== id; let opened;
  if (switching) sideSwitching(state.chats.find((c) => c.id === id));
  try {
    // News that arrived while it was being read are not in it: once more, and then the last known status counts.
    for (let i = 0, since; i < 3 && !(since && !(liveAt.get(id) > since)); i++) { since = performance.now(); opened = await api(`/api/chats/${id}?tail=${LOG_TAIL}`); }
    current = opened;
  }
  catch (e) { $("#sbDetails").setAttribute("aria-busy", "false"); if (current) { refreshJira(); refreshGh(); refreshProject(); } return toast(e.message, "error"); }
  $("#sbDetails").setAttribute("aria-busy", "false");
  location.hash = id;
  projView = null; $("#main").classList.remove("projmode"); pageOpened(current.project);
  $("#welcome").hidden = true; $("#main").hidden = false;
  setTab("conv"); renderChat(true); renderSide(); refreshRepos(); refreshJira(); refreshGh(); refreshProject(); loadDraft(); updToBottom(); $("#text").focus();
  if (termUI.open) { $("#termPane").hidden = false; $("#mainWrap").classList.add("withTerm"); $("#consoleBtn").setAttribute("aria-pressed", "true"); termEnsure(); termAttach(); }
}
function setTab(t) {
  $("#tabConv").setAttribute("aria-selected", String(t === "conv"));
  $("#tabAsks").setAttribute("aria-selected", String(t === "asks"));
  $("#log").hidden = t !== "conv"; $("#askTab").hidden = t !== "asks";
}
$("#tabConv").onclick = () => { setTab("conv"); renderLog(true); };
$("#tabAsks").onclick = () => setTab("asks");

