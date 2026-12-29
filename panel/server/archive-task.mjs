// Archiving a task: its session closes and its own copy goes. Returns the copies that stay, and why.
import { runtime, touch } from "./chats.mjs";
import { purgeWorktrees } from "./copies.mjs";
import { purgeUploads } from "./files.mjs";
import { short } from "./util.mjs";

export async function archiveTask(chat) {
  runtime.get(chat.id)?.input.close();
  chat.archived = true;
  touch(chat);
  let kept = [];
  if (chat.worktree?.path && !chat.worktree.removed) {
    try { ({ kept } = await purgeWorktrees({ only: chat.worktree.path, closing: chat.id })); } catch (e) { kept = [{ reason: short(e.message, 160) }]; }
  }
  purgeUploads();
  return kept;
}
