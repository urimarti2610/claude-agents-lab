// ---------- the ticket a task works on: the way back to it, from the task ----------
// On top of the right panel (its key, its name, its status and "See the ticket") and in the task's head, for when that panel is
// hidden. Every task with a ticket has them, wherever it was opened from. renderPages() calls it on every change.
function renderTaskTicket() {
  const c = current && !current.pseudo ? current : null, key = c ? jiraKeyOf(c) : "", box = $("#sbTicket"), head = $("#heroJira");
  box.hidden = head.hidden = !key;
  if (!key) return;
  const project = c.project, linked = cmLinked().includes(project), d = cm.data.get(project), t = d?.tickets.find((x) => x.key === key);
  // Opened straight on a task, the project's tickets are not read yet.
  if (linked && !d && !cm.busy && !cm.errors.get(project)) void refreshCamino();
  // Not among the project's tickets (another project's, or long done): there is only Jira to go to.
  const here = !!t || (linked && !d && !cm.errors.get(project)), url = state.jiraSite ? `https://${state.jiraSite}/browse/${key}` : "";
  const title = t?.summary || (c.title || "").replace(JIRA_IN_TITLE, ""), sig = JSON.stringify([c.id, key, title, t?.status, here, url, LANG]);
  const go = () => goCamino({ project, ticket: key });
  const out = (cls) => { const a = extLink(url, "", cls); a.dataset.k = "jira"; a.replaceChildren(oct("link-external")); a.title = L("ticket.open_in_jira", { k: key }); a.setAttribute("aria-label", a.title); return a; };
  pjDraw(head, sig, () => {
    if (!here) { const a = url ? extLink(url, "", "jtag") : el("span", "jtag"); a.replaceChildren(oct("issue-opened"), key); a.title = L("details.task_works_k", { k: key }); return [a]; }
    const b = pjButton("ticket", "btn sm", [oct("arrow-left"), el("span", "lbl", L("ticket.see_ticket")), el("b", null, key)], go); b.title = L("ticket.back_to", { k: key }); b.setAttribute("aria-label", b.title);
    return url ? [b, out("iconbtn sm")] : [b];
  });
  pjDraw(box, sig, () => {
    const top = el("div", "sbt-top"); top.append(oct("issue-opened"), el("b", null, key));
    if (t?.status) top.append(el("span", "sbt-status", t.status));
    if (url && here) top.append(out("iconbtn sm"));
    const go2 = here ? pjButton("ticket", "btn", [oct("arrow-left"), el("span", null, L("ticket.see_ticket"))], go) : url ? extLink(url, L("ticket.open_in_jira", { k: key }), "btn") : null;
    return [top, ...(title ? [el("p", null, title)] : []), ...(go2 ? [go2] : [])];
  });
}
