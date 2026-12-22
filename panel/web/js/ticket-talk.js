// ---------- the open ticket's comments, in a panel at the side: Jira's and one tab per open PR ----------
// comments.js draws each conversation, the same as in the comments dialog. The ticket stays in sight, and only the tab you open
// counts as read. On a phone it takes the whole screen.
const tkCmtOwn = new Map(); // id -> the item for a ticket or PR that is not in the comments list (not yours, or older)
const tkCmtItem = (id, kind, ref) => cmt.items.find((x) => x.id === id) || tkCmtOwn.get(id) || tkCmtOwn.set(id, { id, kind, ref, unread: 0, count: 0 }).get(id);
const tkPeeking = new Set();
let tkc = null; // { key, id } while it is open: its ticket and the tab

function tkcTabs(v, prs) {
  const open = state.role === "pm" ? [] : (prs || []).filter((p) => p.state === "OPEN"), many = new Set(open.map((p) => p.repo)).size > 1;
  return [{ id: "jira:" + v.ticket.key, kind: "jira", ref: v.ticket.key, name: "Jira" },
    ...open.map((p) => ({ id: `gh:${p.repo}#${p.number}`, kind: "pr", ref: `${p.repo}#${p.number}`, name: `${many ? p.repo.split("/").pop() : "PR "}#${p.number}` }))];
}
// How many comments, how many new and how many review threads still open.
function tkcCount(id) {
  const t = cmt.threads.get(id), x = cmt.items.find((i) => i.id === id) || tkCmtOwn.get(id);
  const all = t && [...(t.entries || []), ...(t.talk || []), ...(t.threads || []).flatMap((h) => h.entries)];
  return { n: all ? all.length : x?.count || 0, fresh: x?.unread || 0, open: (t?.threads || []).filter((h) => !h.resolved).length };
}
// What is in one before it is opened: one look, without counting it as read.
function tkcPeek({ id, kind, ref }) {
  if (cmt.threads.has(id) || tkPeeking.has(id)) return;
  tkPeeking.add(id);
  api("/api/comments/thread?id=" + encodeURIComponent(id)).then((t) => {
    if (!cmt.threads.has(id)) cmt.threads.set(id, t);
    const x = tkCmtItem(id, kind, ref); if (!cmt.items.includes(x)) x.unread = t.unread || 0;
    tkcPaint();
  }, () => {}).finally(() => tkPeeking.delete(id));
}
// The ticket's button: all of them in one count.
let tkcNow = []; // the tabs of the ticket on screen
function tkcButton(v, f) {
  tkcNow = tkcTabs(v, f.prs); tkcNow.forEach(tkcPeek);
  const b = tkButton("cmts", "btn tk-cmts", "comment-discussion", L("comments.title"), () => tkcOpen());
  b.id = "tkcBtn"; b.setAttribute("aria-controls", "tkc"); tkcFill(b);
  return b;
}
function tkcFill(b) {
  const sum = tkcNow.map((t) => tkcCount(t.id)).reduce((a, c) => ({ n: a.n + c.n, fresh: a.fresh + c.fresh, open: a.open + c.open }), { n: 0, fresh: 0, open: 0 });
  b.querySelectorAll(".counter, .tk-talk-chip").forEach((x) => x.remove());
  b.append(el("span", "counter num", String(sum.n)));
  if (sum.fresh) b.append(el("span", "tk-talk-chip new", L(sum.fresh === 1 ? "comments.n_new_1" : "comments.n_new", { n: sum.fresh })));
  else if (sum.open) b.append(el("span", "tk-talk-chip open", L(sum.open === 1 ? "ticket.thread_open_1" : "ticket.thread_open_n", { n: sum.open })));
  b.setAttribute("aria-expanded", String(!!tkc));
}
// The counts again, wherever they are, when something changes in them.
function tkcPaint() {
  const b = $("#tkcBtn"); if (b) tkcFill(b);
  if (tkc) tkcDrawTabs();
}
function tkcDrawTabs() {
  const box = $("#tkcTabs"), had = box.contains(document.activeElement);
  box.replaceChildren(...tkcNow.map((t) => {
    const b = el("button"), c = tkcCount(t.id), on = t.id === tkc.id; b.type = "button"; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1;
    b.append(document.createTextNode(t.name + " "), el("span", "counter num" + (c.fresh ? " alert" : ""), String(c.fresh || c.n)));
    if (c.fresh) b.setAttribute("aria-label", `${t.name}: ${L(c.fresh === 1 ? "comments.n_new_1" : "comments.n_new", { n: c.fresh })}`);
    b.onclick = () => tkcTab(t.id);
    return b;
  }));
  if (had) box.querySelector('[aria-selected="true"]')?.focus();
}
function tkcTab(id) {
  const t = tkcNow.find((x) => x.id === id) || tkcNow[0]; if (!t) return;
  tkc.id = t.id; tkcDrawTabs();
  // A box of its own for each tab: an answer that comes late never lands in another one.
  const body = el("div", "cmt-body"); body.id = "tkcBody"; body.setAttribute("role", "tabpanel"); body.onThread = tkcPaint;
  $("#tkcBody").replaceWith(body);
  cmtFill(body, tkCmtItem(t.id, t.kind, t.ref));
}
// `id`: a tab; else the first with something new, else Jira's.
function tkcOpen(id) {
  if (!ticketNow || !tkcNow.length) return;
  tkc = { key: ticketNow.key, id: id || tkcNow.find((t) => tkcCount(t.id).fresh)?.id || tkcNow[0].id };
  $("#tkcKey").textContent = ticketNow.key; $("#tkc").hidden = false;
  $("#tkc").style.setProperty("--tkc-top", $(".topbar").getBoundingClientRect().bottom + "px");
  tkcTab(tkc.id); tkcPaint();
  $("#tkcTabs").querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
}
function tkcShut(focus) {
  if (!tkc) return;
  tkc = null; $("#tkc").hidden = true; $("#tkcBody").replaceChildren(); tkcPaint();
  if (focus) $("#tkcBtn")?.focus({ preventScroll: true });
}
// Drawn again: a PR merged meanwhile takes its tab with it.
function tkcSync() {
  if (!tkc) return;
  if (tkc.key !== ticketNow?.key) return tkcShut();
  if (tkcNow.some((t) => t.id === tkc.id)) tkcDrawTabs(); else tkcTab(tkcNow[0].id);
}
$("#tkcClose").onclick = () => tkcShut(true);
$("#tkc").addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return tkcShut(true); }
  const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!d || e.target.getAttribute("role") !== "tab") return;
  e.preventDefault();
  const i = tkcNow.findIndex((t) => t.id === tkc.id); tkcTab(tkcNow[(i + d + tkcNow.length) % tkcNow.length].id);
  $("#tkcTabs").querySelector('[aria-selected="true"]').focus();
});
