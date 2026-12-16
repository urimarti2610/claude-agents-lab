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
  if (s.deploy) add("bad", "x-circle-fill", SIGNAL_DEPLOY.test(s.deploy.name) ? "signals.deploy_failed" : "signals.run_failed", s.deploy.name);
  if (s.alerts) add("warn", "alert", s.alerts === 1 ? "signals.alert_open" : "signals.alerts_open", s.alerts);
  // GitHub could not be read: what is above may be old, and nothing above doesn't mean all is well.
  if (s.error) out.push({ kind: "warn", icon: "alert", text: s.at ? L("signals.old_read", { t: ago(new Date(s.at)) }) : L("signals.not_read") });
  return out;
}
// Names that say "deploy", the same ones the server puts first; any other workflow is called by its name.
const SIGNAL_DEPLOY = /deploy|despl|release|publish|pages/i;
// Product has no GitHub; another role does: what is known changes with the role.
let signalsRole = document.body.dataset.role;
new MutationObserver(() => { const r = document.body.dataset.role; if (r !== signalsRole) { signalsRole = r; loadSignals(); } }).observe(document.body, { attributes: true, attributeFilter: ["data-role"] });
loadSignals();
