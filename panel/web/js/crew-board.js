// ---------- the open sprint of the team as a board: how far it is, what is blocked, and a column per step ----------
const CR_COLS = [
  { id: "todo", states: ["todo"], icon: "circle", name: "crew.s_todo" }, { id: "dev", states: ["dev"], icon: "sync", name: "crew.col_dev" },
  { id: "review", states: ["checks", "qa", "merge"], icon: "git-pull-request", name: "crew.col_review" }, { id: "done", states: ["done"], icon: "check-circle-fill", name: "crew.col_done" },
];
// How far the open sprint is, or null without one. Its stories count, blocked ones too, except the dropped ones.
function crProgress({ stories, sprints }) {
  const sprint = sprints.findLast((s) => !s.ended); if (!sprint) return null;
  const mine = stories.filter((s) => s.sprint === sprint.n && s.state !== "dropped"), at = (states) => mine.filter((s) => states.includes(s.state));
  return { sprint, total: mine.length, done: at(["done"]).length, blocked: at(["blocked"]), cols: Object.fromEntries(CR_COLS.map((k) => [k.id, at(k.states)])) };
}
function crSprint(c) {
  const p = crProgress(c);
  if (!p && c.sprints.length) return null;
  const box = el("section", "cr-board"); box.setAttribute("aria-label", L(p ? "crew.sprint_n" : "crew.no_sprint", { n: p?.sprint.n }));
  if (!p) { box.append(el("h3", null, L("crew.no_sprint"))); return box; }
  box.append(el("h3", null, L("crew.sprint_n", { n: p.sprint.n })));
  if (p.sprint.goal) box.append(el("p", "cr-goal", p.sprint.goal));
  box.append(crBar(p), ...crSuite(c)); if (p.blocked.length) box.append(crStuck(p.blocked));
  const lanes = el("div", "cr-lanes"); lanes.append(...CR_COLS.map((k) => crLane(k, p.cols[k.id], c.jobs))); box.append(lanes);
  return box;
}
// How the whole test suite is, a line per repo: the panel runs it on what is already in, and nobody waits for it.
function crSuite(c) {
  if (!c.fast) return [];
  return [...new Set([c.testing?.repo, ...Object.keys(c.suite || {}), ...Object.keys(c.due || {})])].filter((r) => r != null).map((r) => {
    const last = c.suite?.[r], runs = c.testing?.repo === r, wait = !runs && c.due?.[r]?.length, bad = !runs && !wait && last && !last.ok;
    if (!runs && !wait && !last) return null;
    const p = el("p", "cr-suite" + (bad ? " bad" : "")), text = L(runs ? "crew.suite_runs" : wait ? "crew.suite_waits" : bad ? "crew.suite_bad" : "crew.suite_ok", { t: hhmm(runs ? c.testing.at : last?.at) });
    p.append(oct(runs ? "sync" : wait ? "clock" : bad ? "alert" : "check-circle-fill"), el("span", null, r ? `${r}: ${text}` : text)); return p;
  }).filter(Boolean);
}
function crBar({ done, total }) {
  const row = el("div", "cr-prog"), bar = el("div", "bar"), fill = el("i"); fill.style.width = (total ? (done / total) * 100 : 0) + "%";
  for (const [k, v] of Object.entries({ role: "progressbar", "aria-label": L("crew.stories_done"), "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": done })) bar.setAttribute(k, v);
  bar.append(fill); row.append(bar, el("span", "num", L("crew.done_so_far", { d: done, t: total }))); return row;
}
function crStuck(list) {
  const box = el("div", "cr-stuck"), h = el("h4"), ul = el("ul"); h.append(oct("alert"), document.createTextNode(L("crew.blocked"))); box.setAttribute("role", "group"); box.setAttribute("aria-label", L("crew.blocked"));
  for (const s of list) {
    const li = el("li"), text = el("div"), meta = crMeta(s); text.append(crName(s)); if (meta.firstChild) text.append(meta); if (s.note) text.append(el("p", null, s.note));
    li.append(text, crRetry(s)); ul.append(li);
  }
  box.append(h, ul); return box;
}
function crLane(k, list, jobs) {
  const box = el("section", `cr-lane c-${k.id}` + (list.length ? "" : " empty")), h = el("h4"), ul = el("ul");
  h.append(oct(k.icon), document.createTextNode(L(k.name)), el("span", "counter num", String(list.length))); ul.append(...list.map((s) => crCard(s, jobs)));
  box.append(h, list.length ? ul : el("p", null, L("crew.col_empty"))); return box;
}
const crMeta = (s) => { const d = el("div", "cr-meta"); d.append(...crLinks(s)); return d; };
function crCard(s, jobs) {
  const li = el("li", "cr-card"), meta = crMeta(s), yours = s.state === "merge" && s.hold, role = jobs.find((j) => j.story === s.id)?.role;
  if (CR_COLS[2].states.includes(s.state)) { const [label, icon] = CR_STATE[s.state], tag = el("span", "cr-step" + (yours ? " yours" : "")); tag.append(oct(icon), document.createTextNode(L(yours ? "crew.s_yours" : label))); meta.append(tag); }
  if (role && !(role === "qa" && s.state === "qa")) { const who = el("span", "cr-who"); who.title = L(CR_ROLE[role]); who.append(oct(CR_ROLE_ICON[role]), el("span", "cm-sr", L(CR_ROLE[role]))); meta.append(who); } // that step already says QA
  if (s.state === "done" && s.untested) { const tag = el("span", "cr-step"); tag.append(oct("checklist"), document.createTextNode(L("crew.s_untested"))); meta.append(tag); }
  if (s.bug) { const tag = el("span", "cr-step"); tag.append(oct("issue-opened"), document.createTextNode(L("crew.bug"))); meta.prepend(tag); }
  li.append(crName(s)); if (meta.firstChild) li.append(meta); return li;
}
