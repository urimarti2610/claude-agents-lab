// ---------- a project open: the strip with all of them and its head (package B) ----------
function renderStrip(box) {
  if (box.childElementCount) return; // it doesn't change yet
  box.className = "pgbar";
  const all = el("button", "btn sm", L("proyecto.all")); all.type = "button"; all.onclick = () => goPage(HOME_PAGE[state.role] || "camino");
  box.append(all);
}
function renderProjectHead(box) {
  const wait = state.chats.filter((c) => c.status === "waiting").length;
  box.className = "pgbar";
  box.replaceChildren(el("b", null, pageNow.project), el("span", "muted", wait ? L("proyecto.waiting_n", { n: wait }) : L("proyecto.nobody_waiting")));
}
