// ---------- Sprint health (EM) and ready check (PM), in the Proyecto tab ----------
// Each section asks the server on its own (they read closed sprints' history, which the rest of the tab doesn't need), once a
// minute at most per project; the numbers are compared with the Targets table of the team document (health.mjs).
const shCache = new Map(); // "kind|project|sprint" -> { t, data, error, inflight }
const shSprint = {}; // project -> the sprint picked in the health section
function shLoad(kind, project, sprint = "", fresh = false) {
  const id = `${kind}|${project}|${sprint}`, hit = shCache.get(id);
  if (hit?.inflight) return hit.inflight;
  if (hit && !fresh && Date.now() - hit.t < 60_000) return Promise.resolve(hit);
  const q = `?project=${encodeURIComponent(project)}${sprint ? `&sprint=${encodeURIComponent(sprint)}` : ""}`;
  const run = api(`/api/estado/${kind}${q}`).then((data) => ({ t: Date.now(), data }), (e) => ({ t: Date.now(), error: e.message }))
    .then((r) => { shCache.set(id, r); return r; });
  shCache.set(id, { ...(hit || {}), inflight: run });
  return run;
}
// Fills the body when the data is there: at once if it was cached, else with a note meanwhile.
function shFill(body, kind, project, sprint, draw) {
  const id = `${kind}|${project}|${sprint}`, hit = shCache.get(id);
  if (hit && !hit.inflight && Date.now() - hit.t < 60_000) return void body.replaceChildren(...shDrawn(hit, draw));
  body.replaceChildren(el("div", "jnote", L("common.gathering")));
  shLoad(kind, project, sprint).then((r) => { if (body.isConnected) body.replaceChildren(...shDrawn(r, draw)); });
}
const shDrawn = (r, draw) => (r.error ? [el("div", "jnote", r.error)] : r.data.none ? [el("div", "jnote", r.data.none)] : draw(r.data));
const shPct = (p) => (p == null ? "—" : `${p} %`);
const shUnit = (u, n) => (u === "points" ? L("status.n_pt", { n }) : L("health.n_tickets", { n }));
function shVerdict(v) {
  if (!v) return null;
  const [cls, key] = { ok: ["pvtag ok", "health.ok"], drifting: ["pvtag attention", "health.drifting"], low: ["pvtag attention", "health.too_little"], high: ["pvtag attention", "health.too_much"] }[v];
  return el("span", cls, L(key));
}
// The names, spelled out so the texts can be found from the code.
const SH_METRIC = { committed: "health.m_committed", delivered: "health.m_delivered", carry_over: "health.m_carry_over", added: "health.m_added" };
function shNeedsTargets(d) { return d.targets ? null : el("div", "jnote", L("health.no_targets")); }

Object.assign(esSections, {
  health(d) {
    const { box, body } = pvBox("pulse", L("status.sprint_health"), null, L("health.health_aside"));
    if (!d.jira.configured || !d.jira.linked) { body.append(el("div", "jnote", d.jira.configured ? L("common.p_no_jira_project_yet", { p: d.project }) : L("common.jira_not_connected"))); return box; }
    const project = d.project;
    const draw = (h) => {
      const s = h.sprint, out = [];
      const head = el("div", "esline"), pick = el("select", "input sm");
      pick.setAttribute("aria-label", L("health.which_sprint"));
      for (const x of h.sprints) { const o = el("option", null, x.state === "active" ? L("health.s_running", { s: x.name }) : x.name); o.value = String(x.id); o.selected = String(x.id) === String(s.id); pick.append(o); }
      pick.onchange = () => { shSprint[project] = pick.value; shFill(body, "health", project, pick.value, draw); };
      head.append(pick, el("span", "muted", s.state === "active" ? L("health.running_so_far") : L("health.closed_on", { d: s.end ? pvDate(s.end) : "?" })));
      if (s.goal) head.append(el("span", "muted", L("status.goal_g", { g: s.goal })));
      out.push(head);
      const n = shNeedsTargets(h); if (n) out.push(n);
      // One row per metric: how much, the share of the commitment, the team's target and whether it holds.
      const wrap = el("div", "shwrap"), t = el("table", "shtable"), tr = el("tr");
      for (const k of ["health.metric", "health.amount", "health.of_committed", "health.target", ""]) tr.append(el("th", null, k ? L(k) : ""));
      t.append(el("thead", null, tr));
      const tb = el("tbody");
      for (const m of s.metrics) {
        const r = el("tr"), v = el("td"); const tag = shVerdict(m.verdict); if (tag) v.append(tag);
        r.append(el("th", null, L(SH_METRIC[m.key])), el("td", "num", shUnit(s.unit, m.value)), el("td", "num", m.key === "committed" ? "" : shPct(m.pct)), el("td", null, m.target ? `${m.dir === "min" ? "≥" : "≤"} ${m.target.raw}` : "—"), v);
        tb.append(r);
      }
      const td = s.techDebt, r = el("tr");
      r.append(el("th", null, L("health.m_tech_debt")), el("td", "num", td.unavailable ? L("health.unavailable") : shUnit(s.unit, td.value)), el("td", "num", td.unavailable ? "" : shPct(td.pct)), el("td", null, td.target ? td.target.raw : "—"), el("td"));
      tb.append(r); t.append(tb); wrap.append(t); out.push(wrap);
      out.push(el("div", "jnote", [s.unit === "points" ? L("health.in_points") : L("health.in_tickets"), s.unestimated && L("health.n_unestimated", { n: s.unestimated }),
        s.state === "active" && L("health.verdict_at_close"), td.unavailable && L("health.tech_debt_how")].filter(Boolean).join(" ")));
      const v = h.velocity;
      if (v?.value != null) out.push(el("div", "jnote", L("health.velocity_v", { v: shUnit(v.unit, v.value), n: v.sprints.length })));
      for (const m of s.metrics) if (m.tickets.length) out.push(esMore(`${L(SH_METRIC[m.key])} (${m.tickets.length})`, m.tickets.map((x) => pvIssue(x, [], [x.points != null && L("status.n_pt", { n: x.points }), x.nowIn?.length && L("health.now_in", { s: x.nowIn.join(", ") })]))));
      if (!td.unavailable && td.tickets.length) out.push(esMore(`${L("health.m_tech_debt")} (${td.tickets.length})`, td.tickets.map((x) => pvIssue(x))));
      // Two drafts about this very sprint: the retro opener and, once it closed, the summary for the team's channel.
      const acts = el("div", "esacts");
      for (const [k, title, what] of [["health", "status.sprint_health", "status.sprint_health_what"], ...(s.state === "closed" ? [["close", "status.sprint_close", "status.sprint_close_what"]] : [])]) {
        const b = el("button", "esact"); b.type = "button"; b.dataset.action = k;
        b.append(el("b", null, L(title)), el("span", null, L(what)));
        b.onclick = () => estadoAction(k, title, b, String(s.id));
        acts.append(b);
      }
      out.push(acts);
      return out;
    };
    shFill(body, "health", project, shSprint[project] || "", draw);
    return box;
  },
  ready(d) {
    const { box, body } = pvBox("checklist", L("status.ready_check"), null, L("health.ready_aside"));
    if (!d.jira.configured || !d.jira.linked) { body.append(el("div", "jnote", d.jira.configured ? L("common.p_no_jira_project_yet", { p: d.project }) : L("common.jira_not_connected"))); return box; }
    const draw = (r) => {
      const out = [], head = el("div", "esline");
      head.append(el("b", null, r.sprint.name), el("span", "muted", r.defined ? L("health.n_of_t_ready", { n: r.ready, t: r.tickets.length }) : L("health.n_tickets", { n: r.tickets.length })));
      out.push(head);
      // Without a Definition of Ready in the team's document, the panel gives no verdict: it doesn't bring its own list.
      if (!r.defined) out.push(el("div", "jnote", L("health.dor_not_defined")));
      const n = shNeedsTargets(r); if (n) out.push(n);
      const b = r.buffer, line = el("div", "esline");
      line.append(el("span", null, b.sprints != null ? L("health.buffer_s", { w: shUnit(b.unit, b.total), s: b.sprints }) : L("health.buffer_unknown", { w: shUnit(b.unit, b.total) })));
      if (b.target) line.append(el("span", "muted", L("health.target_t", { t: b.target.raw })));
      const tag = shVerdict(b.verdict); if (tag) line.append(tag);
      out.push(line);
      if (!r.tickets.length) out.push(el("div", "jnote", L("health.ready_empty")));
      // The next sprint, as it would fit: the top of Ready while it fits the velocity. Only a proposal.
      const p = r.plan;
      if (p && r.tickets.length) {
        const box = el("div", "shplan"), keys = new Set(p.tickets);
        box.append(el("h4", null, L("health.next_sprint")));
        box.append(el("div", "jnote", p.capacity == null ? L("health.next_no_velocity") : L("health.next_fits", { n: p.tickets.length, u: shUnit(p.unit, p.used), c: shUnit(p.unit, p.capacity) })
          + (p.next ? " " + L("health.next_stops_at", { k: p.next }) : "")));
        const flags = [p.noEstimate.length && L("health.next_no_estimate", { x: p.noEstimate.join(", ") }), p.noOwner.length && L("health.next_no_owner", { x: p.noOwner.join(", ") }),
          p.notReady.length && L("health.next_not_ready", { x: p.notReady.join(", ") })].filter(Boolean);
        for (const f of flags) box.append(el("div", "pvby", f));
        if (keys.size) box.append(esMore(L("health.next_list_n", { n: keys.size }), r.tickets.filter((x) => keys.has(x.key)).map((x) => pvIssue(x, [], [x.assignee || L("common.unassigned"), x.points != null && L("status.n_pt", { n: x.points })]))));
        const b = el("button", "esact"); b.type = "button";
        b.append(el("b", null, L("status.next_sprint")), el("span", null, L("status.next_sprint_what")));
        b.onclick = () => estadoAction("next", "status.next_sprint", b);
        box.append(b); out.push(box);
      }
      // A ticket: what fails, what to look at by hand, and what the panel can't read yet.
      for (const x of r.tickets) {
        // The items as the team's document words them.
        const fail = x.items.filter((i) => i.state === "fail").map((i) => i.text + (i.check === "estimate" && x.points != null && r.split != null ? ` (${x.points} ≥ ${r.split})` : ""));
        const check = x.items.filter((i) => i.state === "check" || i.state === "unknown").map((i) => i.text);
        const tags = x.ready == null ? [] : x.ready ? [el("span", "pvtag ok", L("health.ready"))] : [el("span", "pvtag danger", L("health.not_ready"))];
        const row = pvIssue(x, tags, [x.assignee || L("common.unassigned"), x.points != null && L("status.n_pt", { n: x.points })]);
        const why = el("div", "pvby");
        if (fail.length) why.append(el("span", null, L("health.missing_x", { x: fail.join(", ") })));
        if (check.length) why.append(el("span", null, L("health.check_x", { x: check.join(", ") })));
        if (why.childNodes.length) row.append(why);
        out.push(row);
      }
      const qa = r.tickets.some((x) => x.items.some((i) => i.check === "qa_reviewed"));
      const foot = [qa && L("health.qa_reviewed_unknown"), r.more && L("health.first_100")].filter(Boolean);
      if (foot.length) out.push(el("div", "jnote", foot.join(" ")));
      return out;
    };
    shFill(body, "ready", d.project, "", draw);
    return box;
  },
  // Bugs (QA, EM): the quality numbers over the window and the bugs whose labels break the team's rules (its document's).
  bugs(d) {
    const { box, body } = pvBox("issue-opened", L("health.bugs_title"), null, L("health.bugs_aside"));
    if (!d.jira.configured || !d.jira.linked) { body.append(el("div", "jnote", d.jira.configured ? L("common.p_no_jira_project_yet", { p: d.project }) : L("common.jira_not_connected"))); return box; }
    const draw = (b) => {
      const m = b.metrics, out = [], stats = el("div", "esstats"), rr = m.reopenRate;
      // Escaped and recurring need the label the team's document gives each; without it, "—", never zero.
      stats.append(esStat(m.escaped.unavailable ? "—" : m.escaped.count, L("health.escaped_n_days", { n: m.days }), m.escaped.count ? "warn" : ""));
      stats.append(esStat(shPct(rr.pct), rr.max != null ? L("health.reopen_rate_max", { r: rr.reopened, t: rr.resolved, m: rr.max }) : L("health.reopen_rate", { r: rr.reopened, t: rr.resolved }), rr.flag ? "bad" : ""));
      stats.append(esStat(m.recurrence.unavailable ? "—" : shPct(m.recurrence.pct), m.recurrence.unavailable ? L("health.recurrence") : L("health.recurrence_n", { n: m.recurrence.count, t: m.created })));
      if (b.rules) stats.append(esStat(b.labels.length, L("health.label_gaps"), b.labels.length ? "warn" : ""));
      out.push(stats, el("div", "jnote", L("health.bugs_unavailable", { t: b.type })));
      if (!b.rules) out.push(el("div", "jnote", L("health.bug_labels_not_defined")));
      else if (m.escaped.unavailable || m.recurrence.unavailable) out.push(el("div", "jnote", L("health.bug_flags_missing")));
      for (const [title, list] of [["health.escaped", m.escaped.tickets], ["health.reopened", rr.tickets], ["health.recurring", m.recurrence.tickets]]) if (list.length) out.push(esMore(`${L(title)} (${list.length})`, list.map((x) => pvIssue(x))));
      if (b.labels.length) {
        const rows = b.labels.map((x) => {
          const row = pvIssue(x, [], [x.priority]), why = el("div", "pvby");
          if (x.missing.length) why.append(el("span", null, L("health.missing_x", { x: x.missing.join(", ") })));
          if (x.repeated.length) why.append(el("span", null, L("health.repeated_x", { x: x.repeated.join(", ") })));
          row.append(why);
          return row;
        });
        const more = esMore(L("health.label_gaps_n", { n: b.labels.length }), rows); more.open = b.labels.length <= 3; out.push(more);
      }
      if (b.more) out.push(el("div", "jnote", L("health.first_100")));
      return out;
    };
    shFill(body, "bugs", d.project, "", draw);
    return box;
  },
});
