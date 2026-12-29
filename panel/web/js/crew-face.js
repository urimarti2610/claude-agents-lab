// ---------- the character of each role of the team: the little Claude of the top bar with the role's colour and accessory (DESIGN.md, "Characters") ----------
// Constant markup, without ids: the same face can be on the page many times.
const CR_ACC = {
  pm: `<path d="M11 3.2V1" stroke="var(--mc)" stroke-width="1.6"/><circle cx="11" cy="-1.8" r="2.7" fill="#E9C46A"/><path d="M9.9.6h2.2v1H9.9z" fill="#6E8CA0"/>`, // light bulb
  em: `<path d="M5 4C5 .4 7.4-1.2 11-1.2S17 .4 17 4Z" fill="#F4A261"/><rect x="14.5" y="2.6" width="7" height="1.7" rx=".85" fill="#E76F51"/>`, // cap
  dev: `<path d="M3.8 6.5C3.8-1.2 18.2-1.2 18.2 6.5" fill="none" stroke="#6E8CA0" stroke-width="1.7"/><rect x="1.9" y="5" width="3.4" height="5" rx="1.6" fill="#E76F51"/><rect x="18" y="5" width="2.4" height="5" rx="1.2" fill="#E76F51"/>`, // headphones
  qa: `<g fill="#fff" stroke="#1f2328" stroke-width=".9"><circle cx="12.4" cy="7.7" r="2.5"/><circle cx="17" cy="7.7" r="2.5"/></g>`, // glasses
};
const CR_MUG = `<path d="M24.5 8.6h1.2a1.3 1.3 0 0 1 0 2.8h-1.2" fill="none" stroke="#E76F51"/><rect x="20.5" y="7.6" width="4.2" height="5" rx="1" fill="#E76F51"/><path class="steam" d="M22 6.2c-.8-1 .8-1.6 0-2.8M23.8 6.2c-.8-1 .8-1.6 0-2.8" fill="none" stroke="var(--fg-muted)" stroke-width=".8" stroke-linecap="round"/>`;
const crSvgG = (cls, markup) => { const g = document.createElementNS(SVGNS, "g"); g.setAttribute("class", cls); g.innerHTML = markup; return g; };
// pose: "work", "wait" (nothing to do now), "rest" (with a mug) or "sleep" (the room of a paused team). It only moves inside a .moving (crew-office.js): in lists, never.
// Only a drawing: the role's name always goes next to it as text.
function crFace(role, pose = "wait") {
  const s = mascotTpl.content.querySelector("svg").cloneNode(true), bob = s.querySelector(".bob"), eyes = s.querySelector(".eyes"), acc = crSvgG("hat", CR_ACC[role]);
  s.querySelectorAll(".acc, .bub").forEach((n) => n.remove());
  if (role === "qa") { eyes.before(acc); [11.4, 16].forEach((x, i) => eyes.children[i].setAttribute("x", x)); } else bob.append(acc); // the eyes look through the glasses
  crPosed(s, role, pose); s.setAttribute("viewBox", "-1 -5 24 24"); s.setAttribute("aria-hidden", "true");
  return s;
}
// Puts one that is already drawn in a pose: its class and what it holds. The rest of it stays as it is.
function crPosed(who, role, pose) {
  who.setAttribute("class", `cr-face r-${role} p-${pose}`); who.querySelectorAll(".mug, .zz").forEach((n) => n.remove());
  if (pose === "rest") who.querySelector(".life").append(crSvgG("mug", CR_MUG));
  if (pose === "sleep") who.querySelector(".life").append(crSvgG("zz", `<text x="11" y="-5">z</text>`));
}
// What a role is doing, from the team: a stopped job is not work, and while there are no credits, or in a pause, it rests.
const crPose = (c, role) => (c.on && c.jobs.some((j) => j.role === role && !j.halted) ? "work" : !c.on || c.wait ? "rest" : "wait");
