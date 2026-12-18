// ---------- a ticket's Definition of Done (QA), in the step it is in ----------
// Folded until you open it, as it asks GitHub for each PR's files; then kept a minute. It only says what is missing: who moves
// the ticket is what the team's workflow says.
const tkDodOpen = new Set(), tkDodData = new Map(); // KEY; KEY -> { t, data | error | loading }
const TK_DOD_ICON = { pass: "check-circle-fill", fail: "x-circle-fill", check: "eye", unknown: "question" };
const TK_DOD_STATE = { pass: "dod.s_pass", fail: "dod.s_fail", check: "dod.s_check", unknown: "dod.s_unknown" };
function tkDodLoad(project, key, fresh = false) {
  const hit = tkDodData.get(key);
  if (hit?.loading || (hit && !fresh && Date.now() - hit.t < 60_000)) return;
  tkDodData.set(key, { loading: true });
  api(`/api/jira/dod?project=${encodeURIComponent(project)}&key=${encodeURIComponent(key)}${fresh ? "&fresh=1" : ""}`)
    .then((data) => tkDodData.set(key, { t: Date.now(), data }), (e) => tkDodData.set(key, { t: Date.now(), error: e.message }))
    .finally(() => renderPages());
}
function tkDod({ project, ticket }) {
  const d = el("details", "tk-desc tk-dod"), s = el("summary"), key = ticket.key, r = tkDodData.get(key);
  s.dataset.k = "dod"; s.append(oct("chevron-right", "tk-talk-chev"), oct("checklist"), el("span", null, L("dod.title")));
  if (r?.data?.defined) s.append(el("span", "pvtag " + (r.data.done ? "ok" : "attention"), r.data.done ? L("dod.nothing_missing") : L("dod.n_missing", { n: r.data.missing.length })));
  d.open = tkDodOpen.has(key); d.append(s);
  d.addEventListener("toggle", () => { if (d.open) { tkDodOpen.add(key); tkDodLoad(project, key); } else tkDodOpen.delete(key); });
  if (!d.open) return d;
  const body = el("div", "tk-desc-body");
  if (!r || r.loading) { body.setAttribute("aria-busy", "true"); body.append(el("p", "tk-quiet", L("common.gathering"))); }
  else if (r.error) body.append(el("p", "tk-quiet", r.error));
  // Without a Definition of Done in the team's document there is nothing to check: the panel doesn't bring its own.
  else if (!r.data.defined) {
    body.append(el("p", "tk-quiet", L("dod.not_defined")));
    if (r.data.record) body.append(tkRecord(project, ticket, r.data.record));
  } else {
    // The items as the team's document words them.
    const ul = el("ul", "tk-checks");
    for (const it of r.data.items) {
      const li = el("li", it.state === "pass" ? "pass" : it.state === "fail" ? "fail" : "todo"), mid = el("div");
      mid.append(el("span", null, it.text), el("small", null, L(TK_DOD_STATE[it.state])));
      li.append(oct(TK_DOD_ICON[it.state]), mid); ul.append(li);
    }
    body.append(ul);
    for (const x of r.data.defects) body.append(el("p", "tk-quiet", L("dod.defect_x", { k: x.key, s: x.summary, t: x.status })));
    if (r.data.verified) body.append(el("p", "tk-quiet", L("dod.verified_by", { e: r.data.verified.env.toUpperCase(), a: r.data.verified.author, d: pvDate(r.data.verified.at) })));
    const again = tkButton("dod-again", "tk-link", "sync", L("dod.again"), () => tkDodLoad(project, key, true));
    body.append(el("p", "tk-foot", L("dod.foot")), again);
    if (r.data.record) body.append(tkRecord(project, ticket, r.data.record));
  }
  d.append(body);
  return d;
}

// The team's Change Quality Record (its document says when it applies): what the panel could fill, the rest marked for a person, to paste as a
// ticket comment. Claude can help complete it in a task, asking for what only the person knows (the risk, the rollback plan).
const tkRecordOpen = new Set();
function tkRecord(project, ticket, rec) {
  const d = el("details", "tk-record"), s = el("summary");
  s.dataset.k = "record"; s.append(oct("chevron-right", "tk-talk-chev"), oct("shield-check"), el("span", null, rec.title || L("dod.record_title")));
  d.open = tkRecordOpen.has(ticket.key);
  d.addEventListener("toggle", () => { if (d.open) tkRecordOpen.add(ticket.key); else tkRecordOpen.delete(ticket.key); });
  const pre = el("pre", "tk-record-md", rec.markdown);
  const copy = tkButton("record-copy", "btn sm", "copy", L("dod.record_copy"), async () => {
    try { await navigator.clipboard.writeText(rec.markdown); toast(L("dod.record_copied"), 2500, "success"); } catch (e) { toast(e.message, 4000, "error"); }
  });
  const ask = tkButton("record-claude", "btn sm", "sparkle-fill", L("dod.record_claude"), () =>
    startIn(project, L("dod.record_prompt", { t: rec.title || L("dod.record_title"), k: ticket.key, s: ticket.summary }) + "\n\n" + rec.markdown, { title: `${ticket.key} · ${rec.title || L("dod.record_title")}`.slice(0, 80) }));
  const acts = el("div", "tk-acts"); acts.append(copy, ask);
  d.append(s, ...(rec.when ? [el("p", "tk-quiet", rec.when)] : []), el("p", "tk-quiet", L("dod.record_rules")), pre, el("p", "tk-quiet", L("dod.record_todo_n", { n: rec.todo.length })), acts);
  return d;
}
