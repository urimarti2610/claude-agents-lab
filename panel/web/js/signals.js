// ---------- what GitHub says of each project (package D) ----------
// Read in the background by the server (server/signals.mjs); changes come as "signals" events (live.js).
let signals = {};
async function loadSignals() { try { signals = (await api("/api/signals")).signals || {}; renderPages(); } catch {} }
function signalsChanged(project, s) { if (s) signals[project] = s; else delete signals[project]; renderPages(); }
const signalsOf = (project) => signals[project] || null;
// The ones worth a look, ready to draw: [{ kind: "ok" | "bad" | "warn", icon, text }]. Empty when there is nothing, or nothing read yet.
function signalItems(project) {
  const s = signalsOf(project), out = [];
  if (!s || state.role === "pm") return out;
  const add = (kind, icon, key, n) => out.push({ kind, icon, text: L(key, { n }) });
  if (s.prs?.ready) add("ok", "git-pull-request", s.prs.ready === 1 ? "signals.pr_ready" : "signals.prs_ready", s.prs.ready);
  if (s.prs?.failing) add("bad", "git-pull-request", s.prs.failing === 1 ? "signals.pr_failing" : "signals.prs_failing", s.prs.failing);
  if (s.deploy) add("bad", "x-circle-fill", "signals.deploy_failed");
  if (s.alerts) add("warn", "alert", s.alerts === 1 ? "signals.alert_open" : "signals.alerts_open", s.alerts);
  return out;
}
loadSignals();
