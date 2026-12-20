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
    else if (t.moved && (!t.status || t.status === t.moved)) rows.push(row("ok", "check-circle-fill", key(), text(`${t.from} → ${t.moved}`)));
    else if (t.note) rows.push(row("wrap", "info", key(), text(t.note)));
    else if (acted || t.status) rows.push(row("", "issue-opened", key(), text(L("delivery.s", { s: t.status }) + (to && to !== t.status && t.plan.by !== "panel" ? ` · ${L("delivery.t", { t: to })} ${mover(t.plan)}` : ""))));
    else if (t.plan) rows.push(row("", "issue-opened", key(), text(to ? `→ ${to} · ${mover(t.plan)}` : L("delivery.stays_progress_until_pr_merged"))));
  }
  const rv = t && !t.plan?.qa && (state.deptReview !== "off" || d.review) && prs.some((p) => p.state === "open" || p.state === "draft") ? reviewRows(d.review, row, text, { id: current.id, key: jiraKeyOf(current) }) : [];
  box.classList.toggle("rv", !!rv.length);
  box.classList.toggle("done", !!prs.length && !d.review?.depts?.some((x) => x.verdict !== "ok"));
  const head = el("div", "dvhead", prs.length ? L(prs.length === 1 ? "delivery.created_1_pr" : "delivery.created_n_prs", { n: prs.length }) : L("delivery.when_done"));
  if (prs.length) { const see = el("button", "linkbtn dvsee", L("delivery.see_prs")); see.type = "button"; see.onclick = showTaskPrs; head.append(see); } // checks, reviews and buttons: the task's details
  box.replaceChildren(head, ...rows, ...rv);
}
// "¿Estarían de acuerdo los departamentos?": a separate reviewer's view as Product, Engineering and QA (server/dept-review.mjs).
// What a department doesn't accept comes with its question, which the person edits and posts on the ticket, mentioning who
// the team document gives that role. The panel never posts it alone.
// A row of the strip, outside it too (the ticket's review uses the same look, under .rvbox).
function dvRow(cls, icon, ...kids) { const r = el("div", "dvrow " + cls); r.append(oct(icon), ...kids); return r; }
function dvText(s) { const x = el("span", "dvtext", s); x.title = s; return x; }
// What the person is writing survives the strip being drawn again (each update of the task redraws it).
const rvDraft = new Map(); // `${task}|${role}` -> { text, open }
const RV_ICON = { ok: ["ok", "check-circle-fill"], doubt: ["", "question"], no: ["bad", "x-circle-fill"] };
const RV_VERDICT = { ok: "review.ok", doubt: "review.doubt", no: "review.no" }, RV_DEPT = { pm: "review.dept_pm", dev: "review.dept_dev", qa: "review.dept_qa" };
// Also on the ticket in Camino (ticket.js), where its <summary> carries the title: `bare` leaves it out.
function reviewRows(r, row, text, { id, key, bare = false }) {
  const head = el("div", "dvhead", bare ? "" : L("review.title"));
  const again = el("button", "linkbtn dvsee", L(r ? "review.again" : "review.run")); again.type = "button";
  again.disabled = r?.state === "running";
  again.onclick = async () => { again.disabled = true; try { await api(`/api/chats/${id}/review`, {}); } catch (e) { toast(e.message, 6000, "error"); again.disabled = false; } };
  if (r?.state !== "running" && state.deptReview !== "off") head.append(again);
  if (!r) return [head, row("wrap", "info", text(L(state.deptReview === "manual" ? "review.manual" : "review.pending")))];
  if (r.state === "running") return [head, row("wrap", "sync", text(L("review.running")))];
  if (r.state === "error") return [head, row("bad wrap", "alert", text(L("review.error_e", { e: r.error })))];
  const out = [head];
  if (r.summary) out.push(row("wrap", "comment", text(r.summary)));
  for (const x of r.depts || []) {
    const [cls, icon] = RV_ICON[x.verdict] || RV_ICON.doubt, dept = L(RV_DEPT[x.role] || RV_DEPT.dev);
    const said = text(""); said.append(el("b", null, `${dept}: ${L(RV_VERDICT[x.verdict] || RV_VERDICT.doubt)}`), document.createTextNode(x.why ? " · " + x.why : ""));
    said.title = `${dept}: ${x.why}`;
    out.push(row(cls + " wrap", icon, said));
    if (x.verdict === "ok") continue;
    const asked = r.asked?.[x.role];
    const box = el("details", "rvask"), sum = el("summary", null, asked ? `${(asked.who?.length ? L("review.asked", { who: asked.who.join(", ") }) : L("review.asked_none"))} · ${L(x.people?.length ? "review.ask_d" : "review.comment", { d: dept })}` : L(x.people?.length ? "review.ask_d" : "review.comment", { d: dept }));
    const k = `${id}|${x.role}`, kept = rvDraft.get(k);
    box.open = !!kept?.open; box.ontoggle = () => rvDraft.set(k, { text: area.value, open: box.open });
    const area = el("textarea", "rvtext"); area.value = kept?.text ?? (x.ask || ""); area.rows = 4;
    area.oninput = () => rvDraft.set(k, { text: area.value, open: box.open }); area.setAttribute("aria-label", L("review.ask_d", { d: dept }));
    const note = el("div", "rvnote", x.people?.length ? L("review.mentions", { who: x.people.join(", ") }) : L("review.nobody", { d: dept }));
    const send = el("button", "btn sm primary", L(x.people?.length ? "review.ask_d" : "review.comment", { d: dept })); send.type = "button";
    send.onclick = async () => {
      send.disabled = true;
      try { await api(`/api/chats/${id}/review-ask`, { role: x.role, text: area.value }); rvDraft.delete(k); toast(L("review.sent", { k: key })); jiraChanged(); }
      catch (e) { toast(e.message, 6000, "error"); }
      finally { send.disabled = false; }
    };
    box.append(sum, area, note, send);
    out.push(box);
  }
  return out;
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
        try { const r = await api(`/api/chats/${id}/qa-result`, { result }); toast(r.note || `${t.key} → ${r.status}`, r.note ? 8000 : 4000, r.note ? "warning" : undefined); jiraChanged(); }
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
