// ---------- the top bar: home, what people want of you, and the ⋯ menu with everything else ----------
// The logo: the page with every project, from anywhere. The one you leave opens again where it was.
function goHome() {
  cmPick("");
  if (pageNow.name !== "camino") goPage("camino"); else renderCamino();
  $("#pageCamino").scrollTop = 0;
}
$("#homeBtn").onclick = goHome;

// Comments and reviews share a button: its count is both.
function paintNotices() {
  const of = (cnt) => (cnt.hidden || cnt.closest("button").hidden ? 0 : parseInt(cnt.textContent, 10) || 0);
  const n = of($("#cntCmt")) + of($("#cntRev")), c = $("#cntNotices"), s = $("#noticeMenu > summary");
  c.hidden = !n; c.textContent = n > 99 ? "99+" : String(n);
  s.title = n ? L("topbar.notices_n", { n }) : L("topbar.notices"); s.setAttribute("aria-label", s.title);
}

// Jira's button lives in ⋯, and comes out to the bar while Jira answers for none of the projects.
function paintJiraBtn() {
  const linked = cmLinked(), down = linked.length > 0 && linked.every((p) => cm.errors.get(p)), b = $("#jiraBtn");
  if (b.classList.contains("down") === down) return;
  b.className = down ? "btn sm down" : "";
  if (down) $("#noticeMenu").before(b); else $("#notifBtn").before(b);
  setJiraLabel();
}
function setJiraLabel() {
  const st = jiraStatus, down = $("#jiraBtn").classList.contains("down");
  $("#jiraDot").classList.toggle("on", !!st.configured && !down);
  $("#jiraBtnLabel").textContent = down ? L("topbar.jira_down") : st.configured ? "Jira" : L("common.connect_jira");
  $("#jiraBtn").title = down ? cm.errors.get(cmLinked()[0]) || "" : st.configured ? L("jira.jira_connected_s", { s: st.site }) : L("common.connect_jira");
}

// In a narrow window the plan meters go into ⋯, which shows a dot when one is close to its limit.
const usageMq = matchMedia("(max-width: 760px)");
function placeUsage() {
  const u = $("#usage"), pop = $("#topMore .pop");
  if (usageMq.matches) pop.prepend(u); else $(".topTools").before(u);
  $(".topbar").classList.toggle("nousage", usageMq.matches);
  usageFlag();
}
function usageFlag() {
  const s = $("#topMore > summary"), inMenu = usageMq.matches;
  s.classList.toggle("crit", inMenu && !!$("#usage .bar.crit"));
  s.classList.toggle("warn", inMenu && !$("#usage .bar.crit") && !!$("#usage .bar.warn"));
}
usageMq.addEventListener("change", placeUsage);
placeUsage();

// These menus close after a pick, with Escape and with a click elsewhere. The focus goes to the menu's button first, so a
// dialog opened from it gives it back there and not to a button that is no longer in sight.
function autoMenu(m) {
  const close = () => { m.open = false; m.querySelector("summary").focus({ preventScroll: true }); };
  m.querySelector(".pop").addEventListener("click", (e) => { if (m.open && e.target.closest("button, a")) close(); }, true);
  m.addEventListener("keydown", (e) => { if (e.key === "Escape" && m.open) { e.preventDefault(); e.stopPropagation(); close(); } });
  m.classList.add("auto");
}
document.addEventListener("click", (e) => { for (const m of document.querySelectorAll("details.menu.auto[open]")) if (!m.contains(e.target)) m.open = false; });
for (const m of [$("#noticeMenu"), $("#topMore"), $("#cmMore"), $("#moreMenu")]) autoMenu(m);
