// ---------- the summary of what the team that works by itself has done (Equipo → Ver el resumen) ----------
function crPart(n, title, count, body, none) {
  const box = el("section", "cr-part"), h = el("h3"); h.append(el("span", "cr-n num", String(n)), document.createTextNode(title)); if (count) h.append(el("span", "counter num", String(count)));
  box.append(h, ...(body.length ? body : [el("p", "muted", none)])); return box;
}
function crReport(r) {
  return [crRepTickets(r), crRepPages(r), crRepPrs(r), crRepState(r), crRepDecisions(r)];
}
function crRepTickets(r) {
  const jira = r.closed.some((s) => s.jira);
  const rows = r.closed.map((s, i) => {
    const d = el("details", "cr-ticket"), sum = el("summary"), t = r.tickets[s.jira], body = el("div"); sum.dataset.k = "rt:" + s.id; d.open = crOpen.has("rt:" + s.id);
    d.ontoggle = () => (d.open ? crOpen.add("rt:" + s.id) : crOpen.delete("rt:" + s.id));
    sum.append(oct("chevron-right"), el("span", "cr-ticket-name", s.title)); if (s.jira) sum.append(jiraTag(s.jira)); if (t) sum.append(el("span", "cr-tag" + (t.done ? "" : " yours"), t.status));
    const part = (label, text) => { if (text) body.append(el("h4", null, label), renderMarkdown(text)); };
    part(L("crew.rep_did"), s.summary); part(L("crew.rep_tested"), s.tested);
    if (s.criteria.length) { const ul = el("ul"); ul.append(...s.criteria.map((x) => el("li", null, x))); body.append(el("h4", null, L("crew.criteria")), ul); }
    if (t && !t.done) body.append(el("p", "cr-warn", L("crew.rep_open_ticket", { s: t.status })));
    const links = el("p", "cr-links"); if (t) links.append(extLink(t.url, s.jira)); if (s.pr) links.append(extLink(s.pr.url, `PR #${s.pr.number}`)); if (links.firstChild) body.append(links);
    d.append(sum, body); return d;
  });
  return crPart(1, L(jira ? "crew.rep_tickets" : "crew.rep_done_no_jira"), rows.length, rows, L("crew.rep_no_tickets"));
}
const crRepList = (rows) => { if (!rows.length) return []; const ul = el("ul", "cr-rows"); ul.append(...rows); return [ul]; };
function crRow(icon, link, tag) { const li = el("li"); li.append(oct(icon), link, el("span", "cr-tag", tag)); return li; }
const crRepPages = (r) => crPart(2, L("crew.rep_pages"), r.pages.length, crRepList(r.pages.map((p) => crRow("file", extLink(p.url, p.title), L(p.made ? "crew.rep_new_page" : "crew.rep_upd_page")))), L(r.docs ? "crew.rep_no_pages" : "crew.rep_pages_off"));
const crRepPrs = (r) => crPart(3, L("crew.rep_prs"), r.prs.length, crRepList(r.prs.map((p) => crRow(p.state === "merged" ? "git-merge" : "git-pull-request", extLink(p.url, `${p.title} #${p.number}`), L(p.state === "merged" ? "crew.rep_merged" : "crew.rep_open")))), L("crew.rep_no_prs"));
function crRepState(r) {
  const dl = el("dl", "cr-facts"), fact = (k, v) => { const d = el("div"); d.append(el("dt", null, k), el("dd", "num", v)); dl.append(d); }, out = [dl];
  const min = Math.round(((r.ended || Date.now()) - r.started) / 60_000), last = r.sprints.findLast((s) => s.release)?.release;
  fact(L("crew.rep_took"), min >= 60 ? L("crew.hours_min", { h: Math.floor(min / 60), m: min % 60 }) : L("crew.only_min", { m: min }));
  fact(L("crew.rep_sprints"), String(r.sprints.length)); fact(L("crew.rep_left"), String(r.pending.length)); fact(L("crew.rep_cost"), new Intl.NumberFormat(LANG, { style: "currency", currency: "USD" }).format(r.cost));
  if (last) out.push(crRelease(last)); else fact(L("crew.rep_deploy"), L("crew.rep_no_deploy"));
  const list = (title, rows) => { if (rows.length) { const ul = el("ul", "cr-plain"); ul.append(...rows.map((x) => el("li", null, x))); out.push(el("h4", null, title), ul); } };
  list(L("crew.needs"), r.needs); list(L("crew.blocked"), r.blocked.map((s) => [s.title, s.note].filter(Boolean).join(": ")));
  return crPart(4, L("crew.rep_state"), 0, out, "");
}
function crRepDecisions(r) {
  const rows = r.decisions.map((d) => { const li = el("li", "cr-decision"), q = L(CR_ROLE[d.role]); li.append(oct(CR_ROLE_ICON[d.role]), el("b", null, d.what)); if (d.why) li.append(el("p", null, d.why)); li.append(el("small", null, L("crew.rep_decided", { q: d.story ? L("crew.rep_who", { q, w: d.story }) : q }))); return li; });
  return crPart(5, L("crew.rep_decisions"), rows.length, crRepList(rows), L("crew.rep_no_decisions"));
}
