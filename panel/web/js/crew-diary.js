// ---------- the team's diary, read as a conversation: by day, newest first, without repeating the face of who goes on talking ----------
const CR_DIARY_MAX = 60, CR_DIARY_NEW = 8; // the ones there are, and the ones it shows until you ask for the rest
// [{ day, list: [{ t, role, text, same }] }]: `same` when the line above, that same day, is of the same role.
function crDays(diary, max = CR_DIARY_MAX) {
  const days = [];
  for (const d of diary.slice(-max).reverse()) {
    const day = new Date(d.t).setHours(0, 0, 0, 0);
    if (days.at(-1)?.day !== day) days.push({ day, list: [] });
    const { list } = days.at(-1); list.push({ ...d, same: list.at(-1)?.role === d.role });
  }
  return days;
}
function crDayName(day) {
  const now = new Date(), d = new Date(day), ago = Math.round((now.setHours(0, 0, 0, 0) - day) / 864e5); // rounded: a day of the clock change has 23 or 25 hours
  const name = ago === 0 ? L("common.today") : ago === 1 ? L("project_tab.yesterday") : new Intl.DateTimeFormat(LANG, { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() !== now.getFullYear() && { year: "numeric" }) }).format(d);
  return name[0].toUpperCase() + name.slice(1);
}
function crDiary(c) {
  const open = crOpen.has("diary"); let n = 0;
  const box = el("section", "cr-diary"); box.append(el("h3", null, L("crew.diary")));
  if (!c.diary.length) box.append(el("p", "muted", L("crew.diary_empty")));
  for (const { day, list } of crDays(c.diary, open ? CR_DIARY_MAX : CR_DIARY_NEW)) {
    const ul = el("ul");
    for (const d of list) {
      const li = el("li", d.same ? "same" : null);
      if (!d.same) li.append(d.role === "you" ? oct("person") : crFace(d.role));
      li.append(el("b", null, L(CR_ROLE[d.role])), el("span", null, d.text), timeEl(d.t, hhmm(d.t))); ul.append(li);
      if (n++ === CR_DIARY_NEW) { li.tabIndex = -1; li.dataset.k = "d:rest"; } // where the focus goes when the button is gone
    }
    box.append(el("h4", null, crDayName(day)), ul);
  }
  if (!open && c.diary.length > CR_DIARY_NEW) box.append(pjButton("d:more", "btn sm", [L("crew.diary_more")], () => { crOpen.add("diary"); crPaint(); $("#crDiary [data-k='d:rest']").focus({ preventScroll: true }); }));
  return box;
}
