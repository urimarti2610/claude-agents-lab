// Automatic model choice for each message.
import crypto from "node:crypto";
import os from "node:os";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { modelsCache } from "./caches.mjs";
import { chats, touch } from "./chats.mjs";
import { listModels } from "./claude-info.mjs";
import { L } from "./i18n.mjs";
import { addSpend } from "./spend.mjs";
import { CLAUDE } from "./system.mjs";
import { TITLE_MODEL } from "./titles.mjs";
import { short } from "./util.mjs";

// Preferences → "Modelo automático": a task's first message goes through a small one-shot call (Haiku, no tools,
// nothing saved) that says whether it is routine work; if so, the task runs on the cheaper model chosen there.
// Decided once, before the session starts (switching models mid-task would drop the prompt cache). Picking a model
// in the task's selector before that turns it off for the task. On any failure the task keeps its model.
export const autoPicks = new Map(); // chat id -> promise that settles once the model is decided
export async function pickModel(chat, text, files) {
  const target = chat.autoModel;
  chat.autoModel = null;
  const prompt =
    `Primer mensaje de una tarea para un asistente de programación (Claude Code) en el proyecto ${chat.project}:\n\n` +
    `${short(text, 3000) || "(sin texto)"}${files.length ? `\n\n(Adjunta ${files.length} archivo(s): ${files.map((f) => f.name).join(", ")})` : ""}\n\n` +
    `¿Es trabajo rutinario? Rutinario: renombrar, tests sencillos, documentación, comentarios, traducciones, erratas, ` +
    `cambios pequeños y bien acotados, preguntas rápidas sobre el código, comandos de git. ` +
    `No rutinario: diseñar o planificar, depurar un fallo de causa desconocida, refactorizar varias partes, ` +
    `funcionalidades nuevas, seguridad, rendimiento, revisiones de código, o si no está claro. Responde solo RUTINA o COMPLEJA.`;
  let out = "";
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 15_000);
    const q = query({
      prompt,
      options: {
        cwd: os.tmpdir(), model: TITLE_MODEL, tools: [], maxTurns: 1, settingSources: [], persistSession: false,
        systemPrompt: "Clasificas tareas de programación. Respondes solo RUTINA o COMPLEJA.",
        pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
      },
    });
    for await (const m of q) {
      if (m.type === "result") {
        if (m.subtype === "success") out = String(m.result || "");
        const cost = Number(m.total_cost_usd) || 0;
        if (cost) addSpend(cost);
      }
    }
    clearTimeout(timer);
  } catch {
    // Not worth an error: the task just keeps its model.
  }
  if (!chats.has(chat.id) || !/^\W*rutina/i.test(out.trim())) return;
  const all = await listModels().catch(() => modelsCache.data || []);
  const nameOf = (v) => (v ? all.find((m) => m.value === v)?.displayName || v
    : all.find((m) => m.value === "default")?.description?.split(" · ")[0] || L("common.default"));
  const name = nameOf(target);
  if (chat.autoAccept) {
    chat.modelPref = target;
    return touch(chat, { t: "system", icon: "zap", text: L("models.model_m_automatic_looks_like", { m: name }) });
  }
  // Ask first: a card over the composer with a short countdown. No answer in time = the task keeps its model.
  chat.modelOffer = { id: crypto.randomUUID(), model: target, name, from: nameOf(chat.modelPref), ms: OFFER_MS };
  touch(chat);
  const accepted = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), OFFER_MS);
    offerWaits.set(chat.id, (v) => { clearTimeout(timer); resolve(v); });
  });
  offerWaits.delete(chat.id);
  chat.modelOffer = null;
  if (!chats.has(chat.id)) return;
  if (accepted) { chat.modelPref = target; touch(chat, { t: "system", icon: "zap", text: L("models.model_m_accepted_switch_looks", { m: name }) }); }
  else touch(chat, { t: "system", icon: "cpu", text: L("models.staying_m", { m: nameOf(chat.modelPref) }) });
}
const OFFER_MS = 10_000;
export const offerWaits = new Map(); // chat id -> settle(accepted) of the model switch offered to the user
