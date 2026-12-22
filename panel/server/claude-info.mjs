// Models, response styles and /commands that Claude Code offers.
import { commandsCache, modelsCache, stylesCache } from "./caches.mjs";
import { chats, runtime } from "./chats.mjs";
import { DEV } from "./config.mjs";
import { withProbe } from "./tools.mjs";

export async function listStyles(cwd) {
  const rt = [...runtime.entries()].find(([id]) => chats.get(id)?.cwd === cwd)?.[1];
  let c = stylesCache.get(cwd);
  if (!c) stylesCache.set(cwd, (c = { t: 0, data: null, inflight: null }));
  if (c.data && Date.now() - c.t < 600_000) return c.data;
  c.inflight ||= (rt ? rt.q.initializationResult() : withProbe(cwd, (q) => q.initializationResult()))
    .then((r) => { c.data = { styles: r.available_output_styles || [], current: r.output_style || "" }; c.t = Date.now(); return c.data; })
    .finally(() => { c.inflight = null; });
  return c.inflight;
}
export async function listCommands(cwd) {
  const rt = [...runtime.entries()].find(([id]) => chats.get(id)?.cwd === cwd)?.[1];
  let c = commandsCache.get(cwd);
  if (!c) commandsCache.set(cwd, (c = { t: 0, data: null, inflight: null }));
  if (c.data && Date.now() - c.t < 600_000) return c.data;
  c.inflight ||= (rt ? rt.q.supportedCommands() : withProbe(cwd, (q) => q.supportedCommands()))
    .then((list) => { c.data = list.map(({ name, description, argumentHint, aliases }) => ({ name, description, argumentHint, aliases })); c.t = Date.now(); return c.data; })
    .finally(() => { c.inflight = null; });
  return c.inflight;
}
export async function listModels() {
  if (modelsCache.data && Date.now() - modelsCache.t < 3600_000) return modelsCache.data;
  const c = modelsCache; // switching accounts starts another one
  c.inflight ||= withProbe(DEV, (q) => q.supportedModels())
    .then((m) => { c.data = m.map(({ value, resolvedModel, displayName, description, supportsEffort, supportedEffortLevels, supportsFastMode }) => ({ value, resolvedModel, displayName, description, supportsEffort, supportedEffortLevels, supportsFastMode })); c.t = Date.now(); return c.data; })
    .finally(() => { c.inflight = null; });
  return c.inflight;
}

// The model for the panel's own small calls that run often (titles, the automatic model's check). None is written here:
// Claude Code lists its current families by alias (value "haiku" → resolvedModel "claude-haiku-…"), most capable first,
// and then older pinned versions by full id. The last alias is its quickest. Unknown list = Claude Code's default.
// The panel's other calls (reviews, proposals, comment drafts) name no model: Claude Code's default.
export const quickest = (all) => all.filter((m) => m.value !== "default" && m.resolvedModel && m.value !== m.resolvedModel).at(-1)?.value;
export async function quickModel() {
  if (process.env.CLAUDE_PANEL_TITLE_MODEL) return process.env.CLAUDE_PANEL_TITLE_MODEL;
  return quickest(await listModels().catch(() => modelsCache.data || []));
}
