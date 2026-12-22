// ---------- plan usage (5 h / 7 días) ----------
function resetText(iso) {
  if (!iso) return "";
  const d = new Date(iso), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return L("plan_usage.resets_when", { when: sameDay ? L("plan_usage.time", { time: hhmm(d) }) : d.toLocaleDateString(LANG, { weekday: "short" }) + " " + hhmm(d) });
}
function meter(label, w, m) {
  const box = el("div", "meter");
  const pct = Math.max(0, Math.min(100, w.pct ?? 0));
  const bar = el("div", "bar" + (pct >= (m.critical || 90) ? " crit" : pct >= (m.warning || 75) ? " warn" : ""));
  const fill = el("i"); fill.style.width = pct + "%"; bar.append(fill);
  bar.setAttribute("role", "meter"); bar.setAttribute("aria-valuenow", pct); bar.setAttribute("aria-valuemin", 0); bar.setAttribute("aria-valuemax", 100); bar.setAttribute("aria-label", label);
  const reset = resetText(w.resetsAt); box.title = [`${label}: ${Math.round(pct)}%`, reset].filter(Boolean).join(" · "); if (reset) bar.setAttribute("aria-description", reset);
  box.append(el("b", null, label), bar, el("span", "pct", Math.round(pct) + "%"), el("span", "reset", reset));
  return box;
}
let usageAsk = 0;
async function refreshUsage() {
  const box = $("#usage"), ask = ++usageAsk;
  try {
    const u = await api("/api/usage");
    if (ask !== usageAsk) return; // a later question is on its way (another account, maybe)
    box.replaceChildren();
    if (!u.available) { box.append(el("span", "muted", L("plan_usage.plan_limits_not_available"))); return; }
    if (u.fiveHour) box.append(meter(L("plan_usage.5_h_session"), u.fiveHour, u.meter));
    if (u.sevenDay) box.append(meter(L("plan_usage.week"), u.sevenDay, u.meter));
    box.title = u.plan ? L("topbar.plan_p", { p: u.plan }) : "";
    if (u.plan) box.append(el("span", "plan", u.plan));
    usageFlag();
  } catch { /* keep the last values */ }
}

