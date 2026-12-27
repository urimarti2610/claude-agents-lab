// ---------- Scheduled jobs (⋯ in the top bar, in a dialog) ----------
// What this computer runs on its own (systemd timers, cron, at): where it comes from, what it does, and removing it.
let schedBusy = false;
async function loadSchedules() {
  if (schedBusy) return;
  schedBusy = true; $("#schedRefresh").classList.add("busy");
  try { renderSchedules((await api("/api/schedules")).schedules); }
  catch (e) { $("#schedList").replaceChildren(el("div", "jnote", e.message)); }
  finally { schedBusy = false; $("#schedRefresh").classList.remove("busy"); }
}
function renderSchedules(list) {
  const box = $("#schedList"), open = box.querySelector("details")?.open;
  const mine = list.filter((s) => s.own), sys = list.filter((s) => !s.own);
  const rows = (l) => { const ul = el("ul", "ptlist"); ul.append(...l.map(schedRow)); return ul; };
  const out = [mine.length ? rows(mine) : el("div", "ptempty", L("schedules.none"))];
  if (sys.length) {
    const d = el("details", "scsys"); d.open = !!open;
    d.append(el("summary", "", L("schedules.system_n", { n: sys.length })), el("p", "", L("schedules.system_why")), rows(sys));
    out.push(d);
  }
  box.replaceChildren(...out);
}
// "in 58 min", "2 days ago", in the page's language.
function schedTime(ms) {
  const s = (ms - Date.now()) / 1000, a = Math.abs(s);
  const [n, unit] = a < 3600 ? [s / 60, "minute"] : a < 86400 ? [s / 3600, "hour"] : [s / 86400, "day"];
  return new Intl.RelativeTimeFormat(document.documentElement.lang, { numeric: "auto" }).format(Math.round(n), unit);
}
function schedRow(s) {
  const li = el("li", "scrow"), head = el("div", "schead"), name = el("span", "ptname");
  name.append(el("b", "", s.name), el("span", "pttag", s.source));
  if (s.failed) { const t = el("span", "pttag warn"); t.append(oct("alert"), L("schedules.failed")); t.title = L("schedules.failed_why"); name.append(t); }
  const line = (icon, text, title, mono) => { const d = el("div", "ptsub"); d.append(oct(icon), el("span", mono ? "mono" : "", text)); if (title) d.title = title; return d; };
  const when = [s.when, s.next && L("schedules.next", { t: schedTime(s.next) }), s.last && L("schedules.last", { t: schedTime(s.last) })].filter(Boolean).join(" · ");
  const from = [s.project, s.dir || s.file, s.created && L("schedules.created", { t: new Date(s.created).toLocaleDateString(document.documentElement.lang) })].filter(Boolean).join(" · ");
  const text = el("div", "scwhat", s.explained); text.hidden = !s.explained; text.setAttribute("aria-live", "polite");
  const ask = el("button", "btn sm", L("schedules.what")); ask.type = "button"; ask.title = L("schedules.what_title"); ask.hidden = !!s.explained;
  ask.onclick = async () => {
    ask.disabled = true; ask.textContent = L("schedules.asking");
    try { text.textContent = (await api("/api/schedules/explain", { id: s.id })).text; text.hidden = false; ask.hidden = true; }
    catch (e) { toast(e.message, "error"); ask.disabled = false; ask.textContent = L("schedules.what"); }
  };
  head.append(name, ask);
  if (s.own) {
    const del = armedButton(L("schedules.remove"), L("schedules.remove_sure"), () => removeSchedule(s), "btn sm danger");
    del.title = L("schedules.remove_title"); head.append(del);
  }
  li.append(head);
  if (s.desc) li.append(el("div", "scdesc", s.desc));
  li.append(line("clock", when, s.raw), line("file-directory", from, s.file));
  if (s.cmd && s.cmd !== s.name) li.append(line("terminal", s.cmd, s.cmd, true));
  li.append(text);
  return li;
}
async function removeSchedule(s) {
  try { const r = await api("/api/schedules/remove", { id: s.id }); toast(L("schedules.removed", { n: s.name, d: r.copy })); }
  catch (e) { toast(e.message, "error"); loadSchedules(); return false; }
  loadSchedules();
}
$("#schedRefresh").onclick = loadSchedules;
$("#schedBtn").onclick = () => { $("#schedDlg").showModal(); loadSchedules(); };
