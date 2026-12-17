function renderInbox() {
  if ($("#inbox").hidden) inboxPrune();
  renderInboxBtn();
  if (!$("#inbox").hidden) renderInboxList();
}
// The button's counter: unread ones, coloured by the worst (an error, a warning, or just news).
function renderInboxBtn() {
  const unread = inbox.filter((x) => !x.read);
  const c = $("#cntInbox"), b = $("#inboxBtn");
  b.hidden = !inbox.length && $("#inbox").hidden; // nothing to show: no button
  c.hidden = !unread.length; c.textContent = unread.length > 99 ? "99+" : String(unread.length);
  const worst = unread.some((x) => x.kind === "error") ? "error" : unread.some((x) => x.kind === "warning") ? "warning" : "";
  b.className = worst;
  const lbl = unread.length ? L("notifications.notifications_n_unread", { n: unread.length }) : L("notifications.notifications");
  b.title = lbl; b.setAttribute("aria-label", lbl);
}
function renderInboxList() {
  const ol = $("#inboxList"); ol.replaceChildren();
  if (!inbox.length) { ol.append(el("li", "iempty", L("notifications.nothing_here_tasks_where_claude"))); return; }
  for (const x of inbox) {
    const li = el("li", x.kind + (x.read ? "" : " unread"));
    li.append(oct(TOAST_ICON[x.kind] || "info"), el("div", "itxt", x.text));
    const meta = el("div", "imeta", ago(x.ts) + (x.n > 1 ? " · ×" + x.n : ""));
    meta.title = new Date(x.ts).toLocaleString(LANG);
    const acts = inboxAct(x);
    if (acts.length) { const w = el("span", "iacts"); w.append(...acts); meta.append(w); }
    li.append(meta); ol.append(li);
  }
}
function openInbox() {
  $("#inbox").hidden = false; $("#inboxBtn").setAttribute("aria-expanded", "true");
  renderInboxList(); // the unread ones stay highlighted while it is open
  for (const x of inbox) x.read = true;
  inboxSave(); renderInboxBtn(); $("#inboxClose").focus();
}
function closeInbox() {
  if ($("#inbox").hidden) return;
  $("#inbox").hidden = true; $("#inboxBtn").setAttribute("aria-expanded", "false"); renderInbox();
}
$("#inboxBtn").onclick = () => ($("#inbox").hidden ? openInbox() : closeInbox());
$("#inboxClose").onclick = () => { closeInbox(); $("#inboxBtn").focus(); };
$("#inboxClear").onclick = () => { inbox = []; inboxSave(); renderInbox(); };
document.addEventListener("click", (ev) => { if (!$("#inbox").hidden && !$("#inbox").contains(ev.target) && !$("#inboxBtn").contains(ev.target)) closeInbox(); });
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !$("#inbox").hidden) { closeInbox(); $("#inboxBtn").focus(); } });
// Another tab of the panel added or read some.
addEventListener("storage", (ev) => { if (ev.key === "panelInbox") { try { inbox = JSON.parse(ev.newValue || "[]"); } catch {} renderInbox(); } });
renderInbox();
setInterval(renderInbox, 600_000); // read ones expire
// The button and the toasts sit in the bottom-right corner. Only when the message box reaches under them (a narrow
// window) do they go up above it, so they never cover the Send button; on a wide one the box ends before the right
// panel and lifting them left them floating halfway up the screen.
const composerLift = () => {
  const c = $("#composer"), box = c.querySelector(".composer-inner") || c, r = box.getBoundingClientRect();
  const corner = innerWidth - 16 - Math.min(420, innerWidth - 32); // where the widest toast starts
  const under = c.offsetParent && r.height && r.right > corner;
  document.documentElement.style.setProperty("--composer-lift", (under ? Math.max(0, innerHeight - c.getBoundingClientRect().top) : 0) + "px");
};
new ResizeObserver(composerLift).observe($("#composer"));
if ($("#composer .composer-inner")) new ResizeObserver(composerLift).observe($("#composer .composer-inner"));
addEventListener("resize", composerLift); composerLift();

// Spend watch: every hour, the last 7 days of Claude Code's history (same numbers as Consumo). A connector that costs
// money just by being connected and is barely used, or whose answers fill the context, becomes a warning here.
// The same one again only when its cost has doubled, or a week later.
const SPEND_SEEN_KEY = "panelSpendSeen";
async function spendWatch() {
  let d;
  try { const r = await fetch("/api/spend?days=7"); if (!r.ok) return; d = await r.json(); } catch { return; }
  if (!d?.mcp || !d.totals) return;
  const seen = JSON.parse(localStorage.getItem(SPEND_SEEN_KEY) || "{}"), tot = d.totals.cost || 1e-9, now = Date.now();
  const warn = (key, cost, act, text) => {
    const s = seen[key];
    if (s && cost < s.cost * 2 && now - s.ts < 7 * 86400_000) return;
    seen[key] = { cost, ts: now };
    inboxAdd({ kind: "warning", cat: "mcp", text, act, ms: 9000 });
    if (document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") new Notification(L("notifications.mcp_spend"), { body: text, tag: key });
  };
  for (const m of d.mcp) {
    if (m.fixedCost >= Math.max(2, tot * 0.003) && m.calls < 10)
      warn("idle:" + m.name, m.fixedCost, { mcp: m.name, spend: true }, L("notifications.s_cost_x_week_just", { s: mcpName(m.name), x: usd(m.fixedCost), n: m.calls }));
    if (m.resCost >= Math.max(2, tot * 0.05))
      warn("heavy:" + m.name, m.resCost, { spend: true }, L("notifications.s_s_answers_cost_x", { s: mcpName(m.name), x: usd(m.resCost), p: pct(m.resCost, tot) }));
  }
  const fixed = d.mcp.reduce((a, m) => a + m.fixedCost, 0);
  if (fixed >= Math.max(5, tot * 0.03)) warn("fixed", fixed, { spend: true }, L("notifications.mcp_connectors_cost_x_week", { x: usd(fixed), p: pct(fixed, tot) }));
  localStorage.setItem(SPEND_SEEN_KEY, JSON.stringify(seen));
}
setTimeout(spendWatch, 15_000); setInterval(spendWatch, 3600_000);

