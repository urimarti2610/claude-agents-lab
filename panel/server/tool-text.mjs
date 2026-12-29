// Claude's tool calls and results, as short text for the conversation.
import path from "node:path";
import { L } from "./i18n.mjs";
import { short } from "./util.mjs";

// Text and icon for what a tool call is doing. Icons are drawn by the page.
export function describeTool(name, inp = {}) {
  const file = path.basename(inp.file_path || inp.notebook_path || inp.path || "");
  switch (name) {
    case "Edit": case "MultiEdit": case "Write": case "NotebookEdit":
      return { icon: "pencil", text: L("tool_calls.editing_x", { x: file || L("tool_calls.files") }) };
    case "Read": return { icon: "file", text: L("tool_calls.reading_x", { x: file || L("tool_calls.files") }) };
    case "Bash": return { icon: "terminal", text: short(inp.description || inp.command, 90) };
    case "Grep": case "Glob": return { icon: "search", text: L("tool_calls.searching_x", { x: short(inp.pattern, 50) }) };
    case "WebFetch": return { icon: "globe", text: L("tool_calls.reading_x", { x: short(inp.url, 70) }) };
    case "WebSearch": return { icon: "globe", text: L("tool_calls.searching_x_2", { x: short(inp.query, 60) }) };
    case "Agent": case "Task": return { icon: "agent", text: L("tool_calls.helper_x", { x: short(inp.description || inp.prompt, 70) }) };
    case "TodoWrite": return { icon: "checklist", text: L("tool_calls.updating_do_list") };
    case "AskUserQuestion": return { icon: "question", text: L("tool_calls.asks_question") };
    case "ExitPlanMode": return { icon: "checklist", text: L("tool_calls.proposes_plan") };
    case "Skill": return { icon: "gear", text: L("tool_calls.uses_x_skill", { x: inp.skill || "?" }) };
    case "mcp__panel_team__status": return { icon: "project", text: L("tool_calls.team_status") };
    case "mcp__panel_team__tell": return { icon: "project", text: L("tool_calls.team_tell", { x: short(inp.message, 70) }) };
    case "mcp__panel_team__pause": return { icon: "project", text: L("tool_calls.team_pause") };
    case "mcp__panel_team__retry_story": return { icon: "project", text: L("tool_calls.team_retry", { x: short(inp.story, 20) }) };
    case "mcp__panel_team__need_done": return { icon: "project", text: L("tool_calls.team_need", { x: short(inp.need, 20) }) };
    default:
      if (name.startsWith("mcp__")) return { icon: "plug", text: name.split("__").slice(1).join(" · ").replace(/_/g, " ") };
      return { icon: "gear", text: name };
  }
}

// MCP servers and skills this task has used: calls, when last, and (MCP) the tool schemas loaded in its context.
// Each keeps its last 20 calls (which tool, with what) to show what it looked up.
export function noteExt(chat, name, inp = {}, id, sub) {
  if (name.startsWith("mcp__panel_team__")) return; // the panel's own, not a connector to switch off
  const key = name.startsWith("mcp__") ? "mcp:" + name.split("__")[1] : name === "Skill" && inp.skill ? "skill:" + inp.skill : null;
  if (!key) return;
  const x = ((chat.ext ||= {})[key] ||= { calls: 0 });
  x.calls++; x.last = Date.now();
  const tool = name === "Skill" ? "" : name.split("__").slice(2).join("__");
  const arg = name === "Skill" ? String(inp.args || "") : Object.entries(inp).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(" · ");
  x.recent = [...(x.recent || []), { tool, arg: short(arg, 200), ts: x.last, id, ...(sub && { sub: true }) }].slice(-20);
}

// What the transcript shows for a tool call: its argument and, for edits, a diff.
export function toolDetail(name, inp = {}) {
  const cut = (v, n) => String(v ?? "").slice(0, n);
  switch (name) {
    case "Bash": return { arg: cut(inp.command, 2000) };
    case "Read": return { arg: inp.file_path || "" };
    case "Edit": return { arg: inp.file_path || "", diff: { old: cut(inp.old_string, 4000), new: cut(inp.new_string, 4000) } };
    case "MultiEdit": return { arg: inp.file_path || "", diff: { old: (inp.edits || []).map((e) => e.old_string).join("\n…\n").slice(0, 4000), new: (inp.edits || []).map((e) => e.new_string).join("\n…\n").slice(0, 4000) } };
    case "Write": return { arg: inp.file_path || "", diff: { old: "", new: cut(inp.content, 4000) } };
    case "Grep": return { arg: [inp.pattern, inp.path || inp.glob].filter(Boolean).join("  ") };
    case "Glob": return { arg: inp.pattern || "" };
    case "WebFetch": return { arg: inp.url || "" };
    case "WebSearch": return { arg: inp.query || "" };
    case "Agent": case "Task": return { arg: inp.description || "" };
    case "Skill": return { arg: [inp.skill, inp.args].filter(Boolean).join("  ") };
    case "TodoWrite": return { arg: (inp.todos || []).map((t) => `${t.status === "completed" ? "[x]" : t.status === "in_progress" ? "[~]" : "[ ]"} ${t.content}`).join("\n").slice(0, 2000) };
    default: return { arg: cut(JSON.stringify(inp), 300) };
  }
}

export function resultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  return "";
}

export function permissionDetail(name, inp = {}) {
  switch (name) {
    case "Bash": return inp.command || "";
    case "Edit": return `${inp.file_path}\n\n- ${short(inp.old_string, 400)}\n+ ${short(inp.new_string, 400)}`;
    case "Write": return `${inp.file_path}\n\n${short(inp.content, 600)}`;
    case "WebFetch": return inp.url || "";
    case "ExitPlanMode": return inp.plan || "";
    default: return short(JSON.stringify(inp, null, 1), 800);
  }
}
