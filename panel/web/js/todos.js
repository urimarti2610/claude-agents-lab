// ---------- all the projects on one page (package A) ----------
// One panel per project, always in the same place. Each one is built once and then updated in place: renderTodos() runs
// with every live change, and someone may be writing in a panel's box or going through its tasks with the keyboard.
const tdPanels = new Map(); // project -> its panel's nodes and rows
const tdOpen = new Set(); // projects showing all their tasks
const TD_MAX = 5; // tasks shown before "N more"
const TD_ORDER = { waiting: 0, working: 1, idle: 2 };
const TD_ICON = { waiting: "question", working: "sync", idle: "check-circle" };
// The last archived task of each project: what a panel with no tasks says was done last. Read again when the number changes.
let tdLast = new Map(), tdLastFor = null;

const tdText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const tdButton = (cls, label) => { const b = el("button", cls, label); b.type = "button"; return b; };
// Puts these nodes in the box, touching nothing if they are there already and giving the focus back if moving them took it.
function tdFill(box, nodes) {
  if (nodes.length === box.childNodes.length && nodes.every((n, i) => n === box.childNodes[i])) return;
  const had = box.contains(document.activeElement) ? document.activeElement : null;
  box.replaceChildren(...nodes);
  if (had?.isConnected && had !== document.activeElement) had.focus({ preventScroll: true });
}

function renderTodos() {
  const projects = [...state.projects].sort((a, b) => a.name.localeCompare(b.name, LANG, { sensitivity: "base", numeric: true }));
  const n = { waiting: 0, working: 0 };
  for (const c of state.chats) if (c.status in n) n[c.status]++;
  tdText($("#tdSum"), [n.waiting ? L(n.waiting === 1 ? "todos.one_waits" : "todos.n_wait", { n: n.waiting }) : L("todos.nothing_waits"),
    L(n.working ? "todos.claude_works_n" : "todos.claude_idle", { n: n.working }), signalsReading && L("todos.reading_github")].filter(Boolean).join(" "));
  $("#tdSum").hidden = !projects.length;
  $("#tdArch").hidden = !state.archivedCount; tdText($("#tdArchLbl"), L("left_panel.archived_n", { n: state.archivedCount || 0 }));
  $("#tdEmpty").hidden = !!projects.length; $("#tdGrid").hidden = !projects.length;
  $("#tdGrid").classList.toggle("one", projects.length === 1);
  for (const name of [...tdPanels.keys()]) if (!projects.some((p) => p.name === name)) tdPanels.delete(name);
  tdFill($("#tdGrid"), projects.map((p) => {
    if (!tdPanels.has(p.name)) tdPanels.set(p.name, tdPanel(p.name));
    const panel = tdPanels.get(p.name);
    tdPaint(panel, p);
    return panel.box;
  }));
  for (const x of tdPanels.values()) tdGrow(x.text);
  if (tdLastFor !== state.archivedCount && projects.some((p) => !state.chats.some((c) => c.project === p.name))) tdLoadLast();
}
async function tdLoadLast() {
  tdLastFor = state.archivedCount;
  if (!tdLastFor) { tdLast = new Map(); return; }
  try {
    const last = new Map();
    for (const c of (await api("/api/archived")).chats) if (!last.has(c.project)) last.set(c.project, c); // the newest come first
    tdLast = last;
  } catch { return; } // the panel just says there is nothing going on
  if (pageNow.name === "todos" || pageNow.name === "camino") renderPages();
}

function tdPanel(name) {
  const box = el("section", "td-panel"), head = tdButton("td-head"), title = el("h2"), ic = el("span", "identicon"), where = el("span", "td-where"), when = el("span", "td-when");
  box.style.setProperty("--td-hue", projectHue(name)); box.setAttribute("aria-label", name);
  identicon(ic, name); ic.setAttribute("aria-hidden", "true");
  head.append(ic, el("span", "td-name", name), where, when); head.title = name; title.append(head);
  const list = el("div", "td-tasks"), sig = el("div", "td-signals"), form = el("form", "td-ask"), text = el("textarea"), send = el("button", "btn", L("main.send"));
  text.rows = 1; text.placeholder = L("todos.ask_p", { p: name }); text.setAttribute("aria-label", text.placeholder);
  send.setAttribute("aria-label", L("todos.send_p", { p: name }));
  form.append(text, send); box.append(title, list, sig, form);
  const panel = { name, box, where, when, list, sig, text, rows: new Map(), sigKey: "" };
  // Straight to the task that matters most here (the first on the list), or to an empty one.
  head.onclick = () => goPage("proyecto", { project: name, chat: tdTasks(name)[0]?.id });
  text.value = localStorage.getItem(draftKey("project:" + name)) || "";
  text.oninput = () => { tdKeep(name, text.value); tdGrow(text); };
  text.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
  form.onsubmit = (e) => { e.preventDefault(); tdSend(panel); };
  return panel;
}
// The box's text is the project's draft, the same one its empty task shows when you open it.
function tdKeep(name, v) { if (v.trim()) localStorage.setItem(draftKey("project:" + name), v); else localStorage.removeItem(draftKey("project:" + name)); }
function tdGrow(t) {
  if (t._fit === t.value + t.clientWidth) return;
  t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; t._fit = t.value + t.clientWidth;
}
async function tdSend({ name, text }) {
  const v = text.value.trim();
  if (!v) return text.focus();
  text.value = ""; tdKeep(name, ""); tdGrow(text); text.focus();
  if (await startIn(name, v, { stay: true })) return;
  // It couldn't start: the words come back, before anything written meanwhile.
  text.value = text.value.trim() ? v + "\n" + text.value : v;
  tdKeep(name, text.value); tdGrow(text);
}

// The ones that need you first, then the ones working; the newest before the rest.
const tdTasks = (name) => state.chats.filter((c) => c.project === name).sort((a, b) => TD_ORDER[a.status] - TD_ORDER[b.status] || b.created - a.created);
function tdPaint(panel, p) {
  const { name, text } = panel, tasks = tdTasks(name), starting = [...pendingTasks].filter(([, t]) => t.project === name);
  // Product sees neither branches nor commits.
  panel.where.hidden = panel.when.hidden = state.role === "pm";
  tdText(panel.where, p.workspace ? L(p.repos.length === 1 ? "todos.one_repo" : "todos.n_repos", { n: p.repos.length }) : p.branch || "");
  panel.where.title = panel.where.textContent;
  tdText(panel.when, p.lastCommit ? L("todos.last_commit_t", { t: ago(p.lastCommit * 1000) }) : L("todos.no_commits"));
  // Written in the project's own empty task meanwhile: it's the same draft.
  const draft = localStorage.getItem(draftKey("project:" + name)) || "";
  if (document.activeElement !== text && text.value !== draft) text.value = draft;

  const all = tdOpen.has(name) || tasks.length <= TD_MAX + 1, shown = all ? tasks : tasks.slice(0, TD_MAX), keep = new Set(), nodes = [];
  const row = (id, make) => { keep.add(id); if (!panel.rows.has(id)) panel.rows.set(id, make()); const r = panel.rows.get(id); nodes.push(r.node); return r; };
  for (const [token, t] of starting) {
    const r = row(token, () => tdRow()); r.node.setAttribute("aria-busy", "true"); r.open.disabled = true;
    tdSet(r, { icon: "sync", cls: "st-working spin", title: t.title, meta: t.pct == null ? L("left_panel.creating") : L("left_panel.preparing_workspace_n", { n: t.pct }) });
  }
  for (const c of shown) tdChat(row(c.id, () => tdRow(c.id)), c);
  if (tasks.length > TD_MAX + 1) {
    const r = row("more", () => { const node = tdButton("td-more"); node.onclick = () => { tdOpen.has(name) ? tdOpen.delete(name) : tdOpen.add(name); renderPages(); }; return { node }; });
    tdText(r.node, all ? L("todos.show_less") : L("todos.n_more", { n: tasks.length - shown.length })); r.node.setAttribute("aria-expanded", String(all));
  }
  if (!nodes.length) {
    const last = tdLast.get(name), r = row("idle:" + (last?.id || ""), () => {
      const node = el("div", "td-idle"), what = el("p"); node.append(el("b", null, L("todos.nothing_on")), what);
      if (last) { const b = tdButton("linkbtn", (last.title || "").replace(JIRA_IN_TITLE, "") || L("left_panel.untitled")); b.onclick = () => goPage("proyecto", { project: name, chat: last.id }); what.append(L("todos.last_thing"), " ", b, el("span", "td-ago")); }
      else what.append(L("todos.nothing_yet"));
      return { node };
    });
    if (last) tdText(r.node.querySelector(".td-ago"), ", " + ago(last.updated));
  }
  for (const id of [...panel.rows.keys()]) if (!keep.has(id)) panel.rows.delete(id);
  tdFill(panel.list, nodes);

  const items = signalItems(name), key = JSON.stringify(items);
  if (key === panel.sigKey) return;
  panel.sigKey = key; panel.sig.hidden = !items.length;
  tdFill(panel.sig, items.map((s) => {
    const b = tdButton("td-signal " + s.kind); b.append(oct(s.icon), el("span", null, s.text)); b.title = L("todos.see_github_p", { p: s.repo ? `${name} / ${s.repo}` : name });
    b.onclick = () => tdGithub(name, s.repo); return b;
  }));
}
// GitHub's tab can't open until its list is read. It opens on the repo the notice is about.
async function tdGithub(project, repo, chat) {
  const tab = sbTab;
  if (repo) localStorage.setItem("panelGhRepo:" + project, repo);
  await goPage("proyecto", { project, chat, tab: "gh" });
  if (sbTab === "gh") return;
  const at = sbTab; await refreshGh();
  if (pageNow.name === "proyecto" && pageNow.project === project && (sbTab === at || sbTab === tab)) setSbTab("gh");
}

function tdRow(id) {
  const node = el("div", "td-row"), open = tdButton("td-task"), icon = el("span", "td-icon"), title = el("span", "td-title"), meta = el("span", "td-meta");
  open.append(icon, title, meta); node.append(open);
  const r = { node, open, icon, title, meta, key: "" };
  if (!id) return r;
  open.onclick = () => goPage("proyecto", { chat: id });
  r.arch = tdButton("iconbtn sm td-arch"); r.arch.append(oct("archive")); r.arch.title = L("common.archive");
  r.arch.onclick = async () => { r.arch.disabled = true; await archiveChat(id); r.arch.disabled = false; };
  node.append(r.arch);
  return r;
}
function tdSet(r, { icon, cls, title, meta, bad = "" }) {
  const key = icon + cls;
  if (r.key !== key) { r.key = key; r.icon.replaceChildren(oct(icon, cls)); }
  tdText(r.title, title);
  if (r.meta._t !== meta + "\n" + bad) { r.meta._t = meta + "\n" + bad; r.meta.replaceChildren(meta, ...(bad ? [" · ", el("span", "td-bad", bad)] : [])); }
}
function tdChat(r, c) {
  const jk = jiraKeyOf(c), title = (jk && (c.title || "").replace(JIRA_IN_TITLE, "")) || c.title || L("left_panel.untitled");
  const fresh = c.status === "idle" && !c.turns && !(c.asks || []).length, t = ago(c.updated), fail = qualityTally(c.quality).fail;
  const doing = c.status === "waiting" ? c.pending?.questions?.[0]?.question || (c.pending?.title ? L("todos.asks_permission_x", { x: noEmoji(c.pending.title) }) : statusText(c))
    : c.status === "working" ? `${(!c.awaitingAgents && noEmoji(c.activity)) || statusText(c)}, ${t}`
    : fresh ? L("todos.not_started") : L("todos.finished_t", { t });
  tdSet(r, { icon: fresh ? "circle" : TD_ICON[c.status], cls: "st-" + (fresh ? "new" : c.status) + (c.status === "working" ? " spin" : ""), title,
    meta: (jk ? jk + " · " : "") + doing, bad: fail ? L(fail === 1 ? "left_panel.quality_1_failing" : "left_panel.quality_n_failing", { n: fail }) : "" });
  r.node.classList.toggle("needs", c.status === "waiting"); r.node.classList.toggle("unseen", attention.has(c.id));
  r.open.title = attention.has(c.id) ? `${title} · ${L("todos.unseen")}` : title;
  r.arch.hidden = c.status !== "idle"; r.arch.setAttribute("aria-label", L("left_panel.archive_x", { x: title }));
}

$("#tdArch").onclick = () => openArchived();
$("#tdImport").onclick = () => { openNew(); $("#dtImport").click(); };
$("#tdFolder").onclick = () => openSetup();
addEventListener("resize", () => { if (pageNow.name === "todos") for (const x of tdPanels.values()) tdGrow(x.text); });
