// ---------- a ticket's PRs on GitHub, on the team's path: what each one is at, at a glance, and its comments ----------
// Each PR is one line: where it is, its number and name, and what stops it. Open, the rest of its GithubPr (gh-pr.js). What can be
// done with it is in the menu of actions (its ⋯, ticket-acts.js), and its conversation and review
// threads in the panel at the side (ticket-talk.js).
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
    card.append(el("span", "cm-sr", L("ticket.prs_loading")), tkSkel("", [70]));
    box.append(head, card);
    return box;
  }
  // Spins while GitHub answers (the button is made again when the answer comes, still spinning if it is not over).
  const fresh = tkButton("prs-fresh", "iconbtn sm", "sync", "", (b) => {
    tkSpunAt = Date.now(); tkSpin(b); tkPrData(project, ticket.key, true);
    setTimeout(() => { if (ticketNow?.project === project && ticketNow.key === ticket.key) renderPages(); }, 750);
  });
  fresh.title = L("ticket.prs_refresh"); fresh.setAttribute("aria-label", fresh.title);
  if (tkPrBusy === `${project}|${ticket.key}` || Date.now() - tkSpunAt < 700) tkSpin(fresh);
  head.append(el("h3", null, L("ticket.prs_title")), fresh);
  box.append(head);
  if (!prs.length) { box.append(el("p", "tk-prs-none", L(r.error ? "ticket.prs_error" : "ticket.prs_none", { e: r.error }))); return box; }
  for (const p of prs) box.append(tkPr(v, p));
  const merge = flowMem.get(project)?.data?.steps?.find((s) => s.panel === "merge");
  if (merge && prs.some((p) => p.state === "OPEN")) box.append(el("p", "tk-quiet", L("ticket.prs_on_merge", { s: merge.name })));
  return box;
}
const tkPrOpen = new Set(); // the PRs with their detail in sight, by url
function tkPr(v, p) {
  const id = `gh:${p.repo}#${p.number}`, full = GithubPr(p, { talk: state.role !== "pm" && (() => tkcOpen(id)) });
  if (p.state === "MERGED") return full;
  const d = el("details", full.className + " tk-pr"), s = el("summary"), top = full.querySelector(".ghpr-top"), [, , said] = ghPrVerdict(p);
  // What stops it, but for what its word already says.
  const stops = [p.ci?.fail && [L("ticket.pr_t_ci_fail"), `${p.ci.fail}/${p.ci.total} ${L("ticket.pr_t_ci_fail")}`], p.conflicts && [L("ticket.pr_v_conflicts")], p.behind && [L("signals.gh_behind", { b: p.base || "main" })],
    p.unresolved && [L(p.unresolved === 1 ? "ticket.thread_open_1" : "ticket.thread_open_n", { n: p.unresolved })]].filter((x) => x && x[0].toLowerCase() !== said.toLowerCase()).map((x) => x.at(-1));
  s.dataset.k = "pr:" + p.url;
  s.append(oct("chevron-right", "tk-talk-chev"), ...top.childNodes);
  if (stops.length) s.append(el("span", "tk-pr-stops", stops.join(" · ")));
  if (p.state === "OPEN" && p.gh && state.role !== "pm") {
    const b = tkButton("pr-acts:" + p.url, "iconbtn sm", "kebab-horizontal", "", () => openActs(p)); b.title = L("ticket.acts_title", { k: "#" + p.number }); b.setAttribute("aria-label", b.title); b.setAttribute("aria-haspopup", "dialog");
    b.addEventListener("click", (e) => e.preventDefault()); // it is inside the line that unfolds
    s.append(b);
  }
  top.remove();
  const body = el("div", "tk-pr-body"); body.append(...full.childNodes);
  d.open = tkPrOpen.has(p.url); d.append(s, body);
  d.addEventListener("toggle", () => { if (d.open) tkPrOpen.add(p.url); else tkPrOpen.delete(p.url); });
  return d;
}
