// ---------- projects folder (any folder of the PC) and first-run setup ----------
// Texts that name the projects folder, from what the server says it is.
function applyRoot() {
  const d = state.root || "~/dev";
  $("#welcomeText").textContent = L("setup.each_task_claude_code_session", { d });
  $("#importText").textContent = L("setup.claude_code_sessions_d_newest", { d });
  $("#projFilter").placeholder = L("setup.search_d", { d });
  $("#newRoot").textContent = d; $("#newRoot").title = d; $("#pRoot").textContent = d;
  for (const b of [$("#newRootBtn"), $("#pRootBtn")]) {
    b.hidden = !!state.rootLocked;
  }
  $("#pRoot").title = state.rootLocked ? L("setup.fixed_claude_panel_dev_when") : d;
}
// Folder picker: walk the PC's folders from the current projects folder and pick one.
let dirAt = null, dirDone = null;
async function dirOpen(p) {
  try {
    const r = await api("/api/dirs" + (p ? "?path=" + encodeURIComponent(p) : ""));
    dirAt = r; $("#dirPath").value = r.label; $("#dirUp").disabled = !r.parent;
    const box = $("#dirList"); box.replaceChildren();
    if (!r.dirs.length) box.append(el("div", "blank", L("setup.no_folders_inside")));
    for (const d of r.dirs) {
      const b = el("button", "proj"); b.type = "button";
      b.append(oct(d.git ? "repo" : "file-directory"), el("span", null, d.name));
      if (d.git) b.append(el("span", "mono", "git"));
      b.onclick = () => dirOpen(d.path);
      box.append(b);
    }
    box.scrollTop = 0;
    $("#dirNote").textContent = r.git ? L("setup.folder_repo_usually_pick_one")
      : r.repos === 1 ? L("setup.1_git_repo_inside_project")
      : r.repos ? L("setup.n_git_repos_inside_each", { n: r.repos })
      : L("setup.no_git_repo_right_inside");
  } catch (e) { toast(e.message, "error"); }
}
function pickRoot(done) {
  dirDone = done || null;
  $("#dirDlg").showModal();
  dirOpen("");
}
async function useRoot(p) {
  const r = await api("/api/setup/root", { path: p });
  await refreshState();
  toast(L("setup.projects_folder_changed_d", { d: r.root }) + " · " + L("setup.n_projects", { n: r.projects }));
  return r;
}
$("#dirUp").onclick = () => dirAt?.parent && dirOpen(dirAt.parent);
$("#dirHome").onclick = () => dirOpen("~");
$("#dirGo").onclick = () => dirOpen($("#dirPath").value.trim());
$("#dirPath").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); dirOpen($("#dirPath").value.trim()); } });
$("#dirUse").onclick = async (e) => {
  e.preventDefault();
  if (!dirAt) return;
  $("#dirUse").disabled = true;
  try { await useRoot(dirAt.path); $("#dirDlg").close(); dirDone?.(); }
  catch (err) { toast(err.message, "error"); }
  finally { $("#dirUse").disabled = false; }
};

// Setup wizard: projects folder, GitHub (gh) and Jira. Shown once on first run; again from Preferences.
let setup = null, setupStep = 0;
async function loadSetup() { setup = await api("/api/setup"); return setup; }
async function openSetup() {
  setupStep = 0;
  try { await loadSetup(); } catch (e) { return toast(e.message, "error"); }
  renderSetup();
  if (!$("#setupDlg").open) $("#setupDlg").showModal();
}
const stepOk = (i) => i === 0 ? setup.rootOk && state.projects.length > 0 : i === 1 ? setup.gh.loggedIn : setup.jira.configured;
function chk(ok, title, text) {
  const d = el("div", "chk " + (ok ? "ok" : "warn"));
  const t = el("div"); t.append(el("b", null, title)); if (text) t.append(el("p", null, text));
  d.append(oct(ok ? "check-circle-fill" : "alert-fill"), t);
  return d;
}
function recheck() {
  const b = el("button", "btn sm"); b.type = "button"; b.append(oct("sync"), document.createTextNode(L("setup.check_again")));
  b.onclick = async () => { b.disabled = true; b.lastChild.textContent = L("common.checking"); try { await loadSetup(); } catch {} renderSetup(); };
  return b;
}
function renderSetup() {
  [...$("#setupSteps").children].forEach((li, i) => {
    li.className = stepOk(i) ? "ok" : i < setupStep && i < 2 ? "warn" : "";
    if (i === setupStep) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
  });
  $("#setupBack").hidden = setupStep === 0;
  $("#setupNext").textContent = setupStep === 2 ? L("setup.finish") : L("common.next");
  const body = $("#setupBody"); body.replaceChildren();
  if (setupStep === 0) {
    const n = state.projects.length;
    body.append(setup.rootOk ? chk(n > 0, L("setup.using_d_n_projects", { d: setup.rootLabel, n }), L("common.every_folder_inside_project"))
      : chk(false, L("setup.d_doesnt_exist_cant_read", { d: setup.rootLabel })));
    if (setup.rootLocked) { body.append(el("p", "dirnote", L("setup.fixed_claude_panel_dev_when"))); return; }
    const sugg = setup.suggestions.filter((x) => x.repos > 0 || x.current);
    body.append(el("p", "dirnote", sugg.length ? L("setup.pick_where_keep_projects_these") : L("setup.no_usual_code_folders_found")));
    const list = el("div", "importlist dirlist");
    for (const x of sugg) {
      const b = el("button", "proj"); b.type = "button"; b.setAttribute("aria-pressed", String(x.current));
      b.append(oct("file-directory"), el("b", null, x.label), el("span", "mono", x.repos === 1 ? "1 repo" : L("common.n_repos", { n: x.repos })));
      if (x.current) b.append(oct("check", "sel"));
      b.onclick = async () => { if (x.current) return; try { await useRoot(x.path); await loadSetup(); renderSetup(); } catch (e) { toast(e.message, "error"); } };
      list.append(b);
    }
    const other = el("button", "proj"); other.type = "button"; other.append(oct("search"), el("span", null, L("setup.another_folder")));
    other.onclick = () => pickRoot(async () => { await loadSetup(); renderSetup(); });
    list.append(other);
    body.append(list);
  } else if (setupStep === 1) {
    const g = setup.gh;
    if (g.loggedIn) body.append(chk(true, L("setup.signed_u", { u: g.user }), L("setup.each_tasks_github_tab_uses")));
    else if (!g.installed) {
      body.append(chk(false, L("setup.cant_find_gh_github_cli"), L("setup.install_cli_github_com_check")));
      const a = el("a", "btn sm", L("setup.open_cli_github_com")); a.href = "https://cli.github.com"; a.target = "_blank"; a.rel = "noopener noreferrer";
      const row = el("div", "setupacts"); row.append(a, recheck()); body.append(row);
    } else {
      body.append(chk(false, L("setup.gh_installed_but_not_signed"), L("setup.sign_terminal_check_again")));
      const cmd = el("div", "cmdrow"), c = el("code", null, "gh auth login");
      const cp = el("button", "btn sm", L("common.copy")); cp.type = "button";
      cp.onclick = () => navigator.clipboard.writeText("gh auth login").then(() => toast(L("common.copied")), () => toast(L("common.could_not_copy"), "error"));
      cmd.append(c, cp); body.append(cmd);
      const row = el("div", "setupacts"); row.append(recheck()); body.append(row);
    }
  } else {
    const j = setup.jira;
    if (j.configured) body.append(chk(true, L("setup.connected_s_e", { s: j.site, e: j.email }), L("setup.each_project_linked_jira_project")));
    else {
      const d = el("div", "chk"); const t = el("div");
      t.append(el("b", null, L("setup.jira_optional")), el("p", null, L("setup.connect_see_sprint_create_issues")));
      d.append(oct("issue-opened"), t); body.append(d);
      const b = el("button", "btn sm", L("common.connect_jira")); b.type = "button";
      b.onclick = () => { $("#jiraBtn").click(); $("#jiraDlg").addEventListener("close", async () => { await loadSetup(); renderSetup(); }, { once: true }); };
      const row = el("div", "setupacts"); row.append(b); body.append(row);
    }
  }
}
async function finishSetup() {
  try { await api("/api/setup/done", {}); state.onboarded = true; } catch {}
  $("#setupDlg").close();
}
$("#setupBack").onclick = () => { setupStep = Math.max(0, setupStep - 1); renderSetup(); };
$("#setupNext").onclick = () => {
  if (setupStep < 2) { setupStep++; renderSetup(); return; }
  finishSetup(); toast(L("setup.all_set"));
};
$("#setupSkip").onclick = finishSetup;
$("#setupDlg").addEventListener("cancel", () => { api("/api/setup/done", {}).catch(() => {}); });

refreshState().then(() => {
  for (const c of state.chats) lastStatus[c.id] = c.status;
  if (location.hash.startsWith(DRAFT_LINK)) return void importDrafts();
  if (!state.onboarded) openSetup();
  if (!pageFromHash(location.hash)) openFromHash(location.hash.slice(1));
});
// Every <select> opens our own list (see .selpop): same look in the desktop app (WebKitGTK) and in the browser.
// The native select stays underneath, so its value, its change events and arrow keys on it work as before.
(() => {
  const pop = el("div", "selpop"); pop.setAttribute("role", "listbox"); pop.tabIndex = -1;
  const top = "popover" in HTMLElement.prototype; if (top) pop.popover = "manual";
  let sel = null, at = null, items = [], act = -1, find = null, empty = null; // at: where the select was when it opened; find: the search box long lists get
  const close = (refocus) => {
    if (!sel) return;
    const s = sel; sel = null; find = null; s.classList.remove("selopen");
    if (top && pop.matches(":popover-open")) pop.hidePopover(); pop.classList.remove("open");
    if (refocus) s.focus({ preventScroll: true });
  };
  const mark = (i, scroll) => {
    items[act]?.el.classList.remove("act"); act = i;
    if (items[i]) { items[i].el.classList.add("act"); if (scroll) items[i].el.scrollIntoView({ block: "nearest" }); }
  };
  const pick = (i) => {
    const it = items[i]; if (!it || it.opt.disabled) return;
    const s = sel; close(true);
    // The page may have filled the select again while the list was open: the same option, among the ones it has now.
    const opt = it.opt.isConnected ? it.opt : [...s.options].find((o) => o.value === it.opt.value);
    if (!opt || opt.disabled) return;
    if (s.selectedIndex !== opt.index) {
      s.selectedIndex = opt.index;
      s.dispatchEvent(new Event("input", { bubbles: true })); s.dispatchEvent(new Event("change", { bubbles: true }));
    }
  };
  const shown = (i) => items[i] && !items[i].opt.disabled && !items[i].el.hidden;
  const filter = () => {
    const t = find.value.trim().toLowerCase();
    for (const it of items) it.el.hidden = !!t && !it.el.textContent.toLowerCase().includes(t);
    for (const g of pop.querySelectorAll(".g")) {
      let n = g.nextElementSibling, any = false;
      for (; n?.classList.contains("o"); n = n.nextElementSibling) any ||= !n.hidden;
      g.hidden = !any;
    }
    empty.hidden = items.some((it) => !it.el.hidden);
    mark(items.findIndex((_, i) => shown(i)), true);
  };
  const open = (s) => {
    close(false); sel = s; items = []; act = -1; pop.replaceChildren();
    let group = null;
    for (const o of s.options) {
      if (o.hidden) continue;
      const g = o.parentElement.tagName === "OPTGROUP" ? o.parentElement : null;
      if (g && g !== group) pop.append(el("div", "g", g.label));
      group = g;
      const d = el("div", "o", o.textContent); d.setAttribute("role", "option"); d.title = o.textContent;
      d.setAttribute("aria-selected", String(o.selected)); if (o.disabled) d.setAttribute("aria-disabled", "true");
      const i = items.length; items.push({ opt: o, el: d });
      d.onpointermove = () => { if (act !== i && !o.disabled) mark(i, false); };
      d.onclick = () => pick(i);
      pop.append(d);
    }
    if (!items.length) { sel = null; return; }
    if (items.length > 10) { // long lists (Jira boards, dashboards, sprints…) get a search box on top
      find = el("input", "input selfind"); find.type = "search"; find.autocomplete = "off";
      find.placeholder = L("common.search_options"); find.setAttribute("aria-label", L("common.search_options"));
      find.oninput = filter;
      empty = el("div", "none", L("common.no_options_match")); empty.hidden = true;
      pop.prepend(find); pop.append(empty);
    }
    // Inside a modal dialog the list must live in the dialog, or the dialog makes it unclickable.
    (s.closest("dialog") || document.body).append(pop);
    const r = at = s.getBoundingClientRect(), vh = innerHeight, below = vh - r.bottom - 8, above = r.top - 8;
    const up = below < 200 && above > below;
    Object.assign(pop.style, { minWidth: `${Math.max(160, r.width)}px`, maxHeight: `${Math.max(120, Math.min(360, up ? above : below))}px`,
      left: "0px", top: "0px", bottom: "auto", height: "" });
    s.classList.add("selopen");
    if (top) pop.showPopover(); else pop.classList.add("open");
    const w = pop.offsetWidth, h = pop.offsetHeight;
    if (find) pop.style.height = `${h}px`; // filtering must not make the list jump
    pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
    pop.style.top = `${up ? r.top - h - 4 : r.bottom + 4}px`;
    const cur = items.findIndex((it) => it.opt.selected);
    mark(cur >= 0 ? cur : items.findIndex((it) => !it.opt.disabled), true);
    find?.focus({ preventScroll: true });
  };
  const usable = (t) => t instanceof HTMLSelectElement && !t.disabled && !t.multiple && t.size <= 1;
  document.addEventListener("mousedown", (e) => {
    if (pop.contains(e.target)) { if (e.target !== find) e.preventDefault(); return; } // keep focus where it is
    if (usable(e.target) && e.button === 0) {
      e.preventDefault();
      if (sel === e.target) return close(true);
      e.target.classList.add("bymouse"); e.target.focus({ preventScroll: true }); open(e.target);
    } else close(false);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLSelectElement) e.target.classList.remove("bymouse"); // keyboard again: show the ring
    if (sel) {
      const step = (d) => { let i = act; do { i += d; } while (items[i] && !shown(i)); if (items[i]) mark(i, true); };
      const k = e.key;
      if (k === "ArrowDown") step(1); else if (k === "ArrowUp") step(-1);
      else if (k === "Enter" || (k === " " && !find)) pick(act);
      else if (k === "Escape") close(true);
      else if (k === "Tab") { close(!!find); return; } // from the search box, Tab goes on from the select
      else if (find) return; // everything else types in the search box
      else if (k === "Home") { act = -1; step(1); } else if (k === "End") { act = items.length; step(-1); }
      else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const n = items.findIndex((it, i) => i > act && !it.opt.disabled && it.el.textContent.toLowerCase().startsWith(k.toLowerCase()));
        const m = n >= 0 ? n : items.findIndex((it) => !it.opt.disabled && it.el.textContent.toLowerCase().startsWith(k.toLowerCase()));
        if (m >= 0) mark(m, true);
      } else return;
      e.preventDefault(); e.stopImmediatePropagation(); return;
    }
    // Keys that open the native menu open ours.
    if (usable(e.target) && !e.ctrlKey && !e.metaKey && ((e.altKey && /^Arrow(Down|Up)$/.test(e.key)) || (!e.altKey && (e.key === " " || e.key === "Enter")))) {
      e.preventDefault(); e.stopImmediatePropagation(); open(e.target);
    }
  }, true);
  // Only a scroll that moves the select: the conversation goes down by itself while Claude writes.
  addEventListener("scroll", (e) => {
    if (!sel || pop.contains(e.target)) return;
    const r = sel.getBoundingClientRect();
    if (Math.abs(r.top - at.top) > 1 || Math.abs(r.left - at.left) > 1) close(false);
  }, true);
  addEventListener("resize", () => close(false));
  addEventListener("blur", () => close(false));
  document.addEventListener("focusout", (e) => { if (e.target instanceof HTMLSelectElement && e.target !== sel) e.target.classList.remove("bymouse"); });
  document.addEventListener("focusin", (e) => { if (sel && e.target !== sel && !pop.contains(e.target)) close(false); });
  document.addEventListener("close", () => close(false), true); // a dialog closed under it
})();
