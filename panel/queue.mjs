// Which of your messages Claude has already read, from what its session reports. Until then they show as "En cola".

// The uuids of your messages that this session message confirms as read:
// - a replay (--replay-user-messages): Claude takes the message, at the start of a turn or between two steps of one.
// - the first reply of a turn. It does not cover messages read halfway through a turn: those only get the replay.
// - the end of a turn, which lists every message read in it.
export function readUuids(msg) {
  if (msg.parent_tool_use_id) return [];
  if (msg.type === "user") return msg.isReplay && msg.uuid ? [msg.uuid] : [];
  if (msg.type !== "assistant" && msg.type !== "result") return [];
  return msg.user_message_uuids || (msg.user_message_uuid ? [msg.user_message_uuid] : []);
}

// "Enviar ya" interrupts the turn so Claude reads the queue at once. The interrupted turn ends with an error of its own,
// which is not a failed task: the next turn, with the queued messages, starts right after it.
export const cutTurn = (msg) => msg.type === "result" && msg.subtype === "error_during_execution";
