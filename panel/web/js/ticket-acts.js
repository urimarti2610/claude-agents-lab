// ---------- the open ticket's actions: the one that comes next, in sight, and all of them in a menu with a search box ----------
// The menu (Ctrl+K, "Acciones" or a PR's ⋯) holds the same buttons there were on the page, with their confirmations: each keeps
// what it does, and the menu stays while it works or asks "sure?".

// What comes next, the most pressing first: { do, pr }. do: task (Claude waits there), fix, merge, give, test, move or "" (nothing for you now).
// prs: the ticket's PRs, or null while GitHub answers.
function tkNext({ task = "", qa = false, kind = "", mine = true, pm = false, next = "", prs = null, hasPr = false }) {
  if (task === "waiting") return { do: "task" };
  if (task === "working") return { do: "" };
  const open = pm ? [] : (prs || []).filter((p) => p.state === "OPEN");
  const can = open.filter((p) => !p.draft && !p.error && p.gh);
  const bad = can.find((p) => p.conflicts || p.ci?.state === "failure" || p.changesBy?.length || p.review === "CHANGES_REQUESTED");
  if (bad) return { do: "fix", pr: bad };
  const ready = can.find((p) => ghPrVerdict(p)[0] === "approved" && !ghMergeWhyNot(p));
  if (ready) return { do: "merge", pr: ready };
  if (open.length) return { do: "", pr: open[0] };
  if (!prs && hasPr && !pm) return { do: "" }; // Jira knows of one: what it needs comes with GitHub's answer
  if (!pm && ["ready", "qa"].includes(kind) && !qa) return { do: "test" };
  const merged = (prs || []).some((p) => p.state === "MERGED");
  if (next && mine && ((merged && kind !== "todo") || ["qa", "deploy", "verify"].includes(kind) || (pm && kind !== "todo"))) return { do: "move", merged };
  if (!pm && !task && ["todo", "progress", "review", ""].includes(kind)) return { do: "give" };
  return { do: "" };
}
// Why a PR can't be merged now, or "".
function ghMergeWhyNot(p) {
  if (p.draft) return L("ticket.why_draft");
  if (p.conflicts) return L("ticket.pr_v_conflicts");
  if (p.autoMerge) return L("github.auto_merge_on");
  if (!p.gh?.methods?.length) return L("ticket.why_not_allowed");
  if (p.behind) return L("signals.gh_behind", { b: p.base || "main" });
  return p.mergeState === "BLOCKED" ? L("ticket.why_blocked") : "";
}

// Everything the bar and the menu need to know of the ticket on screen.
function tkFacts(v) {
  const { ticket, data, project } = v, at = data.states.findIndex((x) => flowKey(x.name) === flowKey(ticket.status)), s = data.states[at] || { name: ticket.status, unknown: data.states.length > 0 };
  const kind = s.kind || "", pm = state.role === "pm", r = pm ? null : tkPrData(project, ticket.key);
  const issue = { ...ticket, url: ticket.url || (state.jiraSite ? `https://${state.jiraSite}/browse/${ticket.key}` : ""), category: ticket.category || (kind === "done" ? "done" : kind === "todo" ? "new" : "indeterminate") };
  const task = v.tasks.find((t) => t.status === "waiting") || v.tasks[0] || null, path = data.states.length > 0 && !s.unknown;
  return { s, kind, pm, issue, task, path, mine: !path || data.mine.some((n) => flowKey(n) === flowKey(ticket.status)), prs: r ? (r.prs || []).filter((p) => p.state !== "CLOSED") : null,
    next: (kind !== "done" && at >= 0 && data.states[at + 1]?.name) || "", qa: v.tasks.some((t) => t.qa),
    repos: state.projects.find((p) => p.name === project && p.workspace)?.repos || [], canGive: !pm && !task && ["todo", "progress", "review", ""].includes(kind), canTest: !pm && ["ready", "qa"].includes(kind) && !v.tasks.some((t) => t.qa) };
}
const tkPrCtx = (v) => ({ project: v.project, jiraKey: v.ticket.key, refresh: () => { tkPrData(v.project, v.ticket.key, true); refreshCamino(true); }, sent: (id) => openWhole(id) });
// A PR's buttons, loose: the one asked for (merge, fix…) or all of them.
const tkPrButtons = (v, p) => [...ghPrActs(tkPrCtx(v), p).querySelectorAll("button, a")];
const tkPrButton = (v, p, k) => tkPrButtons(v, p).find((b) => b.dataset.k?.startsWith(`pr-${k}:`));

// Its actions that are not a PR's.
const tkDo = {
  give: (v, f) => tkButton("give", "btn", "play", L("common.give_claude"), (b) => tkGive(giveToClaude, f.issue, b)),
  test: (v, f) => tkButton("test", "btn", "checklist", L("ticket.test_with_claude"), (b) => tkGive(qaIssue, f.issue, b)),
  move: (v, f) => { const b = tkButton("next", "btn", "chevron-right", L("jira_flow.move_to_x", { x: f.next }), (x) => moveNext(f.issue, v.project, f.next, x)); b.title = L("jira_flow.move_to_x_title", { k: v.ticket.key, x: f.next }); return b; },
};
// Under the title: how it is, in a line; what comes next, in green; the comments; and the rest, in the menu.
function tkBar(v) {
  const f = tkFacts(v), { task } = f, n = tkNext({ ...f, task: task?.status || (task ? "idle" : ""), hasPr: !!v.ticket.pr });
  const box = el("section", "tk-bar"), say = el("p", "tk-say"), row = el("div", "tk-acts"), own = task?.id || v.archived || v.id;
  box.setAttribute("aria-label", L("ticket.acts"));
  const line = (icon, text, cls) => say.append(oct(icon, cls), el("span", null, text));
  if (task && ["waiting", "working"].includes(task.status)) line(STATUS_ICON[task.status], L(task.status === "waiting" ? "ticket.task_waiting" : "ticket.task_working"), "st-" + task.status + (task.status === "working" ? " spin" : ""));
  else if (n.pr) { const [kind, icon, label] = ghPrVerdict(n.pr); line(icon, L("ticket.say_pr", { n: n.pr.number, v: label }), "v-" + kind); }
  else if (n.do === "move" && n.merged) line("git-merge", L("ticket.say_merged"), "v-merged");
  else if (task) line(STATUS_ICON[task.status] || "check-circle", L("ticket.task_idle"), "st-" + task.status);
  else if (v.archived) line("archive", L("ticket.task_archived"));
  else if (f.kind !== "done") line("person", L(!f.path ? "ticket.not_started" : f.mine ? "ticket.yours" : "ticket.not_yours"));
  const main = ["fix", "merge"].includes(n.do) ? tkPrButton(v, n.pr, n.do) : tkDo[n.do]?.(v, f);
  if (["give", "test"].includes(n.do) && f.repos.length) row.append(tkRepo(v, f.repos));
  if (main) { main.className = "btn" + (f.mine || ["fix", "merge"].includes(n.do) ? " primary" : ""); row.append(main); }
  if (own) { const b = tkButton("whole", "btn" + (n.do === "task" ? " primary" : ""), "comment-discussion", L("ticket.open_task"), () => openWhole(own)); b.title = L("ticket.open_task_help"); row.append(b); }
  const all = tkButton("acts", "btn", "", L("ticket.acts"), () => openActs()), combo = keys.acts?.[0];
  all.setAttribute("aria-haspopup", "dialog"); if (combo) all.append(el("kbd", null, showCombo(combo)));
  row.append(tkcButton(v, f), all);
  if (say.childNodes.length) box.append(say);
  box.append(row);
  return box;
}

// ---- the menu ----
let actsView = null; // what the ticket on screen was drawn with
// [title, its buttons] each. `pr`: only that one's.
function tkActGroups(v, pr) {
  const f = tkFacts(v), out = [], { ticket, project } = v;
  for (const p of f.prs || []) {
    if (p.state !== "OPEN" || !p.gh || (pr && p.url !== pr.url)) continue;
    const rows = tkPrButtons(v, p), why = ghMergeWhyNot(p);
    if (why && !rows.some((b) => b.dataset.k?.startsWith("pr-merge:"))) { const b = tkButton("no-merge", "", "git-merge", L("signals.gh_merge"), () => {}); b.disabled = true; b.append(el("small", null, why)); rows.unshift(b); }
    const link = extLink(p.url, L("comments.open_github")); link.prepend(oct("link-external")); rows.push(link);
    out.push([`${L("ticket.g_pr", { n: p.number })} · ${p.title || ""}`, rows]);
  }
  if (pr) return out;
  const jira = f.issue.url && extLink(f.issue.url, L("comments.open_jira")); if (jira) jira.prepend(oct("link-external"));
  const later = (fn) => () => { fn(); renderPages(); }; // opens something on the page
  out.push([ticket.key, [
    f.next && tkDo.move(v, f),
    tkButton("move", "", "issue-opened", L("ticket.change_status") + "…", later(() => { tkMoving = ticket.key; tkNodes.delete("move:" + ticket.key); tkGoTo = ".tk-move"; })),
    tkButton("cmts", "", "comment-discussion", L("comments.title"), () => { tkcOpen(); tkGoTo = '#tkcTabs [aria-selected="true"]'; }),
    tkButton("focus", "", tkFocus ? "screen-normal" : "screen-full", L(tkFocus ? "ticket.focus_off" : "ticket.focus"), later(() => { tkFocus = !tkFocus; })),
    !f.pm && tkButton("prs-fresh", "", "sync", L("ticket.prs_refresh"), () => { tkSpunAt = Date.now(); tkPrData(project, ticket.key, true); renderPages(); }),
    jira]]);
  const own = f.task?.id || v.archived || v.id;
  const where = (f.canGive || f.canTest) && f.repos.length && el("label", "acts-where", L("ticket.where_works")); if (where) where.append(tkRepo(v, f.repos));
  out.push(["Claude", [
    where, f.canGive && tkDo.give(v, f), f.canTest && tkDo.test(v, f),
    own && tkButton("whole", "", "tasklist", L("ticket.open_task"), () => openWhole(own)),
    ...(v.tasks.length > 1 ? v.tasks.map((t) => tkButton("task:" + t.id, "", STATUS_ICON[t.status] || "check-circle", t.title || L("left_panel.untitled"), () => openWhole(t.id))) : []),
    !f.task && tkButton("ask", "", "question", L("ticket.ask_open"), later(() => { tkAsking = ticket.key; tkGoTo = ".tk-ask textarea"; }))]]);
  return out.map(([t, rows]) => [t, rows.filter(Boolean)]);
}
let tkAsking = "", tkGoTo = ""; // the ticket with its "ask Claude" box open, and what gets the focus once drawn
// The open task's: what its head and its ⋯ have, each pressing that same button once the menu has closed.
function taskActGroups() {
  sayChrome();
  const from = [[...$("#heroJira").querySelectorAll("button"), $("#stopBtn"), $("#chatBtn"), $("#panelBtn"), ...$("#repoWarn").children]];
  for (const b of $("#moreMenu .pop").children) if (b.matches("hr")) from.push([]); else from.at(-1).push(b);
  return from.map((list) => ["", list.filter((b) => !b.hidden && getComputedStyle(b).display !== "none").map((b) => {
    const fold = b.matches("details"), src = fold ? b.querySelector("summary") : b, icon = src.querySelector(".oct")?.cloneNode(true), count = src.querySelector(".counter")?.textContent;
    const x = tkButton("p:" + (b.id || b.dataset.k), b.classList.contains("danger") ? "danger" : "", "", [...src.childNodes].filter((n) => !n.classList?.contains("counter")).map((n) => n.textContent.trim()).filter(Boolean).join(" ") + (count ? ` (${count})` : ""), () => {
      $("#actsDlg").close();
      setTimeout(() => { if (fold) $("#moreMenu").open = b.open = true; else b.click(); });
    });
    if (icon) x.prepend(icon); return x;
  })]).filter(([, rows]) => rows.length);
}
function openActs(pr) {
  const task = pageNow.name === "proyecto" && current && !current.pseudo;
  if (!task && (!ticketNow || !actsView || pageNow.name !== "camino")) return toast(L("ticket.acts_no_ticket"), 3000, "info");
  const box = $("#actsList"), q = $("#actsQ");
  $("#actsTitle").textContent = L("ticket.acts_title", { k: task ? cmTitle(current) : ticketNow.key });
  box.replaceChildren(...(task ? taskActGroups() : tkActGroups(actsView, pr)).map(([title, rows]) => {
    const g = el("section", "acts-g"), h = el("h3", null, title); h.title = title; h.hidden = !title;
    for (const b of rows) if (b.matches("button, a")) {
      b.className = b.classList.contains("danger") ? "danger" : "";
      const run = b.onclick;
      b.onclick = async (e) => {
        const r = run?.call(b, e);
        if (b.dataset.armed) return; // asks "sure?": the next click does it
        if (r?.then) await r.catch(() => {});
        if (b.isConnected && !box.querySelector(".working, [data-armed]")) $("#actsDlg").close(); // not under another one
      };
    }
    const on = rows.find((b) => b.dataset.pr)?.dataset.pr; if (on) g.dataset.lock = on; // a PR's: busy, only its group waits
    g.append(h, ...rows); return g;
  }));
  ghMark();
  q.value = ""; actsFilter();
  if (!$("#actsDlg").open) $("#actsDlg").showModal();
  readyToType(q);
}
const actsRows = () => [...$("#actsList").querySelectorAll("button:not([disabled]), a")].filter((b) => !b.hidden);
// By what each one says and its group: "merg 41" finds that PR's.
function actsFilter() {
  const words = ghFold($("#actsQ").value.trim()).split(/\s+/).filter(Boolean);
  let any = false;
  for (const g of $("#actsList").children) {
    const title = ghFold(g.firstChild.textContent); let some = false;
    for (const b of [...g.children].slice(1)) { const t = title + " " + ghFold(b.textContent); b.hidden = !words.every((w) => t.includes(w)); some ||= !b.hidden; }
    g.hidden = !some; any ||= some;
  }
  $("#actsNone").hidden = any;
  // The one Enter picks from the box.
  for (const b of $("#actsList").querySelectorAll(".first")) b.classList.remove("first");
  if (words.length) actsRows()[0]?.classList.add("first");
}
$("#actsQ").oninput = actsFilter;
$("#actsDlg").addEventListener("keydown", (e) => {
  const rows = actsRows(), i = rows.indexOf(document.activeElement), q = $("#actsQ");
  if (e.key === "ArrowDown") (rows[i + 1] || rows[0])?.focus();
  else if (e.key === "ArrowUp") (i > 0 ? rows[i - 1] : i === 0 ? q : rows.at(-1))?.focus();
  else if (e.key === "Enter" && e.target === q) { if (q.value.trim()) { rows[0]?.focus(); rows[0]?.click(); } }
  else if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey && e.target !== q && !e.target.matches("select")) return q.focus(); // goes on typing there
  else return;
  e.preventDefault();
});
// What it opened gets the focus; else the button it came from, drawn again meanwhile.
$("#actsDlg").addEventListener("close", () => {
  const to = tkGoTo && document.querySelector(tkGoTo); tkGoTo = "";
  if (to) { to.scrollIntoView({ block: "nearest" }); (to.matches("button, textarea") ? to : to.querySelector("button, select, textarea") || to).focus(); }
  else if (document.activeElement === document.body) ticketNow?.box.querySelector('[data-k="acts"]')?.focus({ preventScroll: true });
});
$("#actsDlg").addEventListener("click", (e) => { if (e.target === $("#actsDlg")) $("#actsDlg").close(); });
