import "../testing/home.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { quickest } = await import("../claude-info.mjs");

test("the quickest model is the last one Claude Code offers by alias, not an older pinned version", () => {
  const m = (value, resolvedModel) => ({ value, resolvedModel });
  const list = [m("default", "claude-opus-5-6"), m("opus", "claude-opus-5-6"), m("claude-opus-5-5", "claude-opus-5-5"), m("fable", "claude-fable-5-2"),
    m("sonnet", "claude-sonnet-5-6"), m("haiku", "claude-haiku-5-5"), m("claude-sonnet-5", "claude-sonnet-5"), m("claude-opus-4-6", "claude-opus-4-6")];
  assert.equal(quickest(list), "haiku");
  assert.equal(quickest([m("default", "claude-x-1")]), undefined);
  assert.equal(quickest([]), undefined);
});
