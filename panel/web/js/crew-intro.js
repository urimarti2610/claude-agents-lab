// ---------- a project without a team: who would be in it, and what to know before Play (DESIGN.md, "Room") ----------
// The room of crew-office.js with its four characters and no desks: nobody works here yet, so nothing on it may look like work.
const CR_INTRO = [["pm", "pm", "crew.intro_pm"], ["em", "em", "crew.intro_em"], ["dev", "dev1", "crew.intro_dev"], ["qa", "qa", "crew.intro_qa"]]; // the role, its place in the room and what it does
const CR_FACTS = [["git-pull-request", "crew.fact_pr", "crew.fact_pr_more"], ["hourglass", "crew.fact_limits", "crew.fact_limits_more"], ["pause", "crew.fact_pause", "crew.fact_pause_more"]];

function crIntroRoom(hue) {
  const box = el("div", "of-office full"), room = el("div", "of-room"), svg = document.createElementNS(SVGNS, "svg");
  box.style.setProperty("--td-hue", hue); box.setAttribute("aria-hidden", "true"); // the list next to it says it all
  svg.setAttribute("viewBox", "-400 -160 800 560"); svg.append(crSvgG("", ofShell(false) + ofPlant(1.4, 1.4))); room.append(svg);
  for (const [role, place] of [...CR_INTRO].sort(([, a], [, b]) => OF_CELL[a][0] + OF_CELL[a][1] - OF_CELL[b][0] - OF_CELL[b][1])) {
    const [a, b] = ofAt(...OF_CELL[place]), face = crFace(role, "wait"), who = crSvgG(face.getAttribute("class"), ""), seat = el("div", "of-seat"), tag = el("span", "of-tag");
    who.append(...face.childNodes); who.setAttribute("transform", `translate(${a - 26.4} ${b - 45}) scale(2.4)`);
    svg.append(crSvgG("", `<ellipse class="of-shadow" cx="${a}" cy="${b + 1}" rx="22" ry="8"/>`), who);
    seat.style.left = ((a + 400) / 8).toFixed(2) + "%"; seat.style.top = ((b + 160) / 5.6).toFixed(2) + "%";
    tag.append(el("b", null, OF_NAME[role])); seat.append(tag); room.append(seat);
  }
  box.append(room); return box;
}
function crIntro() {
  const box = el("section", "cr-intro"), text = el("div", "cr-intro-text"), roles = el("ul", "cr-intro-roles"), facts = el("ul", "cr-intro-facts"), go = el("div", "cr-intro-go");
  for (const [role, , does] of CR_INTRO) { const li = el("li"), d = el("div"); d.append(el("b", null, L(CR_ROLE[role])), el("p", null, L(does))); li.append(crFace(role), d); roles.append(li); }
  for (const [icon, fact, more] of CR_FACTS) { const li = el("li"), d = el("div"); d.append(el("b", null, L(fact)), el("p", null, L(more))); li.append(oct(icon), d); facts.append(li); }
  go.append(crButton("cr-play", "play", L("crew.play"), () => crView("ask"), "primary cr-play"), el("p", null, L("crew.intro_play")));
  text.append(el("h2", null, L("crew.intro_title")), el("p", "cr-intro-lead", L("crew.intro")), roles, go);
  box.append(text, crIntroRoom(projectHue(crNow.project)), facts); return box;
}
