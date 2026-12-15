// ---------- quality standards (Detalles → Calidad, header chip, dialog) ----------
const Q_ICON = { pass: "check-circle-fill", fail: "x-circle-fill", todo: "circle", running: "sync", queued: "circle", skip: "skip", untrusted: "lock", setup: "gear", stopped: "stop", waiting: "clock" };
const Q_STATE = { pass: L("quality.met"), fail: L("quality.failing"), todo: L("quality.yours_confirm"), running: L("common.checking"), queued: L("quality.not_checked"), skip: L("quality.skipped_task"), untrusted: L("quality.repo_command_not_approved"), setup: L("quality.needs_setting_up"), stopped: L("quality.not_checked"), waiting: L("quality.waiting_pr_checks") };
function qualityTally(q) {
  const items = (q?.items || []).filter((i) => i.state !== "skip");
  const n = (s) => items.filter((i) => i.state === s).length;
  return { total: items.length, pass: n("pass"), fail: n("fail"), todo: n("todo") + n("untrusted") + n("setup"), running: n("running") + n("queued") + n("waiting") };
}
const qualPost = (what, body = {}) => api(`/api/chats/${current.id}/quality/${what}`, body);
// Screenshots of a "screens" standard: thumbnails in Detalles, a viewer to look at them big and against the previous check.
const shotUrl = (chatId, dir, file) => `/api/chats/${encodeURIComponent(chatId)}/evidence/${encodeURIComponent(dir)}/${encodeURIComponent(file)}`;
const shotIssues = (x) => [x.failed && L("quality.could_not_open_e", { e: x.failed }), x.status >= 400 && `HTTP ${x.status}`,
  x.errors?.length && L(x.errors.length === 1 ? "quality.1_javascript_error" : "quality.n_javascript_errors", { n: x.errors.length }), x.overflow && L("quality.horizontal_scroll"),
  x.pct != null && x.max != null && x.pct > x.max && L("quality.p_off_design", { p: x.pct }),
  x.review?.issues?.some((r) => r.severity === "alta") && L("common.reviewer_sees_clear_differences")].filter(Boolean);
const shotLabel = (x) => `${x.page} · ${x.vp} px${x.scheme === "dark" ? " · " + L("common.dark") : ""}`;
function shotStrip(c, it) {
  const box = el("div", "qshots");
  it.shots.forEach((x, i) => {
    x.max = it.maxDiff;
    const b = el("button", "qshot" + (shotIssues(x).length ? " bad" : "")); b.type = "button";
    b.title = [shotLabel(x), ...shotIssues(x)].join("\n");
    if (x.file) { const img = el("img"); img.loading = "lazy"; img.alt = shotLabel(x); img.src = shotUrl(c.id, it.dir, x.file); b.append(img); }
    else b.append(oct("x-circle-fill"));
    b.append(el("span", "qcap", `${x.vp}${x.scheme === "dark" ? " ◐" : ""}${new Set(it.shots.map((s) => s.page)).size > 1 ? " " + x.page : ""}${x.pct != null ? ` · ${x.pct}%` : ""}`));
    b.onclick = () => openShots(c.id, it, i);
    box.append(b);
  });
  return box;
}
let shotView = null; // { chatId, it, i, mode }
// Modes: a design frame is seen next to its design, over it (a slider uncovers one or the other) or as a diff;
// any shot can be set beside the same one from the previous check.
const SHOT_MODES = { side: L("quality.side_side"), swipe: L("quality.overlay"), diff: L("common.differences"), one: L("quality.screenshot"), prev: L("quality.compare_previous_one") };
function openShots(chatId, it, i) {
  shotView = { chatId, it, i, mode: shotView?.mode || "side" };
  renderShot();
  if (!$("#shotDlg").open) $("#shotDlg").showModal();
}
function renderShot() {
  const { chatId, it, i } = shotView, x = it.shots[i];
  x.max = it.maxDiff;
  const before = it.prev?.shots?.find((p) => p.page === x.page && p.vp === x.vp && p.scheme === x.scheme && p.file);
  const modes = [...(x.ref && x.file ? ["side", "swipe", "diff"] : ["one"]), ...(before ? ["prev"] : [])];
  if (!modes.includes(shotView.mode)) shotView.mode = modes[0];
  const mode = shotView.mode;
  $("#shotTitle").textContent = `${it.name} · ${shotLabel(x)}`;
  $("#shotPos").textContent = `${i + 1} / ${it.shots.length}`;
  const issues = shotIssues(x);
  const info = $("#shotInfo"); info.replaceChildren();
  if (x.pct != null) info.append(el("span", "tag" + (x.pct > it.maxDiff ? " heavy" : ""), L("quality.p_pixels_differ_max_m", { p: x.pct, m: it.maxDiff })));
  if (x.size && (x.size.design[1] !== x.size.app[1])) info.append(el("span", "tag", L("quality.height_design_px_page_b", { a: x.size.design[1], b: x.size.app[1] })));
  for (const t of issues.filter((t) => !/% /.test(t))) info.append(el("span", "tag heavy", t));
  if (!issues.length && x.pct == null) info.append(el("span", "tag", L("quality.no_problems_found")));
  for (const e of x.errors || []) info.append(el("code", "qerr", e));
  if (x.review?.issues?.length) {
    const ul = el("ul", "qrev");
    for (const r of x.review.issues) { const li = el("li", "sev-" + r.severity); li.append(el("b", null, r.where || "—"), document.createTextNode(" " + r.what)); ul.append(li); }
    info.append(ul);
  } else if (x.review?.error) info.append(el("span", "tag", L("quality.reviewer_failed_e", { e: x.review.error })));
  else if (x.review) info.append(el("span", "tag", L("quality.reviewer_sees_no_differences")));
  const seg = $("#shotModes"); seg.replaceChildren(); seg.hidden = modes.length < 2;
  for (const m of modes) {
    const b = el("button", "jscope", SHOT_MODES[m]); b.type = "button"; b.setAttribute("aria-pressed", String(m === mode));
    b.onclick = () => { shotView.mode = m; renderShot(); };
    seg.append(b);
  }
  const src = (dir, file) => shotUrl(chatId, dir, file);
  const pane = (label, dir, file) => {
    const f = el("figure", "shotfig"); f.append(el("figcaption", null, label));
    if (file) { const img = el("img"); img.src = src(dir, file); img.alt = label; f.append(img); } else f.append(el("div", "jnote", L("quality.no_screenshot_page_could_not")));
    return f;
  };
  const withIssues = (label, shot) => [label, ...shotIssues(shot)].join(" · ");
  const body = $("#shotBody");
  body.className = "shotbody" + (mode === "side" || mode === "prev" ? " two" : "");
  if (mode === "side") body.replaceChildren(pane(x.source === "figma" ? L("quality.design_figma") : L("common.design"), it.dir, x.ref), pane(L("common.page"), it.dir, x.file));
  else if (mode === "diff") body.replaceChildren(pane(L("quality.color_what_differs_design"), it.dir, x.diff));
  else if (mode === "swipe") {
    const f = el("figure", "shotfig");
    const cap = el("figcaption"); f.append(cap);
    const wrap = el("div", "swipe");
    const a = el("img"); a.src = src(it.dir, x.ref); a.alt = L("common.design");
    const b = el("img", "top"); b.src = src(it.dir, x.file); b.alt = L("common.page");
    const r = el("input"); r.type = "range"; r.min = 0; r.max = 100; r.value = shotView.swipe ?? 50; r.setAttribute("aria-label", L("quality.how_much_page_shows_over"));
    const set = () => { shotView.swipe = +r.value; b.style.clipPath = `inset(0 ${100 - r.value}% 0 0)`; cap.textContent = L("quality.page_left_line_design_right", { v: r.value }); wrap.style.setProperty("--x", r.value + "%"); };
    r.oninput = set; set();
    wrap.append(a, b); f.append(r, wrap);
    body.replaceChildren(f);
  } else if (mode === "prev") body.replaceChildren(pane(withIssues(L("quality.previous_check"), before), it.prev.dir, before.file), pane(withIssues(L("quality.now"), x), it.dir, x.file));
  else body.replaceChildren(pane(shotLabel(x), it.dir, x.file));
  $("#shotPrev").disabled = i === 0; $("#shotNext").disabled = i === it.shots.length - 1;
}
$("#shotPrev").onclick = () => { if (shotView.i > 0) { shotView.i--; renderShot(); } };
$("#shotNext").onclick = () => { if (shotView.i < shotView.it.shots.length - 1) { shotView.i++; renderShot(); } };
$("#shotDlg").addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") { e.preventDefault(); $("#shotPrev").click(); }
  else if (e.key === "ArrowRight") { e.preventDefault(); $("#shotNext").click(); }
});
