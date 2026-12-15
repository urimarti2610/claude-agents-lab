// Automatic titles.
import os from "node:os";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { touch } from "./chats.mjs";
import { addSpend } from "./spend.mjs";
import { CLAUDE } from "./system.mjs";
import { short } from "./util.mjs";

// After each turn a small one-shot call (no tools, nothing saved to disk) checks whether the
// title still says what the conversation is about now, and replaces it if not.
// A title typed by the person (rename) is never touched again.
export const TITLE_MODEL = process.env.CLAUDE_PANEL_TITLE_MODEL || "haiku";
const retitling = new Set();
export async function retitle(chat) {
  if (chat.titleManual || retitling.has(chat.id) || !chat.asks?.length) return;
  retitling.add(chat.id);
  const asks = chat.asks.slice(-8).map((a, i) => `${i + 1}. ${short(a.text, 400)}`).join("\n");
  const prompt =
    `Título actual de una conversación con un asistente de programación: "${chat.title || "(ninguno)"}"\n` +
    `Proyecto: ${chat.project}\n\nÚltimos mensajes de la persona:\n${asks}\n\n` +
    `Última respuesta del asistente (recortada):\n${short(chat.lastReply || "", 1500)}\n\n` +
    `¿Describe el título actual el tema principal de la conversación ahora? Si sí, responde solo IGUAL. ` +
    `Si no (es una frase copiada del primer mensaje, o el tema ha cambiado), responde solo un título nuevo. ` +
    `Si la conversación ha pasado por varios temas, el título los engloba (p. ej. "Cambios en el panel"), no solo el primero; lo reciente pesa más. ` +
    `Formato: ` +
    `en el idioma de la persona, 2-6 palabras, máximo 50 caracteres, sin comillas ni punto final, sin el nombre del proyecto.`;
  let out = "";
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 60_000);
    const q = query({
      prompt,
      options: {
        cwd: os.tmpdir(), model: TITLE_MODEL, tools: [], maxTurns: 1, settingSources: [], persistSession: false,
        systemPrompt: "Pones títulos cortos a conversaciones. Respondes solo con el título o con IGUAL.",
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
    // A title is never worth an error in the chat.
  } finally {
    retitling.delete(chat.id);
  }
  const title = out.trim().split("\n")[0].replace(/^["'«“]+|["'»”.]+$/g, "").trim();
  if (!title || /^igual$/i.test(title) || title.length > 80 || chat.titleManual || title === chat.title) return;
  chat.title = title;
  touch(chat);
}
