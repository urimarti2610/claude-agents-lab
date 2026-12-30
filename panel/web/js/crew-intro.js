// ---------- a project without a team: who would be in it, and what to know before Play (DESIGN.md, "Layout") ----------
// Nobody works here yet, so nothing on it may look like work.
const CR_INTRO = [["pm", "crew.intro_pm"], ["em", "crew.intro_em"], ["dev", "crew.intro_dev"], ["qa", "crew.intro_qa"]]; // the role and what it does
const CR_FACTS = [["git-pull-request", "crew.fact_pr", "crew.fact_pr_more"], ["hourglass", "crew.fact_limits", "crew.fact_limits_more"], ["pause", "crew.fact_pause", "crew.fact_pause_more"]];

function crIntro() {
  const box = el("section", "cr-intro"), text = el("div", "cr-intro-text"), roles = el("ul", "cr-intro-roles"), facts = el("ul", "cr-intro-facts"), go = el("div", "cr-intro-go");
  for (const [role, does] of CR_INTRO) { const li = el("li"), d = el("div"); d.append(el("b", null, L(CR_ROLE[role])), el("p", null, L(does))); li.append(crFace(role), d); roles.append(li); }
  for (const [icon, fact, more] of CR_FACTS) { const li = el("li"), d = el("div"); d.append(el("b", null, L(fact)), el("p", null, L(more))); li.append(oct(icon), d); facts.append(li); }
  go.append(crButton("cr-play", "play", L("crew.play"), () => crView("ask"), "primary cr-play"), el("p", null, L("crew.intro_play")));
  text.append(el("h2", null, L("crew.intro_title")), el("p", "cr-intro-lead", L("crew.intro")), roles, go);
  box.append(text, facts); return box;
}
