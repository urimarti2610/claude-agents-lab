// ---------- pieces the pages share: small builders, a project's tasks in order, and the last one archived ----------
const TD_ORDER = { waiting: 0, working: 1, idle: 2 };
// The last archived task of each project: what a project with no tasks says was done last. Read again when the number changes.
let tdLast = new Map(), tdLastFor = null;

const tdText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const tdButton = (cls, label) => { const b = el("button", cls, label); b.type = "button"; return b; };

async function tdLoadLast() {
  tdLastFor = state.archivedCount;
  if (!tdLastFor) { tdLast = new Map(); return; }
  try {
    const last = new Map();
    for (const c of (await api("/api/archived")).chats) if (!last.has(c.project)) last.set(c.project, c); // the newest come first
    tdLast = last;
  } catch { return; } // it just isn't said
  renderPages();
}

// The ones that need you first, then the newest.
const tdTasks = (name) => state.chats.filter((c) => c.project === name).sort((a, b) => TD_ORDER[a.status] - TD_ORDER[b.status] || b.created - a.created);
// The path's GitHub tab, on the project and the repo the notice is about.
function tdGithub(project, repo) {
  if (repo) localStorage.setItem("panelGhRepo:" + project, repo);
  goCamino({ tab: "github", project });
}
