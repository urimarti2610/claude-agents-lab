// Creating a task, and what it may start from (ticket, QA, triage, status).
import crypto from "node:crypto";
import { JIRA_ISSUE_RE } from "../jira.mjs";
import { chats, save } from "./chats.mjs";
import { triage } from "./jira-panel.mjs";
import { MODES } from "./options.mjs";
import { qaTools } from "./qa-panel.mjs";
import { statusApi } from "./status-panel.mjs";

// The Jira issue a task works on ("Dar a Claude"): shown in the list, the header and the Jira tab.
export const jiraOf = (body) => (JIRA_ISSUE_RE.test(String(body.jiraKey || "")) ? { jiraKey: String(body.jiraKey) } : {});
// Older tasks have it only in their title ("KEY-1 · …") or branch, as in the page's jiraKeyOf.
export const ticketOf = (c) => c.jiraKey || (c.title?.match(/^([A-Z][A-Z0-9_]{0,19}-\d{1,9}) · /) || c.worktree?.branch?.match(/^([A-Z][A-Z0-9_]{0,19}-\d{1,9})(?:-|$)/) || [])[1] || "";
// A QA task ("Probar (QA)"): the folder the panel wrote for it with /api/jira/qa, found again by its id (never a path from the page).
// "Que Claude haga el triaje": the backlog files the panel wrote, found again by their id. They ride in the same
// read-only extra folder as a QA task's material.
export const triageOf = (body) => {
  const dir = body.triage ? triage.folderOf(String(body.triage)) : null;
  return dir ? { triage: String(body.triage), qaDir: dir } : {};
};
export const qaOf = (body) => {
  const dir = body.qa ? qaTools().folderOf(String(body.qa)) : null;
  if (!dir) return {};
  // e2e tasks (write / run Playwright) use the same folders; their kind is read from the folder, not from the page.
  const mode = qaTools().modeOf(String(body.qa));
  return { qa: String(body.qa), qaDir: dir, ...(mode && mode !== "qa" && { qaKind: mode }) };
};
// A task started from "Estado del proyecto": the folder the panel wrote for it with /api/estado/prepare, found again by its id.
export const estadoOf = (body) => {
  const dir = body.estado ? statusApi.folderOf(String(body.estado)) : null;
  return dir ? { estado: String(body.estado), estadoDir: dir } : {};
};

export function createChat(project, title, mode, extra = {}) {
  const id = crypto.randomUUID();
  const chat = {
    id, project: project.name, cwd: project.path, title: title || "",
    titleManual: !!title, // given by the person (form, Jira); automatic titles skip it
    mode: MODES.has(mode) ? mode : "default",
    created: Date.now(), updated: Date.now(), status: "idle", activity: "",
    costUsd: 0, asks: [], log: [], pending: null, archived: false,
    sdkSessionId: null, lastReply: "",
    ...extra,
  };
  chats.set(id, chat);
  save(chat);
  return chat;
}
