// ---------- Contexto tab: what Claude knows of the project (package C) ----------
// GET /api/project-info?project= has it all (server/project-info.mjs).
function renderCtxTab(box, project) {
  if (box.dataset.project === project) return;
  box.dataset.project = project;
  box.replaceChildren(el("h2", null, L("ctx.title")), el("p", "muted", L("ctx.soon", { p: project })), el("p", "muted", L("ctx.where_from")));
}
