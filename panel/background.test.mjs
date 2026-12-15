import { test } from "node:test";
import assert from "node:assert/strict";
import { isAgentEvent, settledStatus, stillRunning } from "./background.mjs";

const agent = { task_id: "a1", task_type: "local_agent" }, shell = { task_id: "b1", task_type: "local_bash" };

test("isAgentEvent: a background command is not a subagent, even when the event has no type", () => {
  assert.equal(isAgentEvent({ tool_use_id: "t1", task_type: "local_agent" }, {}), true);
  assert.equal(isAgentEvent({ tool_use_id: "t1", task_type: "local_bash" }, {}), false);
  assert.equal(isAgentEvent({ tool_use_id: "t1" }, {}), false);
  assert.equal(isAgentEvent({ tool_use_id: "t1" }, undefined), false);
  assert.equal(isAgentEvent({ tool_use_id: "t1" }, { t1: {} }), true);
  assert.equal(isAgentEvent({ tool_use_id: "t1", subagent_type: "Explore" }, {}), true);
  assert.equal(isAgentEvent({ task_type: "local_agent" }, {}), false);
});
test("stillRunning: a subagent whose end never came does not hold the task", () => {
  const lost = { t1: { status: "running", bg: true } };
  assert.deepEqual(stillRunning(lost, []), { agents: 0, procs: 0 });
  assert.equal(settledStatus(stillRunning(lost, []), null), "idle");
});
test("stillRunning: without a list, only subagents that may be in the background count", () => {
  assert.equal(stillRunning({ t1: { status: "running", bg: false } }, null).agents, 0);
  assert.equal(stillRunning({ t1: { status: "running", bg: true }, t2: { status: "running" }, t3: { status: "done" } }, null).agents, 2);
  assert.deepEqual(stillRunning(undefined, null), { agents: 0, procs: 0 });
});
test("stillRunning: what is in the list counts, except what is not activity", () => {
  assert.deepEqual(stillRunning({}, [agent, shell, { ...shell, ambient: true }]), { agents: 1, procs: 1 });
});
test("settledStatus: a permission asked from the background needs you", () => {
  assert.equal(settledStatus({ agents: 1, procs: 0 }, null), "working");
  assert.equal(settledStatus({ agents: 1, procs: 0 }, { id: "p" }), "waiting");
  assert.equal(settledStatus({ agents: 0, procs: 0 }, { id: "p" }), "idle");
});
