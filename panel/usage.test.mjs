import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createUsage } from "./usage.mjs";

const session = (cwd, ts, call) => [
  { type: "attachment", cwd, attachment: { type: "mcp_instructions_delta", addedNames: ["claude.ai Gmail", "crm"], addedBlocks: ["x".repeat(4000), "x".repeat(400)] } },
  { type: "user", cwd, timestamp: ts, message: { content: "hola" } },
  { type: "assistant", cwd, timestamp: ts, message: { id: "m" + cwd + ts, model: "claude-opus-5-5", usage: { input_tokens: 10, output_tokens: 5 }, content: call ? [{ type: "tool_use", id: "t1", name: call, input: {} }] : [] } },
].map((r) => JSON.stringify(r)).join("\n");

test("MCP use of one project: its calls and fixed cost, and the calls everywhere", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "usage-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, "projects", "x"), now = new Date().toISOString(), old = new Date(Date.now() - 60 * 864e5).toISOString();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "a.jsonl"), session("/dev/one/.claude/worktrees/w", now, "mcp__crm__get_stats"));
  fs.writeFileSync(path.join(dir, "b.jsonl"), session("/dev/two", now, "mcp__claude_ai_Gmail__reply"));
  fs.writeFileSync(path.join(dir, "c.jsonl"), session("/dev/one", old, "mcp__claude_ai_Gmail__reply"));
  const { days, mcp } = await createUsage({ projectsDir: path.join(tmp, "projects"), cacheFile: path.join(tmp, "cache.json"), dev: "/dev" }).mcpUse("one");
  assert.equal(days, 30);
  assert.equal(mcp.crm.calls, 1);
  assert.equal(mcp.crm.allCalls, 1);
  assert.equal(mcp.claude_ai_Gmail.calls, 0); // only used in the other project, or too long ago
  assert.equal(mcp.claude_ai_Gmail.allCalls, 1);
  assert.ok(mcp.claude_ai_Gmail.fixedCost > mcp.crm.fixedCost);
});
