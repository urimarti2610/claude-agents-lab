// ---------- drafts from a link ----------
// Another local tool (e.g. an analytics dashboard) opens /#drafts=<base64url of UTF-8 JSON> to leave one new task per
// project with its text written but not sent: { from, items: [{ project, title, text }] }. Any page can build such a
// link, so nothing happens until the person reads the list here and confirms; even then nothing is sent to Claude.
const DRAFT_LINK = "#drafts=", DRAFT_ITEMS = 30;
function readDraftLink() {
  if (!location.hash.startsWith(DRAFT_LINK)) return null;
  const raw = location.hash.slice(DRAFT_LINK.length);
  history.replaceState(null, "", location.pathname + location.search);
  try {
    const bin = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
    const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
    const items = (Array.isArray(data.items) ? data.items : []).slice(0, DRAFT_ITEMS)
      .filter((it) => it && typeof it.project === "string" && typeof it.text === "string" && it.text.trim())
      .map((it) => ({ project: it.project, title: String(it.title || "").slice(0, 80), text: it.text.slice(0, 150_000) }));
    return items.length ? { from: String(data.from || "").slice(0, 80), items } : null;
  } catch { toast(L("drafts.drafts_link_cannot_read"), "error"); return null; }
}
async function importDrafts() {
  const d = readDraftLink();
  if (!d) return;
  const known = new Set(state.projects.map((p) => p.name));
  const ok = d.items.filter((it) => known.has(it.project));
  $("#draftsWhat").textContent = d.from ? L("drafts.wants_leave_n_drafts_check", { from: d.from, n: d.items.length })
    : L("drafts.link_wants_leave_n_drafts", { n: d.items.length });
  $("#draftsList").replaceChildren(...d.items.map((it) => {
    const li = el("li", known.has(it.project) ? "" : "skip");
    li.append(el("b", null, it.project + (it.title ? " · " + it.title : "")),
      el("span", null, known.has(it.project) ? short1(it.text, 220) + " · " + L("drafts.n_characters", { n: it.text.length }) : L("drafts.not_d_skipped", { d: state.root || "~/dev" })));
    return li;
  }));
  $("#draftsGo").disabled = !ok.length;
  const dlg = $("#draftsDlg");
  dlg.returnValue = "";
  dlg.showModal();
  await new Promise((r) => dlg.addEventListener("close", r, { once: true }));
  if (dlg.returnValue !== "ok") return;
  const ids = [];
  for (const it of ok) {
    try { ids.push((await api("/api/chats", { project: it.project, title: it.title, draft: it.text })).id); }
    catch (e) { toast(`${it.project}: ${e.message}`, "error"); }
  }
  if (!ids.length) return;
  await refreshState();
  openChat(ids[0]);
  toast(ids.length === 1 ? L("drafts.1_task_created_draft_nothing") : L("drafts.n_tasks_created_their_draft", { n: ids.length }), 6000, "success");
}
const short1 = (s, n) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

// A direct link #id opens the task, also an archived one (read only, with "Reactivar"). An id that
// no longer exists is ignored without a message: it may be an old link.
async function openFromHash(id) {
  if (!id || id === current?.id) return;
  if (state.chats.some((c) => c.id === id)) return openChat(id);
  try { if ((await api(`/api/chats/${encodeURIComponent(id)}?tail=1`)).archived && location.hash.slice(1) === id) openChat(id); } catch {}
}
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith(DRAFT_LINK)) return void importDrafts();
  if (!pageFromHash(location.hash)) openFromHash(location.hash.slice(1));
});

// Self-update when the app opens: if main has something new, pull it and restart the server, with the window covered meanwhile.
// Wait for a new server (another start time), then reload the page with it.
// The reload after a new version leaves a note, read on the next load, so the bell says what came in.
const UPDATED_KEY = "panelUpdated";
const markUpdated = (commits, from, to) => localStorage.setItem(UPDATED_KEY, JSON.stringify({ commits: commits || 0, from, to }));
(() => {
  let u; try { u = JSON.parse(localStorage.getItem(UPDATED_KEY) || "null"); } catch {}
  if (!u) return;
  localStorage.removeItem(UPDATED_KEY);
  inboxAdd({ kind: "success", cat: "system", text: u.from && u.to && u.from !== u.to ? L("drafts.claude_panel_updated_b", { a: u.from, b: u.to }) : u.commits ? L("drafts.claude_panel_updated_n_new", { n: u.commits }) : L("drafts.claude_panel_updated_new_version") }, false);
})();
async function waitNewServer(started) {
  const t0 = Date.now();
  while (Date.now() - t0 < 30_000) {
    await new Promise((ok) => setTimeout(ok, 700));
    try { const s = await fetch("/api/state", { cache: "no-store" }).then((x) => x.json()); if (s.started && s.started !== started) return location.reload(); } catch {}
  }
  $("#updating").hidden = true;
  toast(L("drafts.server_didnt_come_back_30"), "error");
}
function showUpdating(text) {
  $("#updatingMsg").textContent = text;
  $("#updatingIcon").replaceChildren(oct("sync", "spin"));
  $("#updating").hidden = false;
}
// The version this server runs, in Preferences: its release tag (one per push to main), linked to the release notes.
function renderVersion() {
  const v = state.version, box = $("#pVer");
  if (!v) { box.textContent = L("drafts.unknown_panels_folder_not_git"); return; }
  const day = new Date(v.date).toLocaleDateString(LANG, { day: "numeric", month: "short", year: "numeric" });
  const name = v.tag || L("drafts.no_release_yet");
  const head = v.tag && v.url ? Object.assign(el("a", null, name), { href: `${v.url}/releases/tag/${v.tag}`, target: "_blank", rel: "noopener", title: L("drafts.release_notes") }) : document.createTextNode(name);
  const tail = v.ahead === 1 ? L("drafts.1_change_c", { c: v.commit.slice(0, 7) }) : v.ahead ? L("drafts.n_changes_c", { n: v.ahead, c: v.commit.slice(0, 7) }) : "";
  box.replaceChildren(head, document.createTextNode(tail + " · " + day));
  box.title = v.commit;
}
$("#pUpd").onclick = async (e) => {
  const b = e.currentTarget, msg = $("#pUpdMsg");
  b.disabled = true; b.firstChild.classList.add("spin"); msg.dataset.kind = ""; msg.textContent = L("drafts.checking");
  const say = (text, kind) => { msg.textContent = text; msg.dataset.kind = kind || ""; };
  try { await selfUpdate(say); } finally { b.disabled = false; b.firstChild.classList.remove("spin"); }
};
// `say`: set when asked from Preferences, to answer there even when there is nothing to do.
async function selfUpdate(say) {
  if (ON_PHONE) return; // the computer's own page does it
  let c;
  try {
    const res = await fetch("/api/update", { method: "POST", headers: { "Content-Type": "application/json", "X-Panel-Lang": LANG }, body: '{"apply":false}' });
    // A server from before self-update (this page is newer, read from disk): restart it so the new code runs.
    if (res.status === 404) return restartOldServer();
    if (!res.ok) { if (say) say((await res.json().catch(() => ({}))).error || L("drafts.couldnt_check"), "error"); return; }
    c = await res.json();
    if (c.version) { state.version = c.version; if ($("#prefsDlg").open) renderVersion(); }
  } catch { if (say) say(L("drafts.couldnt_check_server_doesnt_answer"), "error"); return; }
  if (c.status === "skipped") return say ? say(L("drafts.cant_update_r", { r: c.reason }), "error") : toast(L("drafts.not_updated_r", { r: c.reason }), 6000, "info");
  if (state.updatePending) { if (say) say(L("drafts.new_version_already_downloaded_installs")); return showUpdatePending(state.updatePending.commits); }
  if (say && c.status === "current") return say(L("drafts.youre_latest_version"), "ok");
  if (say && c.status === "offline") return say(L("drafts.no_connection_github_r", { r: c.reason }), "error");
  if (say && c.status === "off") return say(L("drafts.updates_turned_off_panel_claude"), "error");
  if (c.status !== "available") return;
  if (say) $("#prefsDlg").close();
  // "De v0.2.0 a v0.3.0 · …": the version jump first, then what it is doing.
  const jump = c.fromVersion && c.toVersion && c.fromVersion !== c.toVersion ? L("drafts.b", { a: c.fromVersion, b: c.toVersion }) + " · " : "";
  if (c.prep) showUpdating(jump + (c.prep.from ? L("drafts.switching_b_main_downloading_whats", { b: c.prep.from }) + (c.prep.stash ? L("drafts.changes_kept_git_stash") : "") : L("drafts.keeping_changes_git_stash_downloading")));
  else showUpdating(jump + (c.restartOnly ? L("drafts.loading_new_version") : c.commits === 1 ? L("drafts.downloading_1_new_change_main") : c.commits ? L("drafts.downloading_n_new_changes_main", { n: c.commits }) : L("drafts.downloading_new_changes_main")));
  let r;
  try { r = await api("/api/update", { apply: true }); }
  catch (e) { $("#updating").hidden = true; return toast(e.message, "error"); }
  if (r.status === "pending") { $("#updating").hidden = true; return showUpdatePending(r.commits); }
  if (r.status !== "updated") { $("#updating").hidden = true; return; }
  $("#updatingMsg").textContent = L("drafts.restarting_new_version");
  markUpdated(r.commits ?? c.commits, c.fromVersion, c.toVersion);
  waitNewServer(r.started);
}
// A new version is downloaded but tasks are working: the server restarts by itself when they finish.
// Meanwhile a bar says so, with a button to do it now; when the new server is up, the page reloads.
let pendingWatch = null;
function showUpdatePending(commits) {
  let bar = $("#updBar");
  if (!bar) { bar = el("div", "updbar"); bar.id = "updBar"; bar.setAttribute("role", "status"); document.body.append(bar); }
  const now = el("button", "btn sm"); now.type = "button"; now.append(oct("sync"), document.createTextNode(L("drafts.restart_now")));
  now.onclick = async () => {
    if (now.dataset.armed !== "1") { now.dataset.armed = "1"; now.lastChild.textContent = L("drafts.working_tasks_cut_sure"); return; }
    now.disabled = true;
    try { const r = await api("/api/restart", { force: true }); showUpdating(L("drafts.restarting_new_version")); waitNewServer(r.started); }
    catch (e) { now.disabled = false; toast(e.message, "error"); }
  };
  bar.replaceChildren(oct("sparkle-fill"), el("span", null, commits === 1 ? L("drafts.new_version_downloaded_1_change") : commits ? L("drafts.new_version_downloaded_n_changes", { n: commits }) : L("drafts.new_version_downloaded_restarts_itself")), now);
  if (pendingWatch) return;
  let started = state.started;
  fetch("/api/state", { cache: "no-store" }).then((x) => x.json()).then((s) => { started = s.started; }, () => {});
  pendingWatch = setInterval(async () => {
    try { const s = await fetch("/api/state", { cache: "no-store" }).then((x) => x.json()); if (s.started && started && s.started !== started) { markUpdated(commits); location.reload(); } } catch {}
  }, 3000);
}
async function restartOldServer() {
  showUpdating(L("drafts.restarting_new_version"));
  let r;
  try { r = await api("/api/restart", {}); }
  catch (e) {
    $("#updating").hidden = true;
    return toast(/trabajando|working/.test(e.message) ? L("drafts.there_new_version_installed_next") : e.message, 9000, "info");
  }
  waitNewServer(r.started);
}
selfUpdate();

