// Tasks that sent a notice and have not been opened since: they pulse in the left list.
const attention = new Set();
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text instanceof Node) e.append(text); else if (text != null) e.textContent = text; return e; };
// Ready to write without a click, where there is a real keyboard. On a touch screen nothing opens it but your finger.
const readyToType = (field) => (TOUCH ? field.blur() : field.focus());
const hue = (s) => { let h = 0; for (const ch of s || "") h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const initial = (s) => (s || "?").replace(/^www\./, "")[0].toUpperCase();
const noEmoji = (s) => String(s || "").replace(/^[\p{Extended_Pictographic}️‍]+\s*/u, "");
const ktok = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1000 ? (n / 1000).toFixed(n >= 1e5 ? 0 : 1) + "k" : String(n || 0);
const STATUS = { working: L("common.working"), waiting: L("common.needs"), idle: L("common.ready") };
// Claude has ended its turn and only what it left running in the background remains.
const statusText = (c) => c.status === "working" && c.awaitingAgents ? L("common.background") : STATUS[c.status];
const STATUS_ICON = { working: "sync", waiting: "alert-fill", idle: "check-circle-fill" };
const TOOL_ICON = { pencil: "pencil", file: "file", terminal: "terminal", search: "search", globe: "globe", agent: "person", checklist: "checklist",
  question: "question", cpu: "cpu", plug: "plug", gear: "gear", lock: "lock", check: "check", x: "x", stop: "stop", comment: "comment", sync: "sync", history: "history", "git-branch": "git-branch", zap: "zap", issue: "issue-opened" };

let state = { chats: [], projects: [] };
let folderModelPicked = false; // the model was chosen by hand in a folder's empty task: the automatic model doesn't apply
let current = null, selectedProject = null, lastStatus = {};
const expanded = new Set();

function identicon(node, name) { node.textContent = initial(name); node.style.setProperty("--h", projectHue(name)); }
// Jira issue of a task: saved when "Dar a Claude" creates it; older tasks by their "KEY-1 · …" title or "KEY-1-…" branch.
const JIRA_IN_TITLE = /^([A-Z][A-Z0-9_]{0,19}-\d{1,9}) · /, JIRA_IN_BRANCH = /^([A-Z][A-Z0-9_]{0,19}-\d{1,9})(?:-|$)/;
function jiraKeyOf(c) { return c.jiraKey || c.title?.match(JIRA_IN_TITLE)?.[1] || c.worktree?.branch?.match(JIRA_IN_BRANCH)?.[1] || ""; }
function jiraTag(key, tag = "span") {
  const t = el(tag, "jtag"); t.append(oct("issue-opened"), document.createTextNode(key));
  if (tag === "a" && state.jiraSite) { t.href = `https://${state.jiraSite}/browse/${key}`; t.target = "_blank"; t.rel = "noopener noreferrer"; t.title = L("common.open_k_jira", { k: key }); }
  return t;
}
function statusIcon(c) {
  const fresh = c.status === "idle" && !c.turns && !(c.asks || []).length;
  return oct(fresh ? "circle" : STATUS_ICON[c.status], "st-" + (fresh ? "new" : c.status) + (c.status === "working" ? " spin" : ""));
}
// Built once: toLocale*String creates a new formatter on every call, and the log calls these
// several times per entry (it was ~40 ms of every 300-entry render).
const FMT_DAY = new Intl.DateTimeFormat(LANG, { day: "numeric", month: "short" });
const FMT_HHMM = new Intl.DateTimeFormat(LANG, { hour: "2-digit", minute: "2-digit" });
const FMT_FULL = new Intl.DateTimeFormat(LANG, { dateStyle: "full", timeStyle: "short" });
const hhmm = (ts) => FMT_HHMM.format(ts);
function timeEl(ts, text) { const t = el("time", null, text || ago(ts)); t.dateTime = new Date(ts).toISOString(); t.title = FMT_FULL.format(ts); return t; }

