// ---------- what the task hands over: its PRs and its ticket ----------
const PR_STATE = { open: "common.open", draft: "common.draft", merged: "common.merged", closed: "delivery.closed" };
// Under the chat it can fold to its first line, and each PR can be taken off it (only here: the PR stays as it is on
// GitHub and in the task's details). Kept in this browser, per task.
const dvLoad = (k) => { try { return JSON.parse(localStorage.getItem(k) || "{}"); } catch { return {}; } };
const dvFolded = dvLoad("panelDvFold"), dvHidden = dvLoad("panelDvHidden"); // task -> folded or not (on a phone it starts folded); task -> [PR urls]
const dvSave = () => { localStorage.setItem("panelDvFold", JSON.stringify(dvFolded)); localStorage.setItem("panelDvHidden", JSON.stringify(dvHidden)); };
const mover = (plan) => (plan.by === "panel" ? L("delivery.panel_moves") : plan.by === "person" ? L("delivery.q_moves", { q: plan.who }) : L("delivery.jira_moves"));
function renderDelivery() {
  const box = $("#delivery");
  // Writing in it (the question for a department): it waits until you leave it, so neither the text nor the cursor goes.
  if (box.contains(document.activeElement) && document.activeElement.matches("textarea, input") && current?.id === box.dataset.task) { box.dataset.stale = "1"; return; }
  box.dataset.task = current?.id || ""; delete box.dataset.stale;
  const d = current?.delivery, t = d?.ticket, prs = d?.prs || [];
  // A task archived without PRs has nothing left to announce.
  const qa = !current?.archived && t?.plan?.qa;
  box.hidden = !prs.length && (!t?.plan || !!current?.archived);
  if (box.hidden) return box.replaceChildren();
  const row = (cls, icon, ...kids) => { const r = el("div", "dvrow " + cls); r.append(oct(icon), ...kids); return r; };
  const text = (s) => { const x = el("span", "dvtext", s); x.title = s; return x; };
  const key = () => (state.jiraSite ? extLink(`https://${state.jiraSite}/browse/${t.key}`, t.key) : el("b", null, t.key));
  const id = current.id, gone = new Set((dvHidden[id] || []).filter((u) => prs.some((p) => p.url === u)));
  const rows = prs.filter((p) => !gone.has(p.url)).map((p) => {
    const x = el("button", "iconbtn sm dvx"); x.type = "button"; x.append(oct("x"));
    x.title = L("delivery.hide_pr"); x.setAttribute("aria-label", L("delivery.hide_pr_n", { n: p.number }));
    x.onclick = () => { dvHidden[id] = [...gone, p.url]; dvSave(); renderDelivery(); };
    return row(p.state === "merged" ? "merged" : p.state === "open" ? "ok" : "", p.state === "merged" ? "git-merge" : "git-pull-request",
      extLink(p.url, `#${p.number}`), text(p.title || p.repo), el("span", "dvst", L(PR_STATE[p.state] || PR_STATE.open)), x);
  });
  if (gone.size) {
    const back = el("button", "linkbtn dvback", L("delivery.show_hidden_n", { n: gone.size })); back.type = "button";
    back.onclick = () => { delete dvHidden[id]; dvSave(); renderDelivery(); };
    rows.push(back);
  }
  // The first line folds the rest away (a chevron before its title), so a task with many PRs gives the chat its room back.
  const fold = (head) => {
    const folded = dvFolded[id] ?? (TOUCH && !qa), b = el("button", "dvfold"); b.type = "button";
    b.setAttribute("aria-expanded", String(!folded)); b.title = L(folded ? "delivery.unfold" : "delivery.fold");
    b.append(oct("chevron-down", "dvchev"), ...head.childNodes.length && head.firstChild.nodeType === 3 ? [head.firstChild] : []);
    b.onclick = () => { dvFolded[id] = !folded; dvSave(); renderDelivery(); };
    head.prepend(b); head.classList.add("dvtop");
    box.classList.toggle("folded", folded);
    return head;
  };
  if (qa) {
    const done = !!t.moved && t.status === t.moved;
    rows.push(...qaRows(qa, t, done, row, text, key));
    box.classList.toggle("done", done);
    return box.replaceChildren(fold(el("div", "dvhead", L(done ? "delivery.qa_done" : "delivery.when_qa_done"))), ...rows);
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
  const open = prs.some((p) => p.state === "open" || p.state === "draft"), mode = deptReviewOf(current.project).mode;
  const rv = t && !t.plan?.qa && open && (reviewOn(mode) || d.review) ? reviewFold(d.review, row, text, { id: current.id, key: jiraKeyOf(current), project: current.project }) : null;
  box.classList.toggle("rv", !!rv?.open);
  box.classList.toggle("done", !!prs.length && !d.review?.depts?.some((x) => x.verdict !== "ok"));
  const head = el("div", "dvhead", prs.length ? L(prs.length === 1 ? "delivery.created_1_pr" : "delivery.created_n_prs", { n: prs.length }) : L("delivery.when_done"));
  if (prs.length) { const see = el("button", "linkbtn dvsee", L("delivery.see_prs")); see.type = "button"; see.onclick = showTaskPrs; head.append(see); } // checks, reviews and buttons: the task's details
  // A Jira task with its PR open in a project whose document doesn't say who reviews it: one quiet line on how to add it.
  if (!rv && t && !t.plan?.qa && open && mode === "none" && !current.archived) {
    const how = el("button", "linkbtn", L("review.none_how")); how.type = "button";
    how.onclick = () => tkToNorm({ project: current.project, part: "dept" });
    rows.push(row("rvnone", "shield-check", text(L("review.none")), how));
  }
  box.replaceChildren(fold(head), ...rows, ...(rv ? [rv] : []));
}
// "¿Estarían de acuerdo los departamentos?": a separate reviewer's view from each department the project's document names
// in its "Revisión por departamentos" section (server/dept-review.mjs). What a department doesn't accept comes with its
// question, which the person edits and posts on the ticket, mentioning who the team document gives that role. The panel
// never posts it alone.
// What applies to a project: "auto", "manual", "off" (Preferences or its document) or "none" (its document has no section).
const deptReviewOf = (project) => state.deptReviews?.[project] || { mode: "none", depts: [] };
const reviewOn = (mode) => mode === "auto" || mode === "manual";
// A row of the strip, outside it too (the ticket's review uses the same look, under .rvbox).
function dvRow(cls, icon, ...kids) { const r = el("div", "dvrow " + cls); r.append(oct(icon), ...kids); return r; }
function dvText(s) { const x = el("span", "dvtext", s); x.title = s; return x; }
// What the person is writing survives the strip being drawn again (each update of the task redraws it).
const rvDraft = new Map(); // `${task}|${dept}` -> { text, open }
const rvDeptOpen = new Map(); // `${task}|${dept}` -> its «Leer más» open
const RV_ICON = { ok: ["ok", "check-circle-fill"], doubt: ["", "question"], no: ["bad", "x-circle-fill"] };
const RV_VERDICT = { ok: "review.ok", doubt: "review.doubt", no: "review.no" }, RV_DEPT = { pm: "review.dept_pm", dev: "review.dept_dev", qa: "review.dept_qa" };
// A department's name: the document's; a review from before that has only the role.
const rvName = (x) => x.name || L(RV_DEPT[x.role] || RV_DEPT.dev);
// Under the task's chat it folds into one line, closed until you open it: the chat keeps the room.
const rvFoldOpen = new Map(); // task -> open, once you toggled it
// Done: one chip per department (✓, ? or ✗ and its name), to see at a glance who agrees.
function rvTag(r) {
  if (r?.state === "done" && r.depts?.length) {
    const chips = el("span", "rvchips");
    for (const x of r.depts) {
      const [cls, icon] = RV_ICON[x.verdict] || RV_ICON.doubt, c = el("span", "rvchip " + (cls || "doubt"));
      c.append(oct(icon), document.createTextNode(rvName(x))); c.title = `${rvName(x)}: ${L(RV_VERDICT[x.verdict] || RV_VERDICT.doubt)}`;
      chips.append(c);
    }
    return chips;
  }
  if (r?.state === "running") return el("span", "pvtag", L("review.reviewing"));
  if (r?.state === "error") return el("span", "pvtag attention", L("review.failed_tag"));
  return null;
}
function reviewFold(r, row, text, opts) {
  const f = el("details", "rvfold"), s = el("summary");
  s.append(oct("chevron-right", "rvchev"), oct("shield-check"), el("span", "rvtitle", L("review.title")));
  const tag = rvTag(r);
  if (tag) s.append(tag);
  f.open = !!rvFoldOpen.get(opts.id);
  f.addEventListener("toggle", () => { rvFoldOpen.set(opts.id, f.open); $("#delivery").classList.toggle("rv", f.open); });
  const body = el("div", "rvbody");
  body.append(...reviewRows(r, row, text, { ...opts, bare: true }));
  f.append(s, body);
  return f;
}
// The review as a message in the task's box, to talk about it with Claude: the person adds or sends it.
async function reviewToChat(id, r) {
  const lines = (r.depts || []).map((x) => `- ${rvName(x)}: ${L(RV_VERDICT[x.verdict] || RV_VERDICT.doubt)}${x.why ? " · " + x.why : ""}${x.verdict !== "ok" && x.ask && x.ask !== x.why ? "\n  " + x.ask : ""}`);
  const msg = [L("review.chat_intro"), r.summary ? "\n" + r.summary : "", "", ...lines, "", L("review.chat_ask")].join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (current?.id !== id) { location.hash = id; await openChat(id); }
  if (current?.id === id) toComposer(msg);
}
// Also on the ticket in Camino (ticket.js), where its <summary> carries the title: `bare` leaves it out.
function reviewRows(r, row, text, { id, key, project, bare = false }) {
  const cfg = deptReviewOf(project), on = reviewOn(cfg.mode), names = cfg.depts.join(", ");
  const head = el("div", "dvhead", bare ? "" : L("review.title"));
  const again = el("button", "linkbtn dvsee", L(r ? "review.again" : "review.run")); again.type = "button";
  again.disabled = r?.state === "running";
  again.onclick = async () => { again.disabled = true; try { await api(`/api/chats/${id}/review`, {}); } catch (e) { toast(e.message, 6000, "error"); again.disabled = false; } };
  const acts = el("span", "rvacts");
  if (r?.state === "done" && r.depts?.length) {
    const talk = el("button", "linkbtn dvsee", L("review.talk")); talk.type = "button"; talk.title = L("review.talk_hint");
    talk.onclick = () => reviewToChat(id, r).catch((e) => toast(e.message, 6000, "error"));
    acts.append(talk);
  }
  if (r?.state !== "running" && on) acts.append(again);
  if (acts.childNodes.length) head.append(acts);
  const out = head.childNodes.length ? [head] : [];
  if (!r) return [...out, row("wrap", "info", text(L(cfg.mode === "manual" ? "review.manual" : "review.pending", { d: names })))];
  if (r.state === "running") return [...out, row("wrap", "sync", text(L("review.running")))];
  if (r.state === "error") return [...out, row("bad wrap", "alert", text(L("review.error_e", { e: r.error })))];
  if (r.summary) out.push(row("wrap", "comment", text(r.summary)));
  for (const x of r.depts || []) {
    // One short line per department; its reasons and the question for Jira under «Leer más».
    const [cls, icon] = RV_ICON[x.verdict] || RV_ICON.doubt, dept = rvName(x), did = x.id || x.role;
    const said = text(""); said.append(el("b", null, `${dept}: `), document.createTextNode(x.short || L(RV_VERDICT[x.verdict] || RV_VERDICT.doubt)));
    const more = el("details", "rvdept"), line = el("summary"), mk = `${id}|${did}`;
    more.open = !!rvDeptOpen.get(mk) || !!rvDraft.get(mk)?.open; more.ontoggle = () => rvDeptOpen.set(mk, more.open);
    line.append(row(cls, icon, said, el("span", "rvmore", L("review.more"))));
    more.append(line);
    if (x.why) more.append(el("div", "rvwhy", x.why));
    out.push(more);
    if (x.verdict === "ok") continue;
    const asked = r.asked?.[did];
    const box = el("details", "rvask"), sum = el("summary", null, asked ? `${(asked.who?.length ? L("review.asked", { who: asked.who.join(", ") }) : L("review.asked_none"))} · ${L(x.people?.length ? "review.ask_d" : "review.comment", { d: dept })}` : L(x.people?.length ? "review.ask_d" : "review.comment", { d: dept }));
    const k = `${id}|${did}`, kept = rvDraft.get(k);
    box.open = !!kept?.open; box.ontoggle = () => rvDraft.set(k, { text: area.value, open: box.open });
    const area = el("textarea", "rvtext"); area.value = kept?.text ?? (x.ask || ""); area.rows = 4;
    area.oninput = () => rvDraft.set(k, { text: area.value, open: box.open }); area.setAttribute("aria-label", L("review.ask_d", { d: dept }));
    const note = el("div", "rvnote", x.people?.length ? L("review.mentions", { who: x.people.join(", ") }) : L("review.nobody", { d: dept }));
    const send = el("button", "btn sm primary", L(x.people?.length ? "review.ask_d" : "review.comment", { d: dept })); send.type = "button";
    send.onclick = async () => {
      send.disabled = true;
      try { await api(`/api/chats/${id}/review-ask`, { dept: did, text: area.value }); rvDraft.delete(k); toast(L("review.sent", { k: key })); jiraChanged(); }
      catch (e) { toast(e.message, 6000, "error"); }
      finally { send.disabled = false; }
    };
    box.append(sum, area, note, send);
    more.append(box);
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
$("#delivery").addEventListener("focusout", (ev) => {
  const box = ev.currentTarget;
  if (box.dataset.stale && !box.contains(ev.relatedTarget)) setTimeout(() => { if (!box.contains(document.activeElement)) renderDelivery(); });
});
