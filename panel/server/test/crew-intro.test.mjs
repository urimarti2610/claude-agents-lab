// The team's presentation (web/js/crew-intro.js): the four roles, what is promised before Play, and that Play only asks.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { DEFAULTS, forbidden, prStep, settingsOf } from "../../crew.mjs";

const read = (f) => fs.readFileSync(new URL("../../" + f, import.meta.url), "utf8"), web = (f) => read("web/" + f);
const src = web("js/crew-intro.js"), texts = Object.fromEntries(["es", "en"].map((l) => [l, JSON.parse(read(`i18n/${l}/page.json`)).crew]));

// Just enough of a page to build it and look at what comes out.
function build() {
  const node = (tag, cls, text) => ({ tag, cls, text, kids: [], attrs: {}, style: { setProperty() {} }, append(...x) { this.kids.push(...x); }, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, get childNodes() { return this.kids; } });
  const seen = { views: [], poses: [], keys: [], buttons: [] };
  const env = {
    el: node, oct: (icon) => node("oct", icon),
    L: (k) => { seen.keys.push(k); return k; }, CR_ROLE: { pm: "crew.pm", em: "crew.em", dev: "crew.dev", qa: "crew.qa" },
    crFace: (role, pose = "wait") => { seen.poses.push([role, pose]); return node("svg", role); },
    crButton: (k, icon, text, fn, cls) => { const b = { k, fn, cls }; seen.buttons.push(b); return node("button", cls); }, crView: (v) => seen.views.push(v),
  };
  const box = new Function(...Object.keys(env), src + "return crIntro();")(...Object.values(env));
  return { box, seen };
}

test("the four roles are there, each with its face, waiting: nothing looks like work", () => {
  const { box, seen } = build();
  assert.deepEqual(seen.poses.map(([r]) => r), ["pm", "em", "dev", "qa"]);
  assert.ok(seen.poses.every(([, pose]) => pose === "wait"));
  assert.deepEqual(box.kids.map((k) => k.cls), ["cr-intro-text", "cr-intro-facts"]); // and nothing else beside
  for (const r of ["pm", "em", "dev", "qa"]) assert.ok(seen.keys.includes("crew.intro_" + r));
  for (const k of seen.keys) for (const l of ["es", "en"]) assert.ok(texts[l][k.slice(5)], `${l}: ${k}`);
});
test("Play is the only button, and it opens the questions without starting anything", () => {
  const { seen } = build();
  assert.deepEqual(seen.buttons.map((b) => b.k), ["cr-play"]);
  assert.match(seen.buttons[0].cls, /\bprimary\b/);
  assert.deepEqual(seen.views, []);
  seen.buttons[0].fn();
  assert.deepEqual(seen.views, ["ask"]);
  assert.doesNotMatch(src, /crAct|api\(/);
});
test("what it promises is what the team does by default", () => {
  const s = settingsOf({}), form = web("js/crew.js");
  assert.ok(forbidden("git push origin main"));
  const pr = { state: "OPEN", baseRefName: "main", mergeable: "MERGEABLE", headRefOid: "a", statusCheckRollup: [] }, story = { state: "merge", qaSha: "a", since: 0 };
  assert.deepEqual(prStep(story, pr, { merge: false, base: "main", now: 1e6 }), { hold: "yours" }); // "or you"
  assert.equal(s.deploy, false); // "if you allow it"
  assert.equal(DEFAULTS.weekMax, DEFAULTS.fiveMax);
  for (const l of ["es", "en"]) assert.equal(Number(texts[l].fact_limits_more.match(/(\d+)\s?%/)[1]), DEFAULTS.fiveMax);
  for (const k of ["weekMax", "fiveMax"]) assert.ok(form.includes(`c?.${k} ?? ${DEFAULTS[k]}`)); // the form starts from the same number
});
