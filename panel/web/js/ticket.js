// ---------- a ticket of the path open: its steps, and the conversation in the current one (package G) ----------
// ticket: one of /api/camino's, or null when none is open.
function renderTicket(box, ticket) { box.replaceChildren(el("p", null, ticket ? ticket.summary : L("ticket.none_open"))); }
