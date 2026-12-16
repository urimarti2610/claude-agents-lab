// ---------- the team's context and rules, and what Claude gets of them (package G) ----------
function renderNormas(box, project) { box.replaceChildren(el("p", null, project ? L("ticket.rules_of", { p: project }) : L("ticket.rules_soon"))); }
