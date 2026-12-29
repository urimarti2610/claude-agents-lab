// The team's characters (web/js/crew-face.js) and its diary as a conversation (web/js/crew-diary.js).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const web = (f) => fs.readFileSync(new URL("../../web/" + f, import.meta.url), "utf8");
const face = web("js/crew-face.js"), diary = web("js/crew-diary.js"), css = web("css/crew-face.css"), tpl = web("html/topbar.html").match(/<template id="mascotTpl">.*?<\/template>/s)[0];
const { CR_ACC, CR_MUG, crPose } = new Function(face + "return { CR_ACC, CR_MUG, crPose };")();
const crDays = new Function(diary + "return crDays;")();
const at = (day, h) => new Date(2026, 11, day, h).getTime();

test("each role has its own accessory and its own colour", () => {
  const roles = ["pm", "em", "dev", "qa"];
  assert.deepEqual(Object.keys(CR_ACC), roles);
  assert.equal(new Set(Object.values(CR_ACC)).size, 4);
  assert.equal(new Set(roles.map((r) => css.match(new RegExp(`\\.r-${r} \\{ --mc: (#\\w+)`))[1])).size, 4);
});
test("the drawing has no ids, so it can be many times on the page, and the template keeps the parts it uses", () => {
  for (const markup of [tpl.replace('id="mascotTpl"', ""), CR_MUG, ...Object.values(CR_ACC)]) assert.doesNotMatch(markup, /\sid=|url\(#|href=/);
  for (const part of ["life", "bob", "eyes", "legs"]) assert.match(tpl, new RegExp(`class="${part}"`));
  assert.equal(tpl.match(/class="bodyc"/g).length, 3); // the body and its two arms, by their order
});
test("a role works, waits or rests", () => {
  const jobs = [{ role: "dev" }, { role: "qa", halted: true }];
  assert.equal(crPose({ on: true, jobs }, "dev"), "work");
  assert.equal(crPose({ on: true, jobs }, "qa"), "wait");
  assert.equal(crPose({ on: true, wait: { why: "five" }, jobs }, "qa"), "rest");
  assert.equal(crPose({ on: false, jobs }, "dev"), "rest");
});
test("the diary goes by day, newest first, and says who goes on talking", () => {
  const days = crDays([{ t: at(1, 9), role: "pm" }, { t: at(1, 10), role: "dev" }, { t: at(2, 8), role: "dev" }, { t: at(2, 9), role: "dev" }, { t: at(2, 10), role: "you" }]);
  assert.deepEqual(days.map((d) => d.day), [at(2, 0), at(1, 0)]);
  // A new day shows the face again, though the line above was of the same role.
  assert.deepEqual(days.map((d) => d.list.map((x) => [x.role, x.same])), [[["you", false], ["dev", false], ["dev", true]], [["dev", false], ["pm", false]]]);
});
test("the diary shows the last 60 lines", () => {
  const list = crDays(Array.from({ length: 80 }, (_, i) => ({ t: at(1, 0) + i * 1000, role: "pm", text: String(i) }))).flatMap((d) => d.list);
  assert.deepEqual([list.length, list[0].text, list.at(-1).text], [60, "79", "20"]);
});
