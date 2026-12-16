// ---------- QA (top bar → QA): "Listo para probar", the dev's checks and Playwright, in the Jira tab ----------
// Its own block: refreshJira only calls qaDecorateRow for each ticket and qaAfterJira once the list is on screen.
// Readiness is asked lazily for the tickets on screen, in one request (the server caches it 60 s, and so does the page).
const qaRole = () => state.role === "qa";
// The skill with the workflow: the project's own team's, else the one in Preferences.
const teamFlowSkill = (project) => (state.projectTeams?.[project] ? state.projectTeams[project].flowSkill : state.team?.flow?.skill || "");
let qaReadyOnly = localStorage.getItem("panelQaReady") === "1"; // "Para probar": only green and yellow, green first
const qaReadyMem = new Map(); // "project|KEY" -> { t, data } (list view: counts only)
const qaTicketMem = new Map(); // "project|KEY" -> { t, data } (detail: with the dev's standards and screenshots)
const qaSetupMem = new Map(); // project -> { t, p } : Playwright configs and testing skills
const QA_TTL = 60_000;
const QR_RANK = { green: 0, yellow: 1, grey: 2 };
const QR_ICON = { green: "check-circle-fill", yellow: "clock", grey: "dot-fill" };
const QR_STD_ICON = { pass: "check-circle-fill", fail: "x-circle-fill", pending: "clock", skip: "skip" };
const qrReason = (r) => L(r.t, r.v);
const qaMemGet = (m, k) => { const h = m.get(k); return h && Date.now() - h.t < QA_TTL ? h.data : null; };

function qaDecorateRow(row, i, project) {
  if (!qaRole()) return;
  row.dataset.key = i.key;
  row.dataset.pos = String(row.parentNode ? row.parentNode.querySelectorAll(".jissue").length : 0);
  const line = el("button", "qr-line"); line.type = "button"; line.setAttribute("aria-expanded", "false");
  line.append(el("span", "qr-badge qr-wait", L("common.checking")), el("span", "qr-why"), oct("chevron-down"));
  line.title = L("qa.see_why_devs_checks");
  line.onclick = () => qaToggleDetail(row, i, project, line);
  row.querySelector(".jtop").after(line);
  const known = qaMemGet(qaReadyMem, `${project}|${i.key}`);
  if (known) qaPaintRow(row, known);
}
function qaPaintRow(row, r) {
  const line = row.querySelector(".qr-line");
  if (!line) return;
  const badge = line.querySelector(".qr-badge"), why = line.querySelector(".qr-why");
  if (!r || r.error || !r.verdict) {
    badge.className = "qr-badge qr-grey"; badge.replaceChildren(document.createTextNode(L("qa.no_data")));
    why.textContent = r?.error && r.error !== "not found" ? r.error : ""; row.dataset.level = "grey"; return;
  }
  const v = r.verdict;
  row.dataset.level = v.level;
  badge.className = "qr-badge qr-" + v.level;
  badge.replaceChildren(oct(QR_ICON[v.level]), document.createTextNode(L(v.label)));
  // The line shows the most telling reason (the PR one, else the status); the title has all of them.
  const main = v.reasons.find((x) => /^\{p\}/.test(x.t)) || v.reasons[0];
  why.textContent = main ? qrReason(main) : "";
  line.title = v.reasons.map(qrReason).join("\n");
}
async function qaAfterJira(list, project, fresh) {
  if (!qaRole()) return;
  const rows = [...list.querySelectorAll(".jissue[data-key]")];
  qaFilterChip(list);
  if (!rows.length) return;
  const seq = (qaAfterJira.seq = (qaAfterJira.seq || 0) + 1);
  // Playwright and skills: once per project (5 min), they don't change with the list.
  qaSetupFor(project).then((s) => { if (!list.isConnected) return; for (const row of rows) qaE2eButtons(row, project, s); qaToolsNote(list, project, s); }).catch(() => {});
  const keys = rows.map((r) => r.dataset.key).filter((k) => fresh || !qaMemGet(qaReadyMem, `${project}|${k}`));
  if (keys.length) {
    try {
      const r = await api(`/api/jira/ready?project=${encodeURIComponent(project)}&keys=${keys.map(encodeURIComponent).join(",")}${fresh ? "&fresh=1" : ""}`);
      for (const [k, v] of Object.entries(r.items || {})) qaReadyMem.set(`${project}|${k}`, { t: Date.now(), data: v });
    } catch (e) {
      if (seq !== qaAfterJira.seq || !list.isConnected) return;
      for (const row of rows) { const b = row.querySelector(".qr-badge"); if (b && b.classList.contains("qr-wait")) { b.className = "qr-badge qr-grey"; b.textContent = L("qa.no_data"); row.querySelector(".qr-why").textContent = e.message; } }
      return;
    }
  }
  if (seq !== qaAfterJira.seq || !list.isConnected) return;
  for (const row of rows) qaPaintRow(row, qaMemGet(qaReadyMem, `${project}|${row.dataset.key}`));
  qaApplyFilter(list);
}
// "Para probar": a chip on top of the groups. On: green first, then yellow; "Aún no" hidden.
function qaFilterChip(list) {
  let bar = list.querySelector(".jcats");
  if (!bar) { bar = el("div", "jcats"); list.prepend(bar); }
  const b = el("button", "jscope qr-chip"); b.type = "button"; b.setAttribute("aria-pressed", String(qaReadyOnly));
  b.append(oct("checklist"), document.createTextNode(L("qa.test")));
  b.title = L("qa.only_those_ready_almost_ready");
  b.onclick = () => { qaReadyOnly = !qaReadyOnly; localStorage.setItem("panelQaReady", qaReadyOnly ? "1" : "0"); b.setAttribute("aria-pressed", String(qaReadyOnly)); qaApplyFilter(list); };
  bar.append(b);
}
function qaApplyFilter(list) {
  const rows = [...list.querySelectorAll(".jissue[data-key]")], groups = [...list.querySelectorAll(".jgroup")];
  const rank = (r) => (qaReadyOnly && r.dataset.level ? QR_RANK[r.dataset.level] : 0);
  rows.sort((a, b) => rank(a) - rank(b) || Number(a.dataset.pos) - Number(b.dataset.pos));
  for (const r of rows) { r.hidden = qaReadyOnly && r.dataset.level === "grey"; r.parentNode.append(r); }
  // Statuses with nothing to test go away with their tickets, and the one with the readiest goes first.
  const best = (g) => Math.min(...[...g.querySelectorAll(".jissue")].map(rank));
  groups.forEach((g, n) => { g.dataset.pos ??= String(n); const seen = [...g.querySelectorAll(".jissue")].filter((r) => !r.hidden).length; g.hidden = !seen; g.querySelector(".counter").textContent = String(seen); });
  const last = groups.at(-1)?.nextSibling || null;
  groups.sort((a, b) => best(a) - best(b) || Number(a.dataset.pos) - Number(b.dataset.pos)).forEach((g) => list.insertBefore(g, last));
  list.querySelector(".qr-empty")?.remove();
  if (qaReadyOnly && rows.length && rows.every((r) => r.hidden)) list.append(el("div", "jnote qr-empty", L("qa.none_ready_test_yet")));
}

function qaSetupFor(project, fresh) {
  const hit = qaSetupMem.get(project);
  if (!fresh && hit && Date.now() - hit.t < 300_000) return hit.p;
  const p = api(`/api/qa/setup?project=${encodeURIComponent(project)}`);
  qaSetupMem.set(project, { t: Date.now(), p });
  p.catch(() => qaSetupMem.delete(project));
  return p;
}
// With a Playwright config in the project: "Escribir el test e2e de este ticket" and "Ejecutar los e2e", next to "Probar (QA)".
function qaE2eButtons(row, project, setup) {
  if (!setup?.playwright?.length || row.querySelector(".qr-e2e")) return;
  const pop = row.querySelector(".jr-pop"); // the new pages: two more lines of its "···"
  let btns = pop || row.querySelector(".jbtns");
  if (!btns) { btns = el("div", "jbtns"); row.append(btns); }
  const key = row.dataset.key, summary = row.querySelector(".jsum")?.textContent || "";
  const where = setup.playwright.map((x) => (x.repo ? `${x.repo}/` : "") + x.config).join(", ");
  for (const [mode, icon, label, help] of [
    ["e2e-write", "pencil", "qa.write_tickets_e2e_test", "qa.opens_task_where_claude_writes"],
    ["e2e-run", "play", "qa.run_e2e_tests", "qa.opens_task_where_claude_runs"],
  ]) {
    const t = linkedTask(project, (c) => c.qaKind === mode && jiraKeyOf(c) === key);
    const b = el("button", pop ? "qr-e2e" : "btn sm qr-e2e"); b.type = "button";
    b.append(oct(icon), document.createTextNode(t && !t.archived ? L(mode === "e2e-write" ? "qa.open_e2e_test" : "qa.open_e2e_run") : L(label)));
    b.title = t && !t.archived ? L("qa.open_task_k", { k: key }) : L(help, { w: where });
    b.onclick = () => (t && !t.archived ? openLinked(t) : qaE2e({ key, summary }, b, mode));
    if (pop) { b.addEventListener("click", () => { pop.parentNode.open = false; }); pop.lastChild.before(b); } else btns.append(b);
  }
}
// Testing skills or plugins switched off in this project: one line above the list, with a one-click enable.
function qaToolsNote(list, project, setup) {
  list.querySelector(".qr-tools")?.remove();
  const off = [...setup.skills.filter((x) => !x.enabled).map((x) => ["skill", x.name]), ...setup.plugins.filter((x) => !x.enabled).map((x) => ["plugin", x.name])];
  if (!setup.playwright?.length || !off.length) return;
  const note = el("div", "jnote qr-tools");
  note.append(document.createTextNode(L("qa.e2e_tests_testing_skills_switched", { l: off.map((x) => x[1]).join(", ") }) + " "));
  const on = el("button", "linkbtn qr-enable"); on.type = "button";
  on.append(oct("plug"), document.createTextNode(off.length === 1 ? L("qa.turn_n_project", { n: off[0][1] }) : L("qa.turn_c_testing_skills_project", { c: off.length })));
  on.onclick = () => qaEnableTools(project, off, on);
  note.append(on);
  (list.querySelector(".jcats") || list.firstChild)?.after(note);
}
async function qaEnableTools(project, list, btn) {
  btn.disabled = true;
  try {
    for (const [kind, name] of list) await api("/api/tools", { project, kind, name, enabled: true });
    toast(L(list.length === 1 ? "qa.n_turned_p" : "qa.c_turned_p", { n: list[0][1], c: list.length, p: project }));
    await qaSetupFor(project, true);
    refreshJira();
  } catch (e) { toast(e.message, 6000, "error"); btn.disabled = false; }
}
// Same path as "Probar (QA)": the server gathers the ticket into files, then a task in its own copy gets a short message.
async function qaE2e(i, btn, mode) {
  const cur = sideChat();
  if (!cur || btn.disabled) return;
  const project = cur.project;
  const ws = state.projects.find((x) => x.name === project)?.workspace;
  const repo = cur.pseudo ? (ws ? ghRepoName : "") : cur.repo || "";
  const isRepo = cur.pseudo ? !ws || !!repo : cur.isRepo !== false;
  const was = [...btn.childNodes];
  btn.disabled = true; btn.replaceChildren(oct("sync", "spin"), document.createTextNode(L("common.gathering")));
  try {
    const g = await api("/api/jira/qa", { project, repo, key: i.key, mode });
    const branch = mode === "e2e-write" ? `e2e/${i.key}` : `qa/${i.key}-e2e`;
    const { id } = await api("/api/chats", { project, repo, title: `${i.key} · e2e · ${i.summary}`.slice(0, 80), jiraKey: i.key, qa: g.id, text: g.text,
      chrome: mode === "e2e-write", mode: prefs.mode, ...newModel(), worktree: isRepo, branch: isRepo ? branch : "" });
    toast(L(mode === "e2e-write" ? "qa.x_task_write_e2e_test" : "qa.x_task_run_e2e_tests", { x: i.key }));
    await refreshState(); openChat(id); location.hash = id;
  } catch (e) { toast(e.message, 6000, "error"); }
  finally { btn.disabled = false; btn.replaceChildren(...was); }
  refreshJira(true);
}

// The expandable line: why, the PRs with their CI, and "Comprobaciones del DEV" (the quality report the dev attached to the PR).
async function qaToggleDetail(row, i, project, line) {
  const open = row.querySelector(".qr-detail");
  if (open) { open.remove(); line.setAttribute("aria-expanded", "false"); return; }
  const box = el("div", "qr-detail"); box.append(loading(L("common.loading")));
  line.after(box); line.setAttribute("aria-expanded", "true");
  const k = `${project}|${i.key}`;
  let r = qaMemGet(qaTicketMem, k);
  try {
    if (!r) { r = await api(`/api/jira/ticket?project=${encodeURIComponent(project)}&key=${encodeURIComponent(i.key)}`); qaTicketMem.set(k, { t: Date.now(), data: r }); }
  } catch (e) { box.replaceChildren(el("div", "jnote", e.message)); return; }
  if (!box.isConnected) return;
  qaRenderDetail(box, r);
}
function qrLink(href, text, cls) { const a = el("a", cls || null, text); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; }
function qaRenderDetail(box, r) {
  box.replaceChildren();
  if (r.error || !r.verdict) { box.append(el("div", "jnote", r.error || L("qa.no_data"))); return; }
  const ul = el("ul", "qr-reasons");
  for (const x of r.verdict.reasons) ul.append(el("li", null, qrReason(x)));
  box.append(ul);
  const live = (r.prs || []).filter((p) => p.state !== "CLOSED");
  if (!live.length) { box.append(el("div", "jnote", L("qa.no_linked_pr_no_dev"))); return; }
  for (const p of live) {
    const pr = el("div", "qr-pr");
    const head = el("div", "qr-prhead");
    head.append(oct(p.state === "MERGED" ? "git-merge" : "git-pull-request"), qrLink(p.url, `${p.repo.split("/").pop()}#${p.number}`, "qr-prnum"), el("span", "qr-prtitle", p.title || ""));
    const st = el("span", "qr-pill " + (p.state === "MERGED" ? "qr-merged" : p.draft ? "qr-draft" : "qr-open"), L(p.state === "MERGED" ? "common.merged" : p.draft ? "common.draft" : "common.open"));
    const ci = p.ci || { state: "none" };
    const ciPill = el("span", "qr-pill qr-ci-" + ci.state, L({ success: "qa.ci_green", failure: "qa.ci_red", pending: "qa.ci_running", none: "qa.no_ci" }[ci.state] || "qa.no_ci"));
    if (ci.failed?.length) ciPill.title = ci.failed.join("\n");
    const pills = el("div", "qr-pills"); pills.append(st, ciPill);
    pr.append(head, pills);
    if (p.error) pr.append(el("div", "jnote", p.error));
    pr.append(qaChecksBlock(p));
    box.append(pr);
  }
}
function qaChecksBlock(p) {
  const wrap = el("div", "qr-checks");
  const title = el("div", "qr-chtitle"); title.append(oct("shield-check"), el("b", null, L("qa.devs_checks")));
  wrap.append(title);
  const c = p.checks;
  if (!c) { wrap.append(el("div", "qr-none", L("common.dev_hasnt_attached_any_checks"))); return wrap; }
  const sum = el("div", "qr-chsum");
  sum.append(document.createTextNode(c.fail ? L("qa.f_n_fail", { f: c.fail, n: c.total }) : L("qa.p_n_met", { p: c.pass, n: c.total })));
  if (c.sha) sum.append(document.createTextNode(" · " + L("qa.checked")), el("code", null, c.sha));
  if (c.dirty) sum.append(document.createTextNode(" " + L("common.uncommitted_changes")));
  if (c.url) sum.append(document.createTextNode(" · "), qrLink(c.url, L("qa.see_github")));
  wrap.append(sum);
  if (c.stale) {
    const w = el("div", "qr-stale"); w.append(oct("alert"), document.createTextNode(L("qa.pr_b_what_checked_may", { b: (c.head || "").slice(0, 7) })));
    wrap.append(w);
  } else if (c.sha && c.head) wrap.append(el("div", "qr-fresh", L("qa.prs_latest_commit")));
  const list = el("ul", "qr-stds");
  for (const it of c.items || []) {
    const li = el("li", "qr-std qr-" + it.state);
    const top = el("div", "qr-stdtop"); top.append(oct(QR_STD_ICON[it.state] || "clock"), el("span", "qr-stdname", it.name));
    if (it.warnOnly) top.append(el("span", "qr-note", L("common.only_warns")));
    li.append(top);
    if (it.result) li.append(el("div", "qr-stdres", it.result));
    if (it.shots?.length) {
      const shots = el("div", "qr-shots");
      for (const s of it.shots.slice(0, 12)) { const a = qrLink(s.url, s.label || L("common.screenshot"), s.failed ? "qr-shotbad" : ""); a.prepend(oct("eye")); shots.append(a); }
      if (it.shots.length > 12) shots.append(el("span", "qr-note", L("qa.n_more", { n: it.shots.length - 12 })));
      li.append(shots);
    }
    list.append(li);
  }
  wrap.append(list);
  return wrap;
}
// Changing the role in the top bar redraws the Jira tab with or without the QA view.
new MutationObserver(() => { if (jiraFor) refreshJira(); }).observe(document.body, { attributes: true, attributeFilter: ["data-role"] });

