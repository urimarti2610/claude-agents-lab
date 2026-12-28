// ---------- GitHub → Security: fix them all, or a few groups at a time ----------
// The server groups the open alerts by what fixes them (server/sec-groups.mjs). Here the person ticks groups and
// opens one task (one PR; Claude splits the groups among subagents) or one task per group (one PR each).
const secFixSkip = new Set(); // groups the person unticked, kept across redraws
const SECFIX_HIGH = new Set(["critical", "high"]);
function secFixCount(n) { return n === 1 ? L("secfix.n_alert") : L("secfix.n_alerts", { n }); }
function secFixName(grp) { return grp.kind === "secret" ? L("secfix.secrets") : grp.name; }
// One group as a line of the prompt.
function secFixLine(g, grp) {
  const urls = grp.alerts.map((a) => a.url).filter(Boolean).join(" "), count = secFixCount(grp.alerts.length), sev = grp.severity;
  if (grp.kind === "dep") {
    const ids = grp.alerts.map((a) => a.id || "#" + a.number).join(", ");
    const to = grp.fixedIn ? L("secfix.line_dep_to", { v: grp.fixedIn }) : L("secfix.line_dep_none");
    return L("secfix.line_dep", { sev, pkg: grp.name, eco: grp.ecosystem, man: grp.manifests.join(", "), count, ids, to, urls });
  }
  if (grp.kind === "code") {
    return L("secfix.line_code", { sev, tool: grp.tool || "Code scanning", rule: grp.name, desc: grp.description, count, where: grp.alerts.map((a) => a.where).filter(Boolean).join(", "), urls });
  }
  return L("secfix.line_secret", { sev, list: grp.alerts.map((a) => `${a.type} (#${a.number})`).join(", "), repo: g.repo, urls });
}
// What else the group says: where, and to which version.
function secFixMeta(grp) {
  const out = [secFixCount(grp.alerts.length)];
  if (grp.kind === "dep") out.push(grp.ecosystem, grp.fixedIn ? L("github.fixed_v", { v: grp.fixedIn }) : L("github.no_patch_yet"));
  if (grp.kind === "code") out.push(grp.tool, grp.paths.length > 1 ? L("secfix.n_files", { n: grp.paths.length }) : grp.paths[0] || "");
  return out.filter(Boolean).join(" · ");
}
async function secFixNewTask(project, repo, title, text, sources) {
  const ws = state.projects.find((x) => x.name === project)?.workspace;
  return api("/api/chats", { project, repo: ws ? repo : "", title: title.slice(0, 80), text, sources, mode: prefs.mode, ...newModel(), worktree: true });
}
// The open task working on any alert of a group, or null.
function secFixTask(project, grp) {
  const t = linkedTask(project, (c) => grp.alerts.some((a) => (c.sources || []).includes(a.source)));
  return t && !t.archived ? t : null;
}
// One task (one PR) for several groups of a repo: its title, its first message and the alerts it takes.
function secFixAll(g, sel) {
  const br = `fix/security-${new Date().toISOString().slice(0, 10)}`;
  return {
    title: sel.length === 1 ? L("secfix.title_one", { name: secFixName(sel[0]), sev: sel[0].severity }) : L("secfix.title_all", { n: sel.length }),
    text: L("secfix.task_all", { repo: g.repo, lines: sel.map((grp) => secFixLine(g, grp)).join("\n"), br, base: g.defaultBranch }),
    sources: sel.flatMap((grp) => grp.alerts.map((a) => a.source)),
  };
}
// The card on top of the Security tab, when there are two alerts or more. null otherwise.
function ghSecFix({ g, project, repo }) {
  const groups = g.security?.groups || [];
  if (groups.reduce((n, grp) => n + grp.alerts.length, 0) < 2) return null;
  // A group with an open task working on any of its alerts is shown with that task and can't be picked again.
  const rows = groups.map((grp) => ({ grp, task: secFixTask(project, grp) }));
  const box = el("div", "gh-secfix"), head = el("div", "gh-secfix-head"), h = el("h4", null, L("secfix.head"));
  head.append(oct("sparkle-fill"), h);
  const total = groups.reduce((n, grp) => n + grp.alerts.length, 0);
  const list = el("div", "gh-secfix-list"); list.setAttribute("role", "group"); list.setAttribute("aria-label", L("secfix.head"));
  const boxes = [];
  for (const { grp, task } of rows) {
    const row = el("div", "gh-secfix-row"), lbl = el("label"), cb = el("input");
    cb.type = "checkbox"; cb.dataset.key = grp.key; cb.disabled = !!task; cb.checked = !task && !secFixSkip.has(grp.key);
    cb.onchange = () => { cb.checked ? secFixSkip.delete(grp.key) : secFixSkip.add(grp.key); update(); };
    const sev = GH_SEV[grp.severity] || GH_SEV.low;
    const what = el("span", "gh-secfix-what"); what.append(el("b", null, secFixName(grp)), el("span", "muted", secFixMeta(grp)));
    lbl.append(cb, gst(sev[0], "alert", L(sev[1])), what);
    lbl.setAttribute("aria-label", L("secfix.group_aria", { name: secFixName(grp), sev: L(sev[1]), count: secFixCount(grp.alerts.length) }));
    row.append(lbl, ...(task ? [ownerButton(task, secFixName(grp), secFixName(grp))] : []));
    list.append(row); if (!task) boxes.push([cb, grp]);
  }
  const picked = () => boxes.filter(([cb]) => cb.checked).map(([, grp]) => grp);
  const pick = (label, test) => {
    const b = el("button", "linkbtn", label); b.type = "button";
    b.onclick = () => { for (const [cb, grp] of boxes) { cb.checked = test(grp); cb.checked ? secFixSkip.delete(grp.key) : secFixSkip.add(grp.key); } update(); };
    return b;
  };
  const picks = el("div", "gh-secfix-picks");
  picks.append(pick(L("secfix.pick_all"), () => true), pick(L("secfix.pick_high"), (grp) => SECFIX_HIGH.has(grp.severity)), pick(L("secfix.pick_none"), () => false));

  const one = el("button", "btn sm primary"); one.type = "button"; one.title = L("secfix.one_task_why");
  one.onclick = () => {
    const { title, text, sources } = secFixAll(g, picked());
    return ghFixTask(project, repo, one, title, text, sources);
  };
  // Several tasks at once: the first click asks, the second opens them.
  const each = el("button", "btn sm"); each.type = "button";
  let armed = false, disarm;
  each.onclick = () => {
    const sel = picked();
    if (sel.length > 1 && !armed) { armed = true; each.textContent = L("secfix.per_group_confirm", { n: sel.length }); disarm = setTimeout(() => { armed = false; update(); }, 5000); return; }
    clearTimeout(disarm); armed = false; update();
    return ghLock(each, L("github.creating_task"), async () => {
      for (const grp of sel) {
        await secFixNewTask(project, repo, L("secfix.title_one", { name: secFixName(grp), sev: grp.severity }),
          L("secfix.task_one", { repo: g.repo, line: secFixLine(g, grp), base: g.defaultBranch }), grp.alerts.map((a) => a.source));
      }
      toast(sel.length === 1 ? L("common.task_created") : L("secfix.tasks_created", { n: sel.length }), 6000, "success");
      await refreshState(); await refreshGh(true);
    });
  };
  each.title = L("secfix.per_group_why");
  const acts = el("div", "gbtns"); acts.append(one, each);
  const sum = el("p", "muted", L("secfix.summary", { a: total, n: groups.length }));
  // The buttons say how many groups are ticked; with none they are off.
  function update() {
    const n = picked().length;
    one.replaceChildren(oct("sparkle-fill"), document.createTextNode(n ? L("secfix.one_task", { n }) : L("secfix.one_task_0")));
    each.textContent = n ? L("secfix.per_group", { n }) : L("secfix.per_group_0");
    one.disabled = each.disabled = !n;
  }
  update();
  if (!boxes.length) { picks.hidden = true; acts.hidden = true; }
  box.append(head, sum, picks, list, acts);
  return ghBox(box, "secfix");
}
