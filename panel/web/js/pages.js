// ---------- pages: all the projects, the team's path, and a project open ----------
// "clasica" is the panel as it always was: the task list beside the task. A role gets the new pages when HOME_PAGE gives it one.
const HOME_PAGE = { solo: "todos", dev: "camino", qa: "camino", em: "camino", pm: "camino" }; // role -> the page it starts on
let pageNow = { name: "clasica", project: null, tab: null };
const soloMode = () => state.role === "solo";
document.body.dataset.page = pageNow.name;
// Whether this role sees the new pages. A team role only while it is in them (from #camino), until HOME_PAGE has it.
const pagesOn = () => !!HOME_PAGE[state.role] || pageNow.name !== "clasica";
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
const PAGE_HASH = /^#(todos|camino|p\/(.+))$/;

// Each page's own box and who draws it. The open project is the strip, its head and the task itself (#main), which is
// only one and never moves: pages.css shows it or hides it.
const PAGES = {
  todos: () => renderTodos($("#pageTodos")),
  camino: () => renderCamino($("#pageCamino")),
  proyecto: () => { renderStrip($("#strip")); renderProjectHead($("#projHead")); if (sbTab === "ctx") renderCtxTab($("#ctxPane"), pageNow.project); },
  clasica: () => {},
};
function setPage(name, project = null) {
  if (pageNow.name !== name || pageNow.project !== project) pageNow = { name, project, tab: sbTab };
  if (name !== "camino") closeTicket(false);
  document.body.dataset.page = name;
  if (project) document.body.style.setProperty("--pj-hue", projectHue(project)); else document.body.style.removeProperty("--pj-hue");
  $("#pageTodos").hidden = name !== "todos"; $("#pageCamino").hidden = name !== "camino";
  $("#strip").hidden = $("#projHead").hidden = name !== "proyecto";
  renderTabs();
}
// Draws the page on screen again. renderSide() calls it at the end, so every live change reaches it.
function renderPages() { if (state.ready) { renderTabs(); PAGES[pageNow.name](); } }
// The right panel's tabs: the new pages add Contexto, call Detalles "Tarea" and leave out what the project or the role doesn't have.
function renderTabs() {
  const on = pagesOn(), project = sideChat()?.project;
  $("#sbtCtx").hidden = !on;
  $("#sbtDet").textContent = L(on ? "pages.task_tab" : "main.details");
  $("#sbtGh").hidden = on && state.role === "pm";
  $("#sbtJira").hidden = !jiraStatus.configured || (on && !!project && !state.jiraLinks?.[project]);
  const gone = { ctx: "#sbtCtx", jira: "#sbtJira", gh: "#sbtGh" }[sbTab];
  if (gone && $(gone).hidden && (on || sbTab === "ctx")) setSbTab(firstTab(), false);
}
// Goes to a page: goPage("todos"), goPage("camino"), goPage("proyecto", { project, chat, tab }). With a chat it opens that task.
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
  if (ticketHolds()) return; // the open ticket's own task: its conversation shows beside it, on the path
  setPage(pagesOn() ? "proyecto" : "clasica", project);
}
// From an address: true when it was a page's.
function pageFromHash(hash) {
  const m = hash.match(PAGE_HASH);
  if (!m) return false;
  let project = ""; try { project = decodeURIComponent(m[2] || ""); } catch {}
  if (m[2]) { if (!pagesOn()) return false; if (!state.projects.some((p) => p.name === project)) goPage(HOME_PAGE[state.role] || "camino"); else if (projView !== project || pageNow.name !== "proyecto") openProject(project); }
  else if (m[1] === "todos" && !soloMode()) return false;
  else if (pageNow.name !== m[1]) goPage(m[1]);
  return true;
}
// The role came or changed: its first page, unless something is open already or the address says another.
let pagesRole = null;
function applyPages() {
  if (pagesRole === state.role) return;
  const first = pagesRole === null; pagesRole = state.role;
  const home = HOME_PAGE[state.role];
  if (home && first && location.hash.length > 1) return setPage(home); // what the address says opens on top
  if (home) return void goPage(home);
  if (!home && pageNow.name !== "clasica") { const c = current; setPage("clasica", sideChat()?.project || null); if (!c && PAGE_HASH.test(location.hash)) location.hash = ""; }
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
