// The quality check, stuck to the top of the message box like the subagents: gold while it runs, then green or
// red. The result stays until closed, but only for a check seen running here (an old task opens without it).
const qualWatched = new Set(), qualClosed = new Set(); // "chat id:check start"
const QD_SHOWN = new Set(["running", "queued", "pass", "fail", "stopped"]);
function renderQualityDock() {
  const dock = $("#qualDock"), q = current?.quality, key = q && `${current.id}:${q.at}`;
  if (q?.running) qualWatched.add(key);
  const items = (q?.items || []).filter((i) => i.kind !== "manual" && QD_SHOWN.has(i.state));
  dock.hidden = !items.length || current.archived || !qualWatched.has(key) || qualClosed.has(key);
  if (dock.hidden) return dock.replaceChildren();
  const t = qualityTally(q), stopped = !q.running && !t.fail && items.some((i) => i.state === "stopped");
  const cls = q.running ? "running" : t.fail ? "fail" : stopped ? "stopped" : "pass";
  dock.className = cls;
  const head = el("button", "qdhead"); head.type = "button"; head.title = L("quality.dock_see_details"); head.onclick = showQuality;
  head.append(oct(q.running ? "sync" : t.fail ? "x-circle-fill" : stopped ? "stop" : "check-circle-fill", q.running ? "spin" : ""),
    el("span", null, q.running ? L("quality.dock_running") : t.fail ? L(t.fail === 1 ? "quality.dock_failed_1" : "quality.dock_failed_n", { n: t.fail })
      : stopped ? L("quality.dock_stopped") : L("quality.dock_passed")),
    el("span", "num", `${t.pass}/${items.length}`));
  if (q.running) { const tm = el("time", null, dur(Date.now() - q.at)); tm.dataset.start = q.at; head.append(tm); }
  const act = el("button", "iconbtn sm"); act.type = "button";
  if (q.running) {
    act.title = L("quality.stop_check"); act.append(oct("stop"));
    act.onclick = () => { act.disabled = true; qualPost("stop").catch((e) => { act.disabled = false; toast(e.message, "error"); }); };
  } else {
    act.title = L("common.close"); act.append(oct("x"));
    act.onclick = () => { qualClosed.add(key); renderQualityDock(); };
  }
  act.setAttribute("aria-label", act.title);
  const top = el("div", "qdtop"); top.append(head, act);
  // Running: every standard and how it is going. Finished: only the failing ones (green needs nothing more).
  const show = q.running ? items : items.filter((i) => i.state === "fail");
  const list = el("div", "qdlist");
  for (const it of show) {
    const chip = el("span", "qdi " + it.state);
    chip.append(oct(Q_ICON[it.state] || "circle", it.state === "running" ? "spin" : ""), el("span", null, it.name));
    chip.title = `${it.name} · ${Q_STATE[it.state] || it.state}${it.ms != null && it.state !== "running" ? " · " + fmtSecs(it.ms) : ""}`;
    list.append(chip);
  }
  dock.replaceChildren(top, ...(show.length ? [list] : []));
}
