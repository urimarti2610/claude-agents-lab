// ---------- the team's diary, read as a conversation: by day, newest first, without repeating the face of who goes on talking ----------
const CR_DIARY_MAX = 60;
// [{ day, list: [{ t, role, text, same }] }]: `same` when the line above, that same day, is of the same role.
function crDays(diary) {
  const days = [];
  for (const d of diary.slice(-CR_DIARY_MAX).reverse()) {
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
  const box = el("section", "cr-diary"); box.append(el("h3", null, L("crew.diary")));
  if (!c.diary.length) box.append(el("p", "muted", L("crew.diary_empty")));
  for (const { day, list } of crDays(c.diary)) {
    const ul = el("ul");
    for (const d of list) {
      const li = el("li", d.same ? "same" : null);
      if (!d.same) li.append(d.role === "you" ? oct("person") : crFace(d.role));
      li.append(el("b", null, L(CR_ROLE[d.role])), el("span", null, d.text), timeEl(d.t, hhmm(d.t))); ul.append(li);
    }
    box.append(el("h4", null, crDayName(day)), ul);
  }
  return box;
}
