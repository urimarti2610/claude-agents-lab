// ---------- Consumo: where the credits went (server reads Claude Code's history) ----------
const usd = (x) => (x >= 100 ? Math.round(x).toLocaleString(LANG) : x.toFixed(x >= 10 ? 1 : 2)) + " $";
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0) + " %";
const mcpName = (s) => s.replace(/^claude_ai_/, "claude.ai ").replace(/^plugin_/, "plugin ").replace(/_/g, " ");
const toolName = (n) => (n.startsWith("mcp__") ? mcpName(n.slice(5).split("__")[0]) + " · " + n.split("__").slice(2).join("__") : n);
function spendBox(title, hint) {
  const s = el("section", "spbox"), h = el("h3", null, title);
  if (hint) h.append(el("small", null, hint));
  s.append(h);
  return s;
}
function spendBars(rows, total) {
  const g = el("div", "spbars"), max = Math.max(...rows.map((r) => r.value), 1e-9);
  for (const r of rows) {
    const n = el("div", "n", r.name); n.title = r.name;
    const b = el("div", "b"), track = el("span"), i = el("i"); i.style.width = (100 * r.value) / max + "%"; track.append(i); b.append(track);
    g.append(n, b, el("div", "v", usd(r.value)), el("div", "s", r.note ?? pct(r.value, total)));
  }
  return g;
}
function spendTable(head, rows) {
  const t = el("table", "sptbl"), tr = el("tr");
  head.forEach(([h, r]) => tr.append(el("th", r ? "r" : null, h)));
  t.append(tr);
  for (const row of rows) {
    const x = el("tr", row.idle ? "idle" : null);
    row.cells.forEach((c, i) => { const td = el("td", head[i][1] ? "r" : null); if (c instanceof Node) td.append(c); else td.textContent = c; x.append(td); });
    t.append(x);
  }
  return t;
}
function spendStats(items) {
  const k = el("div", "spstats");
  for (const [v, t] of items) { const x = el("div", "spstat"); x.append(el("b", null, v), el("span", null, t)); k.append(x); }
  return k;
}
function spendTips(d) {
  const T = d.totals, tips = [], tot = T.cost || 1e-9;
  const mcpFixed = d.mcp.reduce((a, m) => a + m.fixedCost, 0);
  const add = (html, info) => tips.push({ html, info });
  const b = (s) => "<b>" + esc(s) + "</b>";
  if (T.parts.read / tot > 0.35) add(L("spend.p_goes_b_re_reading", { p: pct(T.parts.read, tot) }));
  if (d.context.p90 > 250000) add(L("spend.1_out_10_questions_context", { k: ktok(d.context.p90), m: ktok(d.context.max) }));
  if (T.top10share > 0.4) add(L("spend.10_most_expensive_questions_add", { p: Math.round(T.top10share * 100) + " %" }));
  for (const m of d.mcp) if (m.fixedCost > Math.max(1, tot * 0.003) && m.calls < 10) add(L("spend.s_cost_x_just_being", { s: b(mcpName(m.name)), x: usd(m.fixedCost), n: m.calls }));
  const heavy = d.mcp.filter((m) => m.resCost > tot * 0.05);
  for (const m of heavy) add(/chrome/i.test(m.name) ? L("spend.s_replies_take_lot_context", { s: b(mcpName(m.name)), t: ktok(m.resTok), x: usd(m.resCost) }) : L("spend.s_replies_take_lot_context_t", { s: b(mcpName(m.name)), t: ktok(m.resTok), x: usd(m.resCost) }));
  const read = d.tools.find((t) => t.name === "Read"), bash = d.tools.find((t) => t.name === "Bash");
  if (read && read.resCost > tot * 0.1) add(L("spend.reading_whole_files_cost_x", { x: usd(read.resCost), t: ktok(read.resTok) }));
  if (bash && bash.resCost > tot * 0.05) add(L("spend.command_output_cost_x_filter", { x: usd(bash.resCost) }));
  if (T.sub / tot > 0.15) {
    const gp = d.subagents.find((s) => s.name === "general-purpose");
    add(L("spend.agents_launched_claude_took_p", { p: pct(T.sub, tot), x: usd(T.sub) }) + (gp && gp.cost > T.sub * 0.5 ? " " + L("spend.mostly_general_purpose_which_uses") : ""));
  }
  const used = new Set(d.skills.map((s) => s.name)).size;
  if (d.skillsListed > 40 && d.fixed.skills > tot * 0.01) add(L("spend.n_skills_installed_u_used", { n: d.skillsListed, u: used, x: usd(d.fixed.skills) }));
  if (mcpFixed > tot * 0.01) add(L("spend.just_having_mcp_connectors_cost", { x: usd(mcpFixed) }));
  const opus = d.byModel.filter((m) => /opus|fable|mythos/.test(m.name)).reduce((a, m) => a + m.cost, 0);
  if (opus / tot > 0.8) add(L("spend.p_runs_opus_routine_work", { p: pct(opus, tot) }), true);
  if (T.compactions > 3) add(L("spend.there_n_automatic_compactions_kick", { n: T.compactions }), true);
  add(L("spend.lower_effort_selector_next_model"), true);
  add(L("spend.what_put_claude_md_mcps"), true);
  return tips;
}
async function loadSpend() {
  const body = $("#spendBody");
  body.replaceChildren(el("div", "jnote", L("spend.reading_claude_codes_history_first")));
  let d;
  try {
    const r = await fetch("/api/spend?days=" + $("#spendDays").value);
    d = await r.json();
    if (!r.ok || d.error) throw new Error(d.error || r.status);
  } catch (e) {
    body.replaceChildren(el("div", "jnote", L("common.could_not_read_usage_e", { e: e.message })));
    return;
  }
  const T = d.totals, tot = T.cost || 1e-9, out = [];
  if (!T.turns) { body.replaceChildren(el("div", "jnote", L("spend.no_activity_period"))); return; }

  // Resumen
  let s = spendBox(L("spend.summary"), L("spend.q_questions_s_sessions", { q: T.turns, s: T.sessions }));
  let b = el("div", "spbody");
  b.append(spendStats([[usd(T.cost), L("spend.estimated_total")], [usd(T.cost / T.turns), L("spend.average_per_question")], [String(Math.round(T.req / T.turns)), L("spend.average_steps_per_question")], [ktok(d.context.avg), L("spend.average_context_tokens")], [pct(T.sub, tot), L("spend.agents_launched_claude")]]));
  const parts = [["read", L("spend.re_reading_context_cache"), "var(--accent)"], ["write", L("spend.writing_new_context_cache"), "var(--done)"], ["out", L("spend.replies_reasoning"), "var(--success)"], ["in", L("spend.uncached_input"), "var(--attention)"]];
  const split = el("div", "spsplit"), st = el("div", "spstack"), lg = el("div", "splegend");
  for (const [key, label, c] of parts) {
    if (T.parts[key] / tot < 0.005) continue;
    const i = el("i"); i.style.width = (100 * T.parts[key]) / tot + "%"; i.style.background = c; i.title = label + ": " + usd(T.parts[key]); st.append(i);
    const sp = el("span", null, label + " "); sp.style.setProperty("--c", c); sp.append(el("em", null, pct(T.parts[key], tot))); lg.append(sp);
  }
  split.append(st, lg);
  b.append(split);
  // 24 hours: one bar per hour; otherwise one per day.
  const hourly = d.days === 1, series = hourly ? d.byHour || {} : d.byDay;
  const dmax = Math.max(...Object.values(series), 1e-9), dd = el("div", "spdays");
  const step = hourly ? 36e5 : 864e5, start = hourly ? Math.floor(Date.parse(d.since) / 36e5) * 36e5 : Date.parse(d.since.slice(0, 10));
  const hh = (t) => new Date(t).toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" });
  for (let t = start; t <= Date.now(); t += step) {
    const key = new Date(t).toISOString().slice(0, hourly ? 13 : 10), v = series[key] || 0, i = el("i");
    i.style.height = Math.max(v ? 2 : 0, (100 * v) / dmax) + "%";
    i.title = (hourly ? hh(t) + "–" + hh(t + step) : key) + ": " + usd(v);
    dd.append(i);
  }
  const ax = el("div", "spdaysx"), f = (t) => new Date(t).toLocaleDateString(LANG, { day: "numeric", month: "short" });
  ax.append(el("span", null, hourly ? hh(start) : f(Date.parse(d.since))), el("span", null, L(hourly ? "common.now" : "common.today")));
  b.append(dd, ax);
  s.append(b);
  out.push(s);

  // Consejos
  s = spendBox(L("spend.tips_spend_less"));
  let ul = el("ul", "splist");
  for (const t of spendTips(d)) { const li = el("li"), x = el("div", "grow"); x.innerHTML = t.html; li.append(oct("light-bulb"), x); ul.append(li); }
  s.append(ul);
  out.push(s);

  let grid = el("div", "spgrid");
  s = spendBox(L("spend.folders"), L("spend.projects_under_work_folder"));
  s.append(spendBars(d.byProject.slice(0, 12).map((p) => ({ name: p.name, value: p.cost, note: L("spend.n_q", { n: p.turns }) })), tot));
  grid.append(s);
  const col = el("div", "spgrid"); col.style.gridTemplateColumns = "1fr";
  s = spendBox(L("spend.models"));
  s.append(spendBars(d.byModel.map((m) => ({ name: m.name.replace(/^claude-/, ""), value: m.cost })), tot));
  col.append(s);
  if (d.subagents.length) {
    s = spendBox(L("spend.agents_launched_claude_2"));
    s.append(spendBars(d.subagents.map((a) => ({ name: a.name, value: a.cost, note: L("spend.n_times", { n: a.runs }) })), tot));
    col.append(s);
  }
  grid.append(col);
  out.push(grid);

  // MCP
  s = spendBox(L("spend.mcp_connectors"), L("spend.being_connected_tool_list_instructions"));
  s.append(spendTable([[L("spend.connector")], [L("spend.calls"), 1], [L("spend.tokens_returned"), 1], [L("spend.replies"), 1], [L("spend.being_connected"), 1], [L("spend.total"), 1]],
    d.mcp.filter((m) => m.cost >= 0.01 || m.calls).slice(0, 20).map((m) => ({ idle: !m.calls, cells: [mcpName(m.name), String(m.calls), ktok(m.resTok), usd(m.resCost), usd(m.fixedCost), usd(m.cost)] }))));
  out.push(s);

  grid = el("div", "spgrid");
  s = spendBox(L("common.skills_commands"), L("spend.u_used_n_installed", { u: new Set(d.skills.map((x) => x.name)).size, n: d.skillsListed }));
  s.append(d.skills.length ? spendTable([[L("common.skill")], [L("spend.uses"), 1], [L("spend.cost_those_questions"), 1]], d.skills.slice(0, 10).map((x) => ({ cells: [x.name, String(x.uses), usd(x.cost)] }))) : el("div", "spempty", L("spend.no_skill_used_period")));
  grid.append(s);
  s = spendBox(L("common.tools"), L("spend.what_keeping_their_results_context"));
  s.append(spendTable([[L("spend.tool")], [L("spend.calls"), 1], [L("spend.tokens_returned"), 1], [L("spend.cost"), 1]], d.tools.filter((t) => t.resCost >= 0.01).slice(0, 10).map((t) => ({ cells: [t.name, String(t.calls), ktok(t.resTok), usd(t.resCost)] }))));
  grid.append(s);
  out.push(grid);

  // Contexto
  s = spendBox(L("common.context"), L("spend.what_claude_carries_every_step"));
  b = el("div", "spbody");
  const mcpFixed = d.mcp.reduce((a, m) => a + m.fixedCost, 0);
  b.append(spendStats([[ktok(d.context.p50), L("spend.median_per_question")], [ktok(d.context.p90), L("spend.1_10_goes_over")], [ktok(d.context.max), L("common.max")], [pct(d.context.over200k, d.context.turns), L("spend.questions_above_200k")], [String(T.compactions), L("spend.automatic_compactions")]]));
  s.append(b);
  const fx = [[L("spend.claude_code_instructions_tools"), d.fixed.base || 0], [L("spend.skills_list"), d.fixed.skills || 0], [L("spend.agents_list"), d.fixed.agents || 0], [L("spend.mcp_connectors"), mcpFixed], [L("spend.other_deferred_tools"), d.fixed.tools || 0]].filter(([, v]) => v >= 0.01).map(([name, value]) => ({ name, value }));
  if (fx.length) {
    const h = el("h3", null, L("spend.fixed_part_sent_every_request")); h.append(el("small", null, usd(fx.reduce((a, x) => a + x.value, 0))));
    h.style.borderTop = "1px solid var(--border)"; h.style.borderRadius = "0";
    s.append(h, spendBars(fx, tot));
  }
  out.push(s);

  // Preguntas más caras
  s = spendBox(L("spend.most_expensive_questions"), L("spend.each_question_includes_all_work"));
  ul = el("ul", "splist");
  for (const t of d.turns) {
    const li = el("li"), x = el("div", "grow"), q = el("div", "spq", t.notice ? L("spend.notice_background_task") : t.text || "—");
    q.title = t.text;
    const meta = [new Date(t.ts).toLocaleString(LANG, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }), t.project];
    if (t.sub >= 0.01) meta.push(L("spend.agents_x", { x: usd(t.sub) }));
    if (t.tools.length) meta.push(t.tools.map(([n, c]) => toolName(n) + " ×" + c).join(", "));
    const m = el("span", "meta", meta.join(" · ")); m.title = m.textContent;
    x.append(q, m);
    li.append(oct("comment-discussion"), x, el("span", "num", L("spend.n_steps_k", { n: t.req, k: ktok(t.maxCtx) })), el("span", "amt", usd(t.cost)));
    ul.append(li);
  }
  s.append(ul);
  out.push(s);
  body.replaceChildren(...out);
  body.scrollTop = 0;
}
