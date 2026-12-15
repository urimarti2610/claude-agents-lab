// ---------- what the task hands over: its PRs and its ticket ----------
const PR_STATE = { open: "common.open", draft: "common.draft", merged: "common.merged", closed: "delivery.closed" };
const mover = (plan) => (plan.by === "panel" ? L("delivery.panel_moves") : plan.by === "person" ? L("delivery.q_moves", { q: plan.who }) : L("delivery.jira_moves"));
function renderDelivery() {
  const box = $("#delivery"), d = current?.delivery, t = d?.ticket, prs = d?.prs || [];
  // A task archived without PRs has nothing left to announce.
  const qa = !current?.archived && t?.plan?.qa;
  box.hidden = !prs.length && (!t?.plan || !!current?.archived);
  if (box.hidden) return box.replaceChildren();
  const row = (cls, icon, ...kids) => { const r = el("div", "dvrow " + cls); r.append(oct(icon), ...kids); return r; };
  const text = (s) => { const x = el("span", "dvtext", s); x.title = s; return x; };
  const key = () => (state.jiraSite ? extLink(`https://${state.jiraSite}/browse/${t.key}`, t.key) : el("b", null, t.key));
  const rows = prs.map((p) => row(p.state === "merged" ? "merged" : p.state === "open" ? "ok" : "", p.state === "merged" ? "git-merge" : "git-pull-request",
    extLink(p.url, `#${p.number}`), text(p.title || p.repo), el("span", "dvst", L(PR_STATE[p.state] || PR_STATE.open))));
  if (qa) {
    const done = !!t.moved && t.status === t.moved;
    rows.push(...qaRows(qa, t, done, row, text, key));
    box.classList.toggle("done", done);
    return box.replaceChildren(el("div", "dvhead", L(done ? "delivery.qa_done" : "delivery.when_qa_done")), ...rows);
  }
  if (!prs.length) rows.push(row("", "git-pull-request", text(L("delivery.open_pr"))));
  if (t && !t.plan?.qa) {
    const to = t.plan?.to, acted = !!t.acted?.length;
    if (t.error) rows.push(row("bad wrap", "alert", key(), text(L("delivery.could_not_move_e", { e: t.error }))));
    else if (t.held?.length) rows.push(...heldRows(t, row, text, key));
    else if (t.moved && (!t.status || t.status === t.moved)) rows.push(row("ok", "check-circle-fill", key(), text(`${t.from} → ${t.moved}`)));
    else if (t.note) rows.push(row("wrap", "info", key(), text(t.note)));
    else if (acted || t.status) rows.push(row("", "issue-opened", key(), text(L("delivery.s", { s: t.status }) + (to && to !== t.status && t.plan.by !== "panel" ? ` · ${L("delivery.t", { t: to })} ${mover(t.plan)}` : ""))));
    else if (t.plan) rows.push(row("", "issue-opened", key(), text(to ? `→ ${to} · ${mover(t.plan)}` : L("delivery.stays_progress_until_pr_merged"))));
  }
  box.classList.toggle("done", !!prs.length);
  box.replaceChildren(el("div", "dvhead", prs.length ? L(prs.length === 1 ? "delivery.created_1_pr" : "delivery.created_n_prs", { n: prs.length }) : L("delivery.when_done")), ...rows);
}
// The PR is open but a standard isn't met: the ticket waits, and the person can fix it or move it anyway.
function heldRows(t, row, text, key) {
  const id = current.id, acts = el("div", "dvacts"), fails = t.held.some((s) => s.state === "fail");
  const button = (cls, label, what) => {
    const b = el("button", "btn sm" + cls, label); b.type = "button"; b.disabled = current.status !== "idle";
    b.onclick = async () => { b.disabled = true; try { await api(`/api/chats/${id}/quality/${what}`, {}); } catch (e) { b.disabled = false; toast(e.message, "error"); } };
    acts.append(b);
  };
  if (fails) button(" primary", L("quality.ask_claude_fix"), "fix");
  button("", L("delivery.move_anyway_t", { t: t.plan.to }), "accept");
  const list = t.held.map((s) => `${s.name} (${(Q_STATE[s.state] || s.state).toLowerCase()})`).join(", ");
  return [row("wrap" + (fails ? " bad" : ""), fails ? "alert" : "clock", key(), text(L("delivery.held_t_x", { t: t.plan.to, x: list }))), acts];
}
// A QA task: the team's steps, and one button per result that moves the ticket (the person decides, not Claude).
function qaRows(qa, t, done, row, text, key) {
  if (done) return [row(t.result === "fail" ? "bad" : "ok", t.result === "fail" ? "x-circle-fill" : "check-circle-fill", key(), text(`${t.from} → ${t.moved}`))];
  const rows = qa.steps.map((s) => row("wrap", "circle", text(s))), acts = el("div", "dvacts"), id = current.id;
  rows.push(row(t.note ? "wrap" : "", t.note ? "info" : "issue-opened", key(), text(t.note || L("delivery.s", { s: t.status }))));
  let undefinedOne = false;
  for (const [result, name] of [["ok", "delivery.if_passes"], ["fail", "delivery.if_fails"]]) {
    const o = qa[result];
    if (o?.to && o.by !== "jira") {
      const b = el("button", "btn sm" + (result === "ok" ? " primary" : ""), L(result === "ok" ? "delivery.ok_t" : "delivery.error_t", { t: o.to }));
      b.type = "button"; b.title = L("delivery.moves_k_t_jira", { k: t.key, t: o.to });
      b.onclick = async () => {
        for (const x of acts.children) x.disabled = true;
        try { const r = await api(`/api/chats/${id}/qa-result`, { result }); toast(r.note || `${t.key} → ${r.status}`, r.note ? 8000 : 4000, r.note ? "warning" : undefined); refreshJira(true); }
        catch (e) { toast(e.message, 6000, "error"); }
        finally { for (const x of acts.children) x.disabled = false; }
      };
      acts.append(b);
      continue;
    }
    undefinedOne ||= !o?.to;
    const r = L(name);
    rows.push(row("wrap", "info", text(o?.to ? L("delivery.r_jira_moves_t", { r, t: o.to }) : o?.unknown ? L("delivery.r_s_doesnt_exist_jira", { r, s: o.unknown }) : L("delivery.r_team_document_doesnt_say", { r }))));
  }
  if (acts.children.length) rows.push(acts);
  if (undefinedOne && qa.url) { const p = el("div", "dvhead", L("delivery.set_qa_section") + " "); p.append(extLink(qa.url, L("delivery.team_document"))); rows.push(p); }
  return rows;
}
// The same on its ticket in the Jira tab, in one line.
function deliveryLine(t) {
  const prs = t.delivery?.prs || [];
  if (!prs.length) return null;
  const line = el("div", "jdeliv");
  for (const p of prs) { const s = el("span"); const a = extLink(p.url, `PR #${p.number}`); a.title = p.title || p.repo; s.append(a, document.createTextNode(" " + L(PR_STATE[p.state] || PR_STATE.open).toLowerCase())); line.append(s); }
  return line;
}
