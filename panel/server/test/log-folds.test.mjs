// Plegado: which rows of the conversation come folded, and what you fold or unfold by hand.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../../web/js/log-folds.js", import.meta.url), "utf8");
const cut = src.slice(0, src.indexOf("function renderFoldOpts"));
const load = (kinds) => {
  const store = { panelFoldKinds: JSON.stringify(kinds), panelFoldQualSeen: "1" };
  return new Function("L", "localStorage", "expanded", cut + "; return { rowFolded, foldRow };")((k) => k, { getItem: (k) => store[k] ?? null, setItem() {} }, new Set());
};
const NAMES = { bash: "Bash", edit: "Edit", search: "Read", web: "WebFetch", mcp: "mcp__x__y", agent: "Agent" };

test("each kind comes folded only when it is ticked", () => {
  for (const [kind, name] of Object.entries(NAMES)) {
    assert.equal(load([kind]).rowFolded({ id: "1", name }), true, kind);
    assert.equal(load([]).rowFolded({ id: "1", name }), false, kind);
  }
});

test("what you fold or unfold by hand wins, and a big diff comes folded", () => {
  for (const kinds of [[], ["agent"]]) {
    const f = load(kinds), e = { id: "1", name: "Agent" };
    f.foldRow("1", true); assert.equal(f.rowFolded(e), true);
    f.foldRow("1", false); assert.equal(f.rowFolded(e), false);
  }
  const f = load([]), e = { id: "2", name: "Edit" };
  assert.equal(f.rowFolded(e, true), true);
  f.foldRow("2", false); assert.equal(f.rowFolded(e, true), false);
});

test("a row at work is not opened on its own", () => {
  assert.doesNotMatch(fs.readFileSync(new URL("../../web/js/log.js", import.meta.url), "utf8"), /body\.hidden = .*running/);
});
