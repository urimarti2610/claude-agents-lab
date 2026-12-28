// ---------- a task's own PRs, in its details: the same GithubPr as the GitHub tab and a ticket, with its buttons ----------
// The task knows its PRs by link (c.delivery.prs); GitHub says the rest: checks, reviews, comments, whether it merges or is behind.
const tpMem = new Map(); // chat id -> { urls, t, data, busy }: data is { prs } or { error }
function taskPrData(c, fresh) {
  const urls = (c.delivery?.prs || []).map((p) => p.url).filter(Boolean).join(",");
  let m = tpMem.get(c.id);
  if (!m || m.urls !== urls) tpMem.set(c.id, (m = { urls, t: 0 }));
  if (m.busy && fresh) m.again = true; // another PR's action ended meanwhile: what is on its way is already old
  if (!urls || m.busy || (!fresh && Date.now() - m.t < 60_000)) return m;
  m.busy = true; m.again = false;
  m.p = api(`/api/gh/prs?project=${encodeURIComponent(c.project)}&urls=${encodeURIComponent(urls)}${fresh ? "&fresh=1" : ""}`)
    .then((r) => { m.data = r; }, (e) => { m.data = { error: e.message }; })
    .finally(() => { m.busy = false; m.t = Date.now(); if (m.again) return taskPrData(c, true).p; if (current?.id === c.id) renderTaskPrs(current, true); });
  return m;
}
// Drawn again only when its data changes (or `force`); the buttons of a PR at work or with its menu open stay as they are.
function renderTaskPrs(c, force) {
  const box = $("#sbPrsBox"), list = $("#sbPrs"), mine = c?.delivery?.prs || [];
  box.hidden = !c?.id || !mine.length || state.role === "pm";
  if (box.hidden) { list.replaceChildren(); list.dataset.sig = ""; return; }
  const m = taskPrData(c), sig = `${c.id}|${m.urls}|${m.t}`;
  if (!force && list.dataset.sig === sig) return;
  list.dataset.sig = sig;
  const r = m.data;
  if (!r) return list.replaceChildren(el("p", "gh-quiet", L("ticket.prs_loading")));
  const got = new Map((r.prs || []).map((p) => [p.url, p]));
  const before = ghBoxes(list), at = list.contains(document.activeElement) && document.activeElement;
  const ctx = { project: c.project, jiraKey: jiraKeyOf(c), scope: "task:", refresh: () => { taskPrData(c, true); refreshCamino(true); } };
  list.replaceChildren(...(r.error ? [el("p", "gh-quiet", L("ticket.prs_error", { e: r.error }))] : []), ...mine.map((d) => {
    // What GitHub did not answer for: what the task knows (its link, title and state).
    const known = { repo: d.repo, number: d.number, title: d.title, url: d.url, state: d.state === "merged" || d.state === "closed" ? d.state.toUpperCase() : "OPEN", draft: d.state === "draft" };
    const g = got.get(d.url), p = !g ? { ...known, error: "no data" } : g.error ? { ...g, ...known, error: g.error } : { ...g, title: g.title || d.title };
    return GithubPr(p, { acts: p.state === "OPEN" && p.gh && ghPrActs(ctx, p) });
  }));
  ghKeep(list, before);
  if (at && at.isConnected) at.focus({ preventScroll: true });
}
// Its ⟳: GitHub asked again now (not the minute-old copy), spinning until the answer is drawn.
$("#sbPrsRefresh").onclick = async (ev) => {
  ev.preventDefault();
  const b = ev.currentTarget, c = current; if (!c?.id) return;
  setBusy(b, $("#sbPrs"), true);
  try { await taskPrData(c, true).p; } finally { setBusy(b, $("#sbPrs"), false); }
};
// "Ver en detalles" in what the task hands over: the panel open at its Tarea tab, on these PRs.
async function showTaskPrs() {
  const box = $("#sbPrsBox"); if (!box || box.hidden) return;
  if (document.body.classList.contains("noside") || $("#panelBtn").getAttribute("aria-pressed") === "false") $("#panelBtn").click();
  $("#sbtDet").click(); box.open = true; box.scrollIntoView({ block: "start", behavior: "smooth" });
}
