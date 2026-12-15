// node --test: when a queued message counts as read. The shapes are the ones Claude Code 2.1.346 sends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readUuids } from "./queue.mjs";

test("a message read halfway through a turn is confirmed by its replay", () => {
  assert.deepEqual(readUuids({ type: "user", uuid: "m2", isReplay: true, parent_tool_use_id: null, message: { content: "hola" } }), ["m2"]);
});

test("the end of a turn confirms every message read in it, also when it failed", () => {
  assert.deepEqual(readUuids({ type: "result", subtype: "success", user_message_uuid: "m1", user_message_uuids: ["m1", "m2", "m3"] }), ["m1", "m2", "m3"]);
  assert.deepEqual(readUuids({ type: "result", subtype: "error_during_execution", user_message_uuid: "m1" }), ["m1"]);
});

test("the first reply of a turn confirms the messages that started it", () => {
  assert.deepEqual(readUuids({ type: "assistant", uuid: "a1", user_message_uuid: "m1" }), ["m1"]);
  assert.deepEqual(readUuids({ type: "assistant", uuid: "a1", user_message_uuid: "m2", user_message_uuids: ["m1", "m2"] }), ["m1", "m2"]);
});

test("nothing else confirms a message", () => {
  assert.deepEqual(readUuids({ type: "assistant", uuid: "a2" }), []);
  assert.deepEqual(readUuids({ type: "user", uuid: "r1", message: { content: [{ type: "tool_result" }] } }), []);
  assert.deepEqual(readUuids({ type: "user", uuid: "s1", isReplay: true, parent_tool_use_id: "t1" }), []);
  assert.deepEqual(readUuids({ type: "system", subtype: "init", user_message_uuids: ["m1"] }), []);
});
