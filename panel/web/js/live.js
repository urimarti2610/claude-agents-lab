// ---------- live updates & alerts ----------
function beep() { try { const c = new AudioContext(), o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; g.gain.value = .07; o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + .18); } catch {} }
// Page in front: a toast only. Page hidden or another window focused: system notification with sound.
// cat: it also stays in the bell under that category (see INBOX_CATS); without one it does not.
// stay: "success" (a task finished) or "warning" (a task needs you). Its toast has "Abrir" and stays until that task
// is opened, gets back to work or is archived, so it is not missed while you look at another project; when the page
// is not in front it is there too when you come back.
function alertUser(title, body, id, cat, stay) {
  if (id && current?.id !== id) { attention.add(id); renderSide(); }
  const text = `${title}${body ? " · " + body : ""}`;
  if (cat) inboxAdd({ kind: "info", cat, text, act: id ? { chat: id } : null }, false);
  if (stay && id) showToast(text, Infinity, stay, { label: L("notifications.open"), fn: () => openChat(id) }, id);
  if (document.visibilityState === "visible" && document.hasFocus()) { if (!(stay && id)) toast(text, 5000, "info"); return; }
  if ("Notification" in window && Notification.permission === "granted") { const n = new Notification(title, { body, tag: id }); n.onclick = () => { window.focus(); openChat(id); }; }
  beep();
}
// When each task last had news. What was asked of the server before that is older than what is already here.
const liveAt = new Map();
function keepLive(list, now, since) {
  const newer = (id) => liveAt.get(id) > since, out = list.filter((c) => !newer(c.id));
  return [...out, ...now.filter((c) => newer(c.id)).map((c) => ({ ...list.find((x) => x.id === c.id), ...c }))];
}
const crewAt = new Map(); // the same, for each project's team
async function refreshState() {
  const since = performance.now(), s = await api("/api/state");
  s.chats = keepLive(s.chats, state.chats || [], since); for (const [p, t] of crewAt) if (t > since) s.crews[p] = state.crews[p]; state = s; state.ready = true; applyEditor(); applyRoot(); applyRole(); applyPages(); renderSide(); }

const handed = (c) => JSON.stringify([c?.delivery?.prs?.map((p) => p.url + p.state), c?.delivery?.ticket?.status]);
const es = new EventSource("/api/events");
es.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.type === "account") {
    // Signed in to Claude Code with another account: limits and models are that one's now.
    refreshUsage(); loadModels();
    if (msg.signedIn) toast(L("alerts.switched_claude_accounts_limits_models"), 5000, "info");
    return;
  }
  if (msg.type === "phonePaired") return phonePaired(msg.name);
  if (msg.type === "claudeUpdated") {
    // A new Claude Code may offer other models: the selectors show what it offers now.
    loadModels(); toast(L("alerts.claude_code_updated_v", { v: msg.version }), 5000, "info");
    return;
  }
  if (msg.type === "copiesRemoved") {
    // Merged copies the panel deleted by itself: said, so no folder goes away without a word.
    toast(L("alerts.merged_copies_deleted_l", { l: msg.names.join(", ") }), 8000, "info");
    refreshState().catch(() => {});
    return;
  }
  if (msg.type === "qualityPublished") {
    // Saved from a folder with no task: the PR's outcome has no conversation to land in.
    if (msg.entry) toast(msg.entry.text, msg.entry.t === "error" ? "error" : "success");
    if (msg.id === qualFor && $("#qualDlg").open)
      qualApi().then((d) => { qualData = d; if (!document.querySelector("#qualBody > .qform")) renderQualList(); }, () => {});
    return;
  }
  if (msg.type === "chat" && msg.chat?.id === qualFor && qualData?.publish?.state === "running" && $("#qualDlg").open)
    qualApi().then((d) => { if (d.publish?.state === "running" || !$("#qualDlg").open) return; qualData = d; if (!document.querySelector("#qualBody > .qform")) renderQualList(); }, () => {});
  if (msg.security) {
    const s = msg.security;
    alertUser(L(s.count > 1 ? "alerts.p_n_new_vulnerabilities" : "alerts.p_n_new_vulnerability", { p: s.project, n: s.count }), `${s.top.severity} · ${s.top.package}: ${s.top.summary || ""}`);
    if (ghShows(s.project)) refreshGh(true);
    lnSec.at = 0; lnSecDraw();
    return;
  }
  if (msg.autoMerged) {
    // GitHub merged a PR left to auto-merge from here: its Jira ticket moved as if merged here.
    const a = msg.autoMerged, j = a.jiraStatus ? ` · ${a.jiraKey} → ${a.jiraStatus}` : a.jiraError ? ` · Jira: ${a.jiraError}` : a.jiraNote ? ` · ${a.jiraNote}` : "";
    alertUser(L("github.n_auto_merged", { n: a.number }) + j, a.repo);
    if (ghShows(a.project)) refreshGh(true);
    jiraChanged();
    return;
  }
  if (msg.reviews) {
    const r = msg.reviews;
    alertUser(L(r.count > 1 ? "common.n_prs_need_review" : "common.pr_needs_review", { n: r.count }), `${r.top.repo}#${r.top.number} · ${r.top.title}`);
    loadReviews();
    return;
  }
  if (msg.type === "prepare") { if (pendingTasks.has(msg.token)) pendingSet(msg.token, { pct: msg.pct }); return; }
  if (msg.type === "agentStep") {
    const a = current?.id === msg.chatId && current.agents?.[msg.agentId];
    if (a) { (a.steps ||= []).push(msg.step); changedRows.add(msg.agentId); queueChatPaint(); }
    return;
  }
  if (msg.type === "crew") return crChanged(msg);
  if (msg.type === "signals") { msg.project ? signalsChanged(msg.project, msg.signals) : loadSignals(); return; }
  const { chat, entry, update } = msg;
  if (!chat) return; // something newer than this page
  liveAt.set(chat.id, performance.now());
  const i = state.chats.findIndex((c) => c.id === chat.id);
  // The task opened a PR or its ticket moved: the path and its GitHub tab show it at once.
  if (i >= 0 && !chat.archived && handed(state.chats[i]) !== handed(chat)) setTimeout(() => { jiraChanged(); if (ghShows(chat.project)) refreshGh(true); });
  if (chat.archived) { if (i >= 0) state.chats.splice(i, 1); }
  else if (i >= 0) state.chats[i] = { ...state.chats[i], ...chat }; else state.chats.push(chat);
  const prev = lastStatus[chat.id]; lastStatus[chat.id] = chat.status;
  const watching = current?.id === chat.id && document.hasFocus();
  // The team that works by itself says what matters on its own (crew.js), not each of its tasks.
  if (prev && prev !== chat.status && !watching && !chat.crew?.alone) {
    if (chat.status === "waiting") alertUser(L("alerts.p_needs", { p: chat.project }), noEmoji(chat.pending?.title) || chat.title, chat.id, "ask", "warning");
    else if (chat.status === "idle" && prev === "working") alertUser(L("common.p_done", { p: chat.project }), chat.title, chat.id, null, "success");
  }
  // Answered (or no longer asking), back at work or archived: its toast is old news.
  if (chat.status === "working" || chat.archived || (prev === "waiting" && chat.status !== "waiting")) closeTaskToasts(chat.id);
  if (prev === "working" && chat.status === "idle") { mascotParty(chat); refreshUsage(); if (current?.id === chat.id) refreshRepos(); }
  if (current?.id === chat.id) {
    // Chat updates carry the subagents without their steps: keep the ones already here.
    const agents = chat.agents && Object.fromEntries(Object.entries(chat.agents).map(([k, a]) => [k, { ...a, steps: current.agents?.[k]?.steps || [] }]));
    for (const [k, a] of Object.entries(agents || {})) { const o = current.agents?.[k]; if (!o || o.status !== a.status || o.tokens !== a.tokens || o.summary !== a.summary || o.tools !== a.tools) changedRows.add(k); }
    const moved = repoInView(current) !== repoInView(chat) || String(reposOf(current)) !== String(reposOf(chat));
    Object.assign(current, chat, agents ? { agents } : {});
    if (moved) repoChanged();
    if (entry) current.log.push(entry);
    if (update) { const t = current.log.find((x) => x.id === update.id); if (t) { Object.assign(t, update); changedRows.add(update.id); } }
    queueChatPaint();
  }
  // Not put off with each change: with a task writing all the time, the others would never be drawn again.
  es._t ||= setTimeout(() => { es._t = 0; renderSide(); }, 150);
};
// A phone cuts it every time the screen goes off: on coming back, what happened meanwhile is read again.
let esDropped = false;
es.onerror = () => { esDropped = true; if (!document.hidden) toast(L("alerts.lost_connection_panel_retrying"), 4000, "warning"); };
es.onopen = async () => {
  if (!esDropped) return;
  esDropped = false;
  try {
    await refreshState();
    const id = current?.id; if (!id) return;
    const since = performance.now(), chat = await api(`/api/chats/${id}?tail=${LOG_TAIL}`);
    if (current?.id === id && !(liveAt.get(id) > since)) { current = chat; renderChat(); }
  } catch {}
};

$("#notifBtn").onclick = async () => { await Notification.requestPermission(); updNotif(); };
function updNotif() { $("#notifBtn").hidden = !("Notification" in window) || Notification.permission === "granted"; }
updNotif();
refreshUsage();
setInterval(refreshUsage, 120_000);
setInterval(() => ghOnScreen() && !document.hidden && refreshGh(), 60_000);
setInterval(() => { renderSide(); if (current) renderHeader(); }, 30_000);
// Git moves on its own (Claude, the terminal): read it often while a task works, GitHub once a minute.
setInterval(() => current?.status === "working" && refreshRepos(false), 10_000);
setInterval(() => sideChat() && refreshRepos(), 60_000);
addEventListener("focus", () => refreshRepos());

