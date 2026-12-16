// ---------- all the projects on one page (package A) ----------
function renderTodos(box) {
  if (box.childElementCount) return; // it doesn't change yet
  const d = el("div", "pgsoon"), links = el("div", "pglinks");
  for (const p of [...state.projects].sort((a, b) => a.name.localeCompare(b.name, LANG))) {
    const b = el("button", "btn", p.name); b.type = "button"; b.onclick = () => goPage("proyecto", { project: p.name }); links.append(b);
  }
  d.append(el("h1", null, L("todos.title")), el("p", null, L(state.projects.length ? "todos.soon" : "todos.empty")), links);
  box.replaceChildren(d);
}
