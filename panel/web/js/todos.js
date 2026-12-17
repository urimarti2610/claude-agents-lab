// ---------- the open project's tasks, in the path's "Tareas" tab (camino.js) ----------
// Built once per project and then updated in place: it is painted again
// with every live change, and someone may be writing in a panel's box or going through its tasks with the keyboard.
const tdOpen = new Set(); // projects showing all their tasks
const TD_MAX = 5; // tasks shown before "N more"
const TD_ORDER = { waiting: 0, working: 1, idle: 2 };
const TD_ICON = { waiting: "question", working: "sync", idle: "check-circle" };
const TD_GROUPS = ["waiting", "working", "new", "done"], TD_GROUP_ICON = { waiting: "alert-fill", working: "sync", new: "circle", done: "check-circle" };
const TD_GROUP_LABEL = { waiting: "todos.g_waiting", working: "todos.g_working", new: "todos.g_new", done: "todos.g_done" };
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

async function tdLoadLast() {
  tdLastFor = state.archivedCount;
  if (!tdLastFor) { tdLast = new Map(); return; }
  try {
    const last = new Map();
    for (const c of (await api("/api/archived")).chats) if (!last.has(c.project)) last.set(c.project, c); // the newest come first
    tdLast = last;
  } catch { return; } // the panel just says there is nothing going on
  if (pageNow.name === "camino") renderPages();
}

// The open project's tasks: a box to ask for something, its tasks by what they need from you, and beside them the project's
// branch, last commit and GitHub notices. Built once; each group's list is filled again in place.
function tdPanel(name) {
  const box = el("div", "tq"), main = el("div", "tq-main"), side = el("aside", "tq-side");
  box.style.setProperty("--td-hue", projectHue(name)); box.setAttribute("aria-label", name);
  const form = el("form", "td-ask"), text = el("textarea"), send = el("button", "btn primary", L("main.send"));
  text.rows = 2; text.placeholder = L("todos.ask_p", { p: name }); text.setAttribute("aria-label", text.placeholder);
  send.setAttribute("aria-label", L("todos.send_p", { p: name }));
  const bar = el("div", "td-ask-bar"); bar.append(el("span", "td-ask-hint", L("todos.ask_hint")), send);
  form.append(text, bar);
  const groups = new Map(TD_GROUPS.map((g) => {
    const sec = el("section", "tq-group tq-" + g), h = el("h2", "tq-gh"), n = el("span", "counter num"), list = el("div", "tq-list");
    h.append(oct(TD_GROUP_ICON[g]), el("span", null, L(TD_GROUP_LABEL[g])), n); h.id = `tq-${g}-h`; sec.setAttribute("aria-labelledby", h.id); sec.append(h, list); sec.hidden = true;
    return [g, { sec, n, list }];
  }));
  const idle = el("div", "td-idle");
  main.append(form, idle, ...[...groups.values()].map((g) => g.sec));
  // Beside: where the code is, and GitHub.
  const facts = el("div", "tq-card"), where = el("p", "tq-fact"), when = el("p", "tq-fact"), sig = el("div", "td-signals");
  where.append(oct("git-branch"), el("span")); when.append(oct("history"), el("span"));
  facts.append(el("h2", null, L("todos.side_title")), where, when, sig);
  const links = el("div", "tq-links"), arch = tdButton("btn"), imp = tdButton("btn", L("todos.import"));
  arch.append(oct("archive"), el("span")); arch.onclick = () => openArchived();
  imp.prepend(oct("terminal")); imp.onclick = () => { openNew(); $("#dtImport").click(); };
  links.append(arch, imp);
  side.append(facts, links);
  box.append(main, side);
  const panel = { name, box, where, when, sig, arch, idle, groups, text, rows: new Map(), sigKey: "" };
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

// The newest first, in each group.
const tdTasks = (name) => state.chats.filter((c) => c.project === name).sort((a, b) => TD_ORDER[a.status] - TD_ORDER[b.status] || b.created - a.created);
const tdFresh = (c) => c.status === "idle" && !c.turns && !(c.asks || []).length;
const tdGroupOf = (c) => (c.status === "idle" ? (tdFresh(c) ? "new" : "done") : c.status);
function tdPaint(panel, p) {
  const { name, text } = panel, tasks = tdTasks(name), starting = [...pendingTasks].filter(([, t]) => t.project === name);
  // Product sees neither branches nor commits.
  panel.where.hidden = panel.when.hidden = state.role === "pm";
  tdText(panel.where.lastChild, p.workspace ? L(p.repos.length === 1 ? "todos.one_repo" : "todos.n_repos", { n: p.repos.length }) : p.branch || "");
  tdText(panel.when.lastChild, p.lastCommit ? L("todos.last_commit_t", { t: ago(p.lastCommit * 1000) }) : L("todos.no_commits"));
  panel.arch.hidden = !state.archivedCount; tdText(panel.arch.lastChild, L("left_panel.archived_n", { n: state.archivedCount || 0 }));
  // Written in the project's own empty task meanwhile: it's the same draft.
  const draft = localStorage.getItem(draftKey("project:" + name)) || "";
  if (document.activeElement !== text && text.value !== draft) text.value = draft;

  const keep = new Set(), nodes = new Map(TD_GROUPS.map((g) => [g, []]));
  const row = (g, id, make) => { keep.add(id); if (!panel.rows.has(id)) panel.rows.set(id, make()); const r = panel.rows.get(id); nodes.get(g).push(r.node); return r; };
  for (const [token, t] of starting) {
    const r = row("working", token, () => tdRow()); r.node.setAttribute("aria-busy", "true"); r.open.disabled = true;
    tdSet(r, { icon: "sync", cls: "st-working spin", title: t.title, meta: t.pct == null ? L("left_panel.creating") : L("left_panel.preparing_workspace_n", { n: t.pct }) });
  }
  const done = tasks.filter((c) => tdGroupOf(c) === "done"), all = tdOpen.has(name) || done.length <= TD_MAX + 1, hide = new Set(all ? [] : done.slice(TD_MAX).map((c) => c.id));
  for (const c of tasks) if (!hide.has(c.id)) tdChat(row(tdGroupOf(c), c.id, () => tdRow(c.id)), c);
  if (done.length > TD_MAX + 1) {
    const r = row("done", "more", () => { const node = tdButton("td-more"); node.onclick = () => { tdOpen.has(name) ? tdOpen.delete(name) : tdOpen.add(name); renderPages(); }; return { node }; });
    tdText(r.node, all ? L("todos.show_less") : L("todos.n_more", { n: hide.size })); r.node.setAttribute("aria-expanded", String(all));
  }
  for (const g of TD_GROUPS) {
    const { sec, n, list } = panel.groups.get(g), shown = nodes.get(g).filter((x) => !x.classList.contains("td-more")).length + (g === "done" ? hide.size : 0);
    sec.hidden = !nodes.get(g).length; tdText(n, String(shown)); tdFill(list, nodes.get(g));
  }
  for (const id of [...panel.rows.keys()]) if (!keep.has(id)) panel.rows.delete(id);

  // Nothing going on: what was done last.
  const none = !tasks.length && !starting.length, last = tdLast.get(name), idleKey = none ? "on:" + (last?.id || "") + (last ? ago(last.updated) : "") : "";
  panel.idle.hidden = !none;
  if (panel.idle._k !== idleKey) {
    panel.idle._k = idleKey;
    const what = el("p");
    if (last) { const b = tdButton("linkbtn", (last.title || "").replace(JIRA_IN_TITLE, "") || L("left_panel.untitled")); b.onclick = () => goPage("proyecto", { project: name, chat: last.id }); what.append(L("todos.last_thing"), " ", b, ", " + ago(last.updated)); }
    else what.append(L("todos.nothing_yet"));
    panel.idle.replaceChildren(oct("check-circle"), el("b", null, L("todos.nothing_on")), what);
  }

  const items = signalItems(name), key = JSON.stringify(items);
  if (key === panel.sigKey) return;
  panel.sigKey = key; panel.sig.hidden = !items.length;
  tdFill(panel.sig, items.map((s) => {
    const b = tdButton("td-signal " + s.kind); b.append(oct(s.icon), el("span", null, s.text)); b.title = L("todos.see_github_p", { p: s.repo ? `${name} / ${s.repo}` : name });
    b.onclick = () => tdGithub(name, s.repo); return b;
  }));
}
// The path's GitHub tab, on the project and the repo the notice is about.
function tdGithub(project, repo) {
  if (repo) localStorage.setItem("panelGhRepo:" + project, repo);
  goCamino({ tab: "github", project });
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
  const fresh = tdFresh(c), t = ago(c.updated), fail = qualityTally(c.quality).fail;
  const doing = c.status === "waiting" ? c.pending?.questions?.[0]?.question || (c.pending?.title ? L("todos.asks_permission_x", { x: noEmoji(c.pending.title) }) : statusText(c))
    : c.status === "working" ? `${(!c.awaitingAgents && noEmoji(c.activity)) || statusText(c)}, ${t}`
    : fresh ? L("todos.not_started") : L("todos.finished_t", { t });
  tdSet(r, { icon: fresh ? "circle" : TD_ICON[c.status], cls: "st-" + (fresh ? "new" : c.status) + (c.status === "working" ? " spin" : ""), title,
    meta: (jk ? jk + " · " : "") + doing, bad: fail ? L(fail === 1 ? "left_panel.quality_1_failing" : "left_panel.quality_n_failing", { n: fail }) : "" });
  r.node.classList.toggle("needs", c.status === "waiting"); r.node.classList.toggle("unseen", attention.has(c.id));
  r.open.title = attention.has(c.id) ? `${title} · ${L("todos.unseen")}` : title;
  r.arch.hidden = c.status !== "idle"; r.arch.setAttribute("aria-label", L("left_panel.archive_x", { x: title }));
}

addEventListener("resize", () => { if (pageNow.name === "camino" && cm.tab === "tareas") for (const x of cmPanels.values()) tdGrow(x.text); });
