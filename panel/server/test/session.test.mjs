// A task's session with Claude, through the real SDK and a stand-in for the `claude` command: what a person's
// click really tells Claude, and what happens to the messages that wait.
import { DEV } from "../testing/home.mjs";
import { post, repo, until } from "../testing/serve.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { createChat } = await import("../new-chat.mjs");
const { runtime } = await import("../chats.mjs");
const dir = repo("talk");
const task = () => createChat({ name: "talk", path: dir }, "T", "default");
const act = (chat, action, body) => post(`/api/chats/${chat.id}/${action}`, body);
const texts = (chat, t) => chat.log.filter((e) => e.t === t).map((e) => e.text);
const idle = (chat) => until(() => chat.status === "idle");

test("a message goes out and its answer comes in", async () => {
  const chat = task();
  assert.equal((await act(chat, "send", { text: "  " })).status, 400);
  assert.equal((await act(chat, "send", { text: "hi" })).status, 200);
  await idle(chat);
  assert.deepEqual(texts(chat, "claude"), ["echo: hi"]);
  assert.ok(chat.sdkSessionId, "kept, to resume the conversation");
});

test("permission: nothing is allowed until the person says so, and only once", async () => {
  const chat = task();
  await act(chat, "send", { text: "permission" });
  await until(() => chat.pending);
  assert.equal(chat.status, "waiting");
  assert.equal(chat.pending.detail, "rm -rf build", "the whole command is shown");
  assert.equal((await act(chat, "answer", { pendingId: "another", decision: "allow" })).status, 409);
  assert.ok(chat.pending, "an answer to something else changes nothing");
  const pendingId = chat.pending.id;
  await act(chat, "answer", { pendingId, decision: "allow" });
  assert.equal((await act(chat, "answer", { pendingId, decision: "allow" })).status, 409, "answered already");
  await idle(chat);
  assert.match(texts(chat, "claude")[0], /"behavior":"allow"/);
  assert.ok(!texts(chat, "claude")[0].includes("updatedPermissions"), "allow once doesn't allow the next ones");
});

test("permission: always, denied with a reason, and an unknown decision is a no", async () => {
  for (const [body, want] of [[{ decision: "always" }, /"behavior":"allow".*updatedPermissions/], [{ decision: "deny", message: "use the script" }, /"behavior":"deny".*use the script/], [{ decision: "yes" }, /"behavior":"deny"/], [{}, /"behavior":"deny"/]]) {
    const chat = task();
    await act(chat, "send", { text: "permission" });
    await until(() => chat.pending);
    await act(chat, "answer", { pendingId: chat.pending.id, ...body });
    await idle(chat);
    assert.match(texts(chat, "claude")[0], want);
  }
});

test("a question gets the person's answer", async () => {
  const chat = task();
  await act(chat, "send", { text: "question" });
  await until(() => chat.pending?.kind === "question");
  await act(chat, "answer", { pendingId: chat.pending.id, answers: { "Which?": "the first" } });
  await idle(chat);
  assert.match(texts(chat, "claude")[0], /"Which\?":"the first"/);
});

test("queued messages: in order, one taken back never reaches Claude", async () => {
  const chat = task();
  await act(chat, "send", { text: "slow" });
  await until(() => texts(chat, "claude").includes("working"));
  for (const text of ["a", "b", "c"]) await act(chat, "send", { text });
  assert.equal(chat.log.filter((e) => e.queued).length, 3);
  const b = chat.log.find((e) => e.text === "b");
  assert.equal((await act(chat, "unsend", { uuid: b.uuid })).json().text, "b", "its text goes back to the box");
  assert.equal((await act(chat, "sendnow")).status, 200);
  await until(() => texts(chat, "claude").includes("echo: c"));
  await idle(chat);
  assert.deepEqual(texts(chat, "claude"), ["working", "echo: a", "echo: c"]);
  assert.ok(b.cancelled);
  assert.deepEqual(texts(chat, "error"), [], "cutting the turn is not a failure");
  assert.equal((await act(chat, "sendnow")).status, 409, "nothing waits any more");
});

test("stop drops what was queued", async () => {
  const chat = task();
  await act(chat, "send", { text: "slow" });
  await until(() => texts(chat, "claude").includes("working"));
  await act(chat, "send", { text: "later" });
  assert.equal((await act(chat, "stop")).json().unsent, 1);
  await idle(chat);
  assert.deepEqual(texts(chat, "claude"), ["working"]);
});

test("a working task isn't archived; an archived one takes no messages", async () => {
  const chat = task();
  await act(chat, "send", { text: "slow" });
  await until(() => texts(chat, "claude").includes("working"));
  assert.equal((await act(chat, "archive")).status, 409);
  assert.ok(!chat.archived);
  await act(chat, "stop"); await idle(chat);
  assert.equal((await act(chat, "archive")).status, 200);
  assert.equal((await act(chat, "send", { text: "hi" })).status, 409);
});

test("Claude dying ends the task's turn with an error, and the next message starts again", async () => {
  const chat = task();
  await act(chat, "send", { text: "crash" });
  await until(() => !runtime.has(chat.id));
  assert.equal(chat.status, "idle");
  assert.equal(texts(chat, "error").length, 1);
  await act(chat, "send", { text: "again" });
  await until(() => texts(chat, "claude").includes("echo: again"));
});
