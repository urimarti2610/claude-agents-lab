// ---------- a ticket's PRs on GitHub, on the team's path: what each one is at, at a glance, and its comments ----------
// Each PR is a GithubPr (gh-pr.js): where it is in one colour, what matters in tiles, its buttons, and its conversation and review
// threads, to read, answer and resolve here (comments.js draws them, the same as in the comments dialog). The ticket's own Jira
// comments go the same way.
const tkPrMem = new Map(); // "project|KEY" -> { t, data } of /api/jira/ticket, the PRs with what the panel can do with them
let tkPrBusy = "";
function tkPrData(project, key, fresh) {
  const k = `${project}|${key}`, got = tkPrMem.get(k);
  if (!fresh && (tkPrBusy === k || (got && Date.now() - got.t < 60_000))) return got?.data;
  tkPrBusy = k;
  api(`/api/jira/ticket?project=${encodeURIComponent(project)}&key=${encodeURIComponent(key)}${fresh ? "&fresh=1" : ""}`)
    .then((r) => tkPrMem.set(k, { t: Date.now(), data: r }), (e) => tkPrMem.set(k, { t: Date.now(), data: { error: e.message } }))
    .finally(() => { if (tkPrBusy === k) tkPrBusy = ""; if (ticketNow?.project === project && ticketNow.key === key) renderPages(); });
  return got?.data;
}
// Its description comes apart: Jira answers it at once, while the PRs can wait seconds on GitHub.
const tkDescMem = new Map(); // "project|KEY" -> { t, data: { description } | { error } }
const tkDescBusy = new Set();
function tkDescData(project, key) {
  const k = `${project}|${key}`, got = tkDescMem.get(k);
  if (tkDescBusy.has(k) || (got && Date.now() - got.t < 60_000)) return got?.data;
  tkDescBusy.add(k);
  api(`/api/jira/description?key=${encodeURIComponent(key)}`)
    .then((r) => tkDescMem.set(k, { t: Date.now(), data: r }), (e) => tkDescMem.set(k, { t: Date.now(), data: { error: e.message } }))
    .finally(() => { tkDescBusy.delete(k); if (ticketNow?.project === project && ticketNow.key === key) renderPages(); });
  return got?.data;
}
// Grey lines where something is still on its way, about as tall as what comes, so nothing below it jumps when it arrives.
function tkSkel(cls, widths) {
  const box = el("div", "tk-skel " + cls); box.setAttribute("aria-hidden", "true");
  for (const w of widths) { const line = el("div"), bar = el("span", "tk-skel-bar", "\u00a0"); bar.style.width = w + "%"; line.append(bar); box.append(line); }
  return box;
}
let tkSpunAt = 0; // when "Refresh" was pressed: it spins for at least 700 ms, however quick GitHub is
function tkSpin(b) { b.disabled = true; b.setAttribute("aria-busy", "true"); b.querySelector("svg")?.classList.add("spin"); }
function tkPrBox(v) {
  const { project, ticket } = v, r = tkPrData(project, ticket.key), prs = (r?.prs || []).filter((p) => p.state !== "CLOSED");
  // Always its place with its head: a card the size of one while GitHub answers (Jira seldom knows beforehand whether there
  // is one), and a box that says so when there are none, so what is below does not move when the answer comes.
  const box = el("section", "tk-prs"), head = el("div", "tk-prs-head");
  if (!r) {
    const card = el("div", "ghpr tk-skel-card");
    box.setAttribute("aria-busy", "true"); head.append(el("h3", null, L("ticket.prs_title")));
    card.append(el("span", "cm-sr", L("ticket.prs_loading")), tkSkel("", [45, 40, 18, 100]));
    box.append(head, card);
    return box;
  }
  // Spins while GitHub answers (the button is made again when the answer comes, still spinning if it is not over).
  const fresh = tkButton("prs-fresh", "btn sm", "sync", L("ticket.prs_refresh"), (b) => {
    tkSpunAt = Date.now(); tkSpin(b); tkPrData(project, ticket.key, true);
    setTimeout(() => { if (ticketNow?.project === project && ticketNow.key === ticket.key) renderPages(); }, 750);
  });
  if (tkPrBusy === `${project}|${ticket.key}` || Date.now() - tkSpunAt < 700) tkSpin(fresh);
  head.append(el("h3", null, L("ticket.prs_title")), fresh);
  box.append(head);
  if (!prs.length) { box.append(el("p", "tk-prs-none", L(r.error ? "ticket.prs_error" : "ticket.prs_none", { e: r.error }))); return box; }
  for (const p of prs) box.append(tkPr(v, p));
  const merge = flowMem.get(project)?.data?.steps?.find((s) => s.panel === "merge");
  if (merge && prs.some((p) => p.state === "OPEN")) box.append(el("p", "tk-quiet", L("ticket.prs_on_merge", { s: merge.name })));
  return box;
}
// One PR: the same GithubPr as the GitHub tab and a task's details (gh-pr.js), with its buttons and its comments.
function tkPr(v, p) {
  const { project, ticket } = v, open = p.state !== "MERGED" && p.state !== "CLOSED";
  const talk = open && state.role !== "pm" && tkCmtBox(`gh:${p.repo}#${p.number}`, "pr", `${p.repo}#${p.number}`, L("ticket.pr_talk"));
  const ctx = { project, jiraKey: ticket.key, refresh: () => { tkPrData(project, ticket.key, true); refreshCamino(true); }, sent: (id) => tkTalk(id, true) };
  return GithubPr(p, { talk, acts: open && p.state === "OPEN" && p.gh && state.role !== "pm" && ghPrActs(ctx, p) });
}

// ---- comments, kept through redraws: a fold that reads the conversation when it opens. It starts closed, always: its line says what is new ----
const tkCmtOwn = new Map(); // id -> the item for a ticket or PR that is not in the comments list (not yours, or older)
const tkCmtItem = (id, kind, ref) => cmt.items.find((x) => x.id === id) || tkCmtOwn.get(id) || tkCmtOwn.set(id, { id, kind, ref, unread: 0, count: 0 }).get(id);
const tkPeeking = new Set();
// What is in it before it is opened: one look, without counting it as read.
function tkCmtPeek(d) {
  const id = d.dataset.tkc;
  if (cmt.threads.has(id) || tkPeeking.has(id)) return;
  tkPeeking.add(id);
  api("/api/comments/thread?id=" + encodeURIComponent(id)).then((t) => {
    if (!cmt.threads.has(id)) cmt.threads.set(id, t);
    const x = tkCmtOwn.get(id); if (x && !cmt.items.some((i) => i.id === id)) x.unread = t.unread || 0;
    tkCmtSum(d);
  }, () => {}).finally(() => tkPeeking.delete(id));
}
function tkCmtBox(id, kind, ref, title) {
  const k = "cmt:" + id;
  let d = tkNodes.get(k);
  if (!d) {
    d = el("details", "tk-talk"); d.dataset.tkc = id;
    const s = el("summary"), body = el("div", "cmt-body tk-talk-body");
    s.dataset.k = "sum:" + id; s.dataset.title = title;
    d.append(s, body);
    body.onThread = () => tkCmtSum(d);
    d.addEventListener("toggle", () => { if (d.open) cmtFill(body, tkCmtItem(id, kind, ref)); });
    tkNodes.set(k, d);
  }
  tkCmtSum(d); tkCmtPeek(d);
  return d;
}
// Its line when folded: how many comments, how many new, review threads still open or all resolved.
function tkCmtSum(d) {
  const id = d.dataset.tkc, s = d.firstChild, t = cmt.threads.get(id), x = cmt.items.find((i) => i.id === id) || tkCmtOwn.get(id);
  const all = t && [...(t.entries || []), ...(t.talk || []), ...(t.threads || []).flatMap((h) => h.entries)];
  const n = all ? all.length : x?.count || 0, fresh = x?.unread || 0, threads = t?.threads || [], open = threads.filter((h) => !h.resolved).length;
  const bits = [el("span", "counter num", String(n))];
  if (fresh) bits.push(el("span", "tk-talk-chip new", L(fresh === 1 ? "comments.n_new_1" : "comments.n_new", { n: fresh })));
  if (open) { const c = el("span", "tk-talk-chip open"); c.append(oct("comment"), document.createTextNode(L(open === 1 ? "ticket.thread_open_1" : "ticket.thread_open_n", { n: open }))); bits.push(c); }
  else if (threads.length) { const c = el("span", "tk-talk-chip done"); c.append(oct("check"), document.createTextNode(L("ticket.threads_done"))); bits.push(c); }
  s.replaceChildren(oct("chevron-right", "tk-talk-chev"), oct("comment-discussion"), el("span", "tk-talk-t", s.dataset.title), ...bits);
  d.classList.toggle("has-new", !!fresh);
}
