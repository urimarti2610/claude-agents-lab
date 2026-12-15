#!/usr/bin/env node
// A stand-in for Claude Code: speaks enough of its stream-json protocol for the SDK, and does what the message says.
//   "permission": asks to run a command and reports the answer    "question": asks the person
//   "run: <command>": what the panel's PreToolUse hooks say about running it
//   "slow": works until it is interrupted                          "crash": dies
const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const uuid = () => require("node:crypto").randomUUID();
const session_id = uuid();
let queue = [], busy = false, asked = new Map(), interrupt = null, hooks = {}, n = 0, started = false;
const say = (text) => out({ type: "assistant", uuid: uuid(), session_id, parent_tool_use_id: null, message: { id: "m" + ++n, role: "assistant", content: [{ type: "text", text }] } });
const end = (over) => out({ type: "result", subtype: "success", is_error: false, duration_ms: 5, num_turns: 1, result: "", total_cost_usd: 0, usage: {}, modelUsage: {}, uuid: uuid(), session_id, ...over });
const ask = (tool_name, input) => new Promise((resolve) => {
  const request_id = uuid();
  asked.set(request_id, resolve);
  out({ type: "control_request", request_id, request: { subtype: "can_use_tool", tool_name, input, tool_use_id: "t" + ++n, permission_suggestions: [{ type: "addRules", rules: [{ toolName: tool_name }], behavior: "allow", destination: "session" }] } });
});
async function turn() {
  if (busy || !queue.length) return;
  busy = true;
  if (!started) { started = true; out({ type: "system", subtype: "init", session_id, model: "fake", tools: [], mcp_servers: [], cwd: process.cwd(), uuid: uuid() }); }
  const m = queue.shift(), text = typeof m.message.content === "string" ? m.message.content : m.message.content.at(-1).text;
  out({ ...m, isReplay: true, session_id });
  if (text === "crash") process.exit(3);
  if (text === "permission") { const r = await ask("Bash", { command: "rm -rf build" }); say(`answer: ${JSON.stringify(r)}`); end(); }
  else if (text === "question") { const r = await ask("AskUserQuestion", { questions: [{ question: "Which?", options: [] }] }); say(`answer: ${JSON.stringify(r.updatedInput.answers)}`); end(); }
  else if (text.startsWith("run: ")) {
    const request_id = uuid(), callback_id = hooks.PreToolUse?.[0]?.hookCallbackIds?.[0];
    const r = await new Promise((resolve) => { asked.set(request_id, resolve); out({ type: "control_request", request_id, request: { subtype: "hook_callback", callback_id, tool_use_id: "t" + ++n,
      input: { hook_event_name: "PreToolUse", session_id, cwd: process.cwd(), tool_name: "Bash", tool_input: { command: text.slice(5) }, tool_use_id: "t" + n } } }); });
    say(`hook: ${JSON.stringify(r)}`); end();
  }
  else if (text === "slow") { say("working"); await new Promise((r) => (interrupt = r)); end({ subtype: "error_during_execution", is_error: true }); }
  else { say("echo: " + text); end(); }
  busy = false; interrupt = null;
  turn();
}
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "user") { queue.push(m); turn(); }
  if (m.type === "control_response") { asked.get(m.response.request_id)?.(m.response.response); asked.delete(m.response.request_id); }
  if (m.type === "control_request") {
    if (m.request.subtype === "initialize") hooks = m.request.hooks || {};
    const cancelled = m.request.subtype === "interrupt" && (m.request.cancel_queued || m.request.cancelQueued) ? queue.splice(0).map((x) => x.uuid) : [];
    const gone = m.request.subtype === "cancel_async_message" ? queue.findIndex((x) => x.uuid === m.request.message_uuid) : -1;
    if (gone >= 0) queue.splice(gone, 1);
    out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: { commands: [], models: [], agents: [], account: {}, output_style: "default", available_output_styles: [], cancelled, still_queued: [] } } });
    if (m.request.subtype === "interrupt") interrupt?.();
  }
}).on("close", () => process.exit(0));
