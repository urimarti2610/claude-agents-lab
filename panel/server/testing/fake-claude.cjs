#!/usr/bin/env node
// A stand-in for Claude Code: speaks enough of its stream-json protocol for the SDK, and does what the message says.
//   "permission": asks to run a command and reports the answer    "question": asks the person
//   "slow": works until it is interrupted                          "crash": dies
//   "stuck": works, and goes on after being interrupted
// FAKE_CLAUDE_ACTS (the demo): a JSON file with what to do for other messages, { "<message>": { act, say, questions } }.
// A key that ends in * is for every message that starts that way.
// `claude update` (the panel runs it before opening Claude): nothing new.
if (process.argv[2] === "update") { process.stdout.write("Claude Code is up to date\n"); process.exit(0); }
const readActs = () => process.env.FAKE_CLAUDE_ACTS ? JSON.parse(require("node:fs").readFileSync(process.env.FAKE_CLAUDE_ACTS, "utf8")) : {};
const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const uuid = () => require("node:crypto").randomUUID();
const session_id = uuid();
let queue = [], busy = false, asked = new Map(), interrupt = null, n = 0, started = false;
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
  const acts = readActs(), m = queue.shift(), sent = typeof m.message.content === "string" ? m.message.content : m.message.content.at(-1).text, plan = acts[sent] || Object.entries(acts).find(([k]) => k.endsWith("*") && sent.startsWith(k.slice(0, -1)))?.[1] || {}, text = plan.act || sent;
  out({ ...m, isReplay: true, session_id });
  if (text === "crash") process.exit(3);
  if (plan.say) say(plan.say);
  if (text === "permission") { const r = await ask("Bash", { command: "rm -rf build" }); say(`answer: ${JSON.stringify(r)}`); end(); }
  else if (text === "question") { const r = await ask("AskUserQuestion", { questions: plan.questions || [{ question: "Which?", options: [] }] }); say(`answer: ${JSON.stringify(r.updatedInput.answers)}`); end(); }
  else if (text === "slow") { if (!plan.say) say("working"); await new Promise((r) => (interrupt = r)); end({ subtype: "error_during_execution", is_error: true }); }
  else if (text === "stuck") { say("working"); await new Promise(() => {}); }
  else if (text === "said") end();
  else { say("echo: " + text); end(); }
  busy = false; interrupt = null;
  turn();
}
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "user") { queue.push(m); turn(); }
  if (m.type === "control_response") { asked.get(m.response.request_id)?.(m.response.response); asked.delete(m.response.request_id); }
  if (m.type === "control_request") {
    const cancelled = m.request.subtype === "interrupt" && (m.request.cancel_queued || m.request.cancelQueued) ? queue.splice(0).map((x) => x.uuid) : [];
    const gone = m.request.subtype === "cancel_async_message" ? queue.findIndex((x) => x.uuid === m.request.message_uuid) : -1;
    if (gone >= 0) queue.splice(gone, 1);
    out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: { commands: [], models: [], agents: [], account: {}, output_style: "default", available_output_styles: [], cancelled, still_queued: [] } } });
    if (m.request.subtype === "interrupt") interrupt?.();
  }
}).on("close", () => process.exit(0));
