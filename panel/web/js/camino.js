// ---------- the team's path: the statuses of its document, each role with its stretch (package F) ----------
// GET /api/camino?project= has it (server/camino.mjs).
function renderCamino(box) {
  if (box.childElementCount) return; // it doesn't change yet
  const d = el("div", "pgsoon"), normas = el("section"), ticket = el("section");
  d.append(el("h1", null, L("camino.title")), el("p", null, L("camino.soon")), el("p", null, L("camino.from_document")), ticket, normas);
  renderTicket(ticket, null); renderNormas(normas, null);
  box.replaceChildren(d);
}
