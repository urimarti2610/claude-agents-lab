// Plan usage, and what to forget when the Claude account changes.
import os from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { createAccount } from "../account.mjs";
import { catalogCache, commandsCache, setMcpAllCache, setModelsCache, setUsageCache, stylesCache, usageCache } from "./caches.mjs";
import { chats, runtime, save, summary } from "./chats.mjs";
import { DATA, DEV } from "./config.mjs";
import { broadcast } from "./events.mjs";
import { hooks } from "./hooks.mjs";
import { CLAUDE } from "./system.mjs";
import { writeJSON } from "./util.mjs";

export async function planUsage() {
  account.check();
  const c = usageCache; // switching accounts starts another one, so a late answer about the old account is not kept
  if (c.data && Date.now() - c.t < 60_000) return c.data;
  if (c.inflight) return c.inflight;
  c.inflight = (async () => {
    // Only a session of the current account: one started before switching answers with the old account's limits.
    const live = [...runtime.values()].find((r) => r.q && !r.retired && r.account === account.key());
    let q = live?.q, ac = null, wake = null;
    if (!q) {
      // No task open: start an idle Claude Code process just to ask; no model call is made.
      ac = new AbortController();
      const never = { async *[Symbol.asyncIterator]() { await new Promise((r) => (wake = r)); } };
      q = query({ prompt: never, options: { cwd: DEV, pathToClaudeCodeExecutable: CLAUDE, settingSources: [], abortController: ac } });
    }
    try {
      const u = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
      const rl = u.rate_limits || {};
      const win = (w) => (w ? { pct: w.utilization_precise ?? w.utilization, resetsAt: w.resets_at } : null);
      c.data = {
        available: !!u.rate_limits_available, plan: u.subscription_type,
        fiveHour: win(rl.five_hour), sevenDay: win(rl.seven_day),
        meter: rl.meter || { warning: 75, critical: 90 },
      };
      c.t = Date.now();
    } finally {
      wake?.();
      ac?.abort();
    }
    return c.data;
  })().finally(() => (c.inflight = null));
  return c.inflight;
}

// Signing in with another account (/login, here or in a terminal) leaves everything read with the old one out of date:
// plan limits, models, the account's MCP connectors and the sessions already open.
export const ACCOUNT_FILE = path.join(DATA, "account.json"); // { key }: the account of the last run, hashed
export function forgetAccount() {
  writeJSON(ACCOUNT_FILE, { key: account.key() });
  setUsageCache({ t: 0, data: null, inflight: null });
  setModelsCache({ t: 0, data: null, inflight: null });
  setMcpAllCache(null);
  for (const c of [catalogCache, commandsCache, stylesCache]) c.clear();
  for (const chat of chats.values()) {
    hooks.retireStale(chat);
    if (!chat.planLimit) continue;
    chat.planLimit = null;
    save(chat);
    broadcast({ type: "chat", chat: summary(chat) });
  }
}
export const account = createAccount({ home: os.homedir(), onChange: ({ signedIn }) => { forgetAccount(); broadcast({ type: "account", signedIn }); } });
