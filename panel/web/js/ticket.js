// ---------- a ticket of the path open: its steps, and the conversation in the current one (package G) ----------
// ticket: one of /api/camino's, or null when none is open.
let ticketNow = null; // { project, key } of the one on screen
const ticketHolds = () => pageNow.name === "camino" && !!ticketNow && current?.project === ticketNow.project && jiraKeyOf(current) === ticketNow.key;
function closeTicket() { ticketNow = null; delete document.body.dataset.ticket; }
function renderTicket(box, ticket) { box.replaceChildren(el("p", null, ticket ? ticket.summary : L("ticket.none_open"))); }
