// ---------- tasks on their way, and the redraw every live change ends in ----------
// Tasks on their way, shown until the server has them: "Creando…" (Jira), then "Preparando workspace… N%" (its copy).
// token -> { project, title, key, pct }; pct comes from the server's "prepare" events.
const pendingTasks = new Map();
function pendingSet(token, v) {
  if (v) pendingTasks.set(token, { ...pendingTasks.get(token), ...v }); else pendingTasks.delete(token);
  renderSide();
}
function renderSide() {
  updateMascot();
  const waiting = state.chats.filter((c) => c.status === "waiting").length;
  renderPages();
  document.title = (waiting ? `(${waiting}) ` : "") + "Claude · Panel";
}

