// ---------- pages: the ticket's path (with its tabs per project) and a project open with its tasks ----------
// Every role starts on the path, solo too: a project's tasks are in the row under the projects, on both pages (proyecto.js).
let pageNow = { name: "", project: null, tab: null }; // no page until the role is known
document.body.dataset.page = pageNow.name;
// Each project's colour: one no other project has while there are free ones, kept in this browser so it never changes.
// In this order the first ones are the easiest to tell apart.
const HUES = [212, 28, 280, 160, 350, 50, 190, 320, 120, 250, 8, 85];
const projectHues = JSON.parse(localStorage.getItem("panelHues") || "{}");
function projectHue(name) {
  if (name in projectHues) return projectHues[name];
  const all = state.projects.map((p) => p.name).sort((a, b) => a.localeCompare(b));
  if (!all.includes(name)) return hue(name); // not one of the projects here now
  for (const n of all) if (!(n in projectHues)) {
    const times = (h) => all.filter((x) => projectHues[x] === h).length;
    projectHues[n] = HUES.reduce((best, h) => (times(h) < times(best) ? h : best));
  }
  localStorage.setItem("panelHues", JSON.stringify(projectHues));
  return projectHues[name];
}
const PAGE_HASH = /^#(todos|camino|p\/(.+))$/; // #todos: the page that was, now the path

// Each page's own box and who draws it. The open project is the strip, its head and the task itself (#main), which is
// only one and never moves: pages.css shows it or hides it.
const PAGES = {
  camino: () => renderCamino($("#pageCamino")),
  proyecto: () => { renderStrip($("#strip")); renderProjectHead($("#projHead")); renderTaskTicket(); if (sbTab === "ctx") renderCtxTab($("#ctxPane"), pageNow.project); },
};
function setPage(name, project = null) {
  if (pageNow.name !== name || pageNow.project !== project) pageNow = { name, project, tab: sbTab };
  if (name !== "camino") closeTicket(false);
  document.body.dataset.page = name;
  if (project) document.body.style.setProperty("--pj-hue", projectHue(project)); else document.body.style.removeProperty("--pj-hue");
  $("#pageCamino").hidden = name !== "camino";
  $("#strip").hidden = $("#projHead").hidden = name !== "proyecto";
}
// Draws the page on screen again. renderSide() calls it at the end, so every live change reaches it.
function renderPages() { if (state.ready && pageNow.name) { PAGES[pageNow.name](); if (pageNow.name === "camino") caminoScroll.check(); } }
// Goes to a page: goPage("camino"), goPage("proyecto", { project, chat, tab }). With a chat it opens that task.
async function goPage(name, { project, chat, tab } = {}) {
  if (name === "proyecto") {
    if (chat) await openChat(chat); else openProject(project);
    if (tab) setSbTab(tab);
    return;
  }
  leaveTask(); setPage(name);
  if (location.hash !== "#" + name) location.hash = name;
  renderSide();
}
// No task on screen: its text is kept, and the dialogs, the console and the side panel let go of it.
function leaveTask() {
  saveDraft(); current = null; projView = null;
  closeGitMenu(); renderAgentsSide();
  if (termUI.open) { $("#termPane").hidden = true; $("#mainWrap").classList.remove("withTerm"); }
  $("#main").classList.remove("projmode"); $("#main").hidden = true; $("#welcome").hidden = false;
}
// openChat() and openProject() call this once they know what they opened.
function pageOpened(project) {
  if (ticketStays()) return; // the open ticket's own task: its conversation shows beside it, on the path
  setPage("proyecto", project);
}
// From an address: true when it was a page's.
function pageFromHash(hash) {
  const m = hash.match(PAGE_HASH);
  if (!m) return false;
  let project = ""; try { project = decodeURIComponent(m[2] || ""); } catch {}
  if (m[2]) { if (!state.projects.some((p) => p.name === project)) goPage("camino"); else if (projView !== project || pageNow.name !== "proyecto") openProject(project); }
  else if (pageNow.name !== "camino") goPage("camino");
  return true;
}
// Drawn again, a page can be shorter for a moment (a part says "Cargando…" until it is read again): the browser pulls
// what you were reading up and, with something focused there, doesn't bring it back once the page is as long as before.
// Here it comes back, unless you scrolled, clicked or typed since. keepScroll(box) gives check(), for after drawing it,
// and forget(), for another view.
function keepScroll(box) {
  let want = null, last = box.scrollTop, yours = -Infinity;
  const fresh = () => performance.now() - yours < 800;
  for (const ev of ["wheel", "touchmove", "pointerdown", "keydown"]) addEventListener(ev, () => { yours = performance.now(); want = null; }, { capture: true, passive: true });
  let since = 0;
  const check = () => {
    const top = box.scrollTop;
    // What was read is put back while it is being read again, not long after.
    if (fresh() || (want != null && performance.now() - since > 15_000)) { want = null; last = top; return; }
    // Up without you, to where the page now ends: it got shorter under you (moved by anything else, the browser knows why).
    if (want == null && top < last - 1 && top >= box.scrollHeight - box.clientHeight - 1) { want = last; since = performance.now(); }
    if (want == null) { last = top; return; }
    box.scrollTop = want; last = box.scrollTop;
    if (box.scrollTop >= want - 1) want = null; // all of it: done; else, the rest when it grows again
  };
  // The page drawn again, its size changed or the browser moved it: each is a chance to see it and to put it back.
  box.addEventListener("scroll", check, { passive: true });
  const sizes = new ResizeObserver(check);
  for (const c of box.children) sizes.observe(c);
  // Another view: where the last one was is nothing to go back to, even when the new one starts shorter.
  return { check, forget: () => { want = null; last = -Infinity; } };
}
const caminoScroll = keepScroll($("#pageCamino"));

// The role came or changed: its first page, unless something is open already or the address says another.
let pagesRole = null;
function applyPages() {
  if (pagesRole === state.role) return;
  const first = pagesRole === null; pagesRole = state.role;
  if (first && location.hash.length > 1) return setPage("camino"); // what the address says opens on top
  goPage("camino");
}

// Starts a task with its first message and returns its id, or null if it couldn't (the person is told). stay: without leaving this page.
async function startIn(project, text, { repo = "", title = "", sources = [], stay = false } = {}) {
  const p = state.projects.find((x) => x.name === project), token = "start" + Math.random().toString(36).slice(2, 14);
  const branch = repo ? p?.repos?.find((r) => r.name === repo)?.branch : p?.branch;
  const worktree = !!branch && wantWorktree(state.chats.some((c) => c.project === project && (!repo || c.repo === repo)));
  pendingSet(token, { project, title: title || text.split("\n")[0].slice(0, 80) });
  try {
    const { id } = await api("/api/chats", { project, repo, title, text, worktree, prepare: token, mode: prefs.mode, ...newModel(), ...(sources.length && { sources }) });
    await refreshState();
    if (!stay) await openChat(id);
    return id;
  } catch (e) { toast(e.message, 6000, "error"); return null; }
  finally { pendingSet(token); }
}
