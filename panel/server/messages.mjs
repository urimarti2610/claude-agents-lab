// Sending messages to a task: queue, hold, take back, drafts.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { autoPicks, pickModel } from "./auto-model.mjs";
import { chats, runtime, setEntry, touch } from "./chats.mjs";
import { IMAGE_MAX, IMAGE_TYPES } from "./config.mjs";
import { planQa, planTicket } from "./delivery-flow.mjs";
import { attachmentsOf } from "./files.mjs";
import { L, uiLang } from "./i18n.mjs";
import { projectContext, sharedDoc } from "./project-context.mjs";
import { deliverNow } from "./runtime.mjs";
import { short } from "./util.mjs";

// The message reaches Claude: its session starts (or wakes) here.
// With a shared document, a session that starts first checks it is up to date (waiting a few seconds at most);
// messages sent meanwhile wait in line behind it, in order.
const contextWaits = new Map(); // chat id -> promise of the messages waiting for the check
function deliver(chat, content, uuid) {
  if (!chats.has(chat.id)) return;
  const url = sharedDoc(chat.project);
  if (!runtime.has(chat.id) && (contextWaits.has(chat.id) || url)) {
    const before = contextWaits.get(chat.id) || projectContext.fresh(chat.project, url).then((r) => {
      const st = projectContext.status(chat.project);
      if (r.ok) touch(chat, { t: "system", icon: "file", text: L("task.shared_context_up_date_n", { n: st.sources, t: st.title }) });
      else touch(chat, { t: "system", icon: "alert", text: st.checkedAt ? L("task.shared_context_couldnt_check_e", { e: r.error, d: new Date(st.checkedAt).toLocaleString(uiLang) }) : L("task.shared_context_couldnt_download_e", { e: r.error }) });
    }).catch(() => {});
    const next = before.then(() => deliverNow(chat, content, uuid));
    contextWaits.set(chat.id, next);
    next.finally(() => { if (contextWaits.get(chat.id) === next) contextWaits.delete(chat.id); });
    return;
  }
  deliverNow(chat, content, uuid);
}

export function send(chat, text, files = []) {
  chat.draft = null; // a draft left by a link (see draftOf) is gone once something is sent
  if (chat.autoModel && !chat.sdkSessionId && !runtime.has(chat.id) && !autoPicks.has(chat.id)) {
    autoPicks.set(chat.id, pickModel(chat, text, files).finally(() => autoPicks.delete(chat.id)));
  }
  // Sent while Claude works: it waits in Claude Code's queue, and can still be taken back (POST …/unsend) until Claude reads it.
  const queued = chat.status !== "idle";
  // From here on, what changes is this turn's; a turn cut short before its check keeps its own start.
  if (!queued && !chat.work?.pending) (chat.work ||= {}).since = Date.now();
  const uuid = crypto.randomUUID();
  chat.asks.push({ ts: Date.now(), text, uuid });
  // A new message from the person: Claude gets its full number of tries at the quality standards again.
  if (chat.quality) { chat.quality.attempts = 0; chat.quality.gaveUp = false; chat.quality.blockedSig = null; }
  if (!chat.title) chat.title = short(text || files.map((f) => f.name).join(", "), 70);
  chat.status = chat.pending ? "waiting" : "working";
  if (!chat.activity || chat.awaitingAgents) { chat.activity = L("task.thinking"); chat.activityIcon = "sync"; }
  chat.awaitingAgents = false;
  // uuid: what "Deshacer desde aquí" rewinds to; prev: the last message before it, where "Bifurcar desde aquí" cuts.
  chat.suggestion = null;
  let content = text;
  if (files.length) {
    // Images go in as images (Claude sees them); every file also goes by its path, so Claude can open it with its tools.
    const list = files.map((f) => "- " + f.path).join("\n");
    content = [
      ...files.filter((f) => f.image && f.size <= IMAGE_MAX).map((f) => ({ type: "image", source: { type: "base64", media_type: IMAGE_TYPES[path.extname(f.path).toLowerCase()], data: fs.readFileSync(f.path).toString("base64") } })),
      { type: "text", text: (text ? text + "\n\n" : "") + L("task.attached_files") + "\n" + list },
    ];
  }
  // While the model is being chosen, later messages wait behind it, in order.
  const pick = autoPicks.get(chat.id);
  if (pick) {
    chat.activity = L("task.choosing_model"); chat.activityIcon = "sync";
    held.set(uuid, chat.id);
    pick.then(() => {
      if (!held.delete(uuid)) return; // taken back meanwhile
      if (chat.activity === L("task.choosing_model")) chat.activity = L("task.thinking");
      deliver(chat, content, uuid);
    });
  } else deliver(chat, content, uuid);
  touch(chat, { t: "user", text, uuid, prev: chat.lastUuid || null, ...(queued && { id: uuid, queued: true }), ...(files.length && { files: files.map(({ path: p, name, image }) => ({ path: p, name, image })) }) });
}
export const held = new Map(); // uuid -> chat id: messages waiting in the panel while the model is chosen
// A queued message that will not reach Claude: marked "not sent", and gone from the list of what you asked.
export function unsent(chat, entry) {
  setEntry(chat, entry, { queued: false, cancelled: true });
  chat.asks = chat.asks.filter((a) => a.uuid !== entry.uuid);
}
// Takes back one queued message: true if Claude will not see it.
export async function unsend(chat, entry) {
  if (held.get(entry.uuid) === chat.id) { held.delete(entry.uuid); return true; }
  const rt = runtime.get(chat.id);
  if (rt?.input.drop(entry.uuid)) return true;
  return rt ? await rt.q.cancelAsyncMessage(entry.uuid).catch(() => false) : false;
}

// A new task's first message (with whatever was pasted), or nothing yet.
// Unsent text for a new task, left in its message box for the person to read, change and send. Nothing is sent.
// Comes from the "#drafts=" link the page confirms first (importDrafts in index.html).
const DRAFT_MAX = 150_000;
export function draftOf(body) {
  return typeof body.draft === "string" && body.draft.trim() ? { draft: body.draft.slice(0, DRAFT_MAX) } : {};
}

export function startWith(chat, body) {
  const text = String(body.text || "").trim(), files = attachmentsOf(body.files);
  if (text || files.length) send(chat, text, files);
  else touch(chat);
  planTicket(chat);
  planQa(chat);
}
