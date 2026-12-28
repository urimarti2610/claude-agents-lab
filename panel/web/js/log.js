function toolRow(e) {
  const t = el("div", "tool"); if (e.id) t.dataset.tid = e.id;
  const ag = (e.name === "Agent" || e.name === "Task") && current?.agents?.[e.id];
  if (ag) t.classList.add("agent", ag.status);
  const head = el("button", "head"); head.type = "button";
  const pending = e.output === undefined && !e.isError;
  const dot = ag?.status === "running" ? oct("cpu", "pulse") : e.name ? (e.isError ? oct("x-circle-fill", "err") : pending ? oct("dot-fill", "run") : oct("dot-fill", "ok")) : oct(TOOL_ICON[e.icon] || "gear", "muted");
  const label = e.name ? (TOOL_LABEL[e.name] || e.name.replace(/^mcp__/, "").split("__").pop()) : "";
  const arg = e.name ? (e.arg || noEmoji(e.text)) : noEmoji(e.text);
  const name = el("b", null, ag ? L("chat.subagent") : label);
  if (ag) name.append(" ", el("span", "agtag", ag.type || "Agent"));
  head.append(dot, name, el("span", "arg", (arg || "").replace(/^\/home\/[^/]+/, "~").split("\n")[0]), timeEl(e.ts, hhmm(e.ts)));
  t.append(head);
  const fpath = FILE_TOOLS.has(e.name) && e.arg && !e.arg.includes("\n") ? e.arg : "";
  if (fpath) {
    const f = fpath.split("/").pop(), go = el("button", "openf"); go.type = "button"; go.title = L("common.open_default_program"); go.setAttribute("aria-label", L("chat.open_f", { f }));
    go.append(oct("link-external"));
    go.onclick = () => openTaskFile(fpath, 0, false);
    t.classList.add("hasopen"); t.append(editorButton("openf", 0, () => openTaskFile(fpath, 0, true)), go);
  }
  const isOpen = expanded.has(e.id);
  const body = el("div");
  if (ag) body.append(agentBox(e, ag));
  if (e.diff) body.append(diffView(e));
  if (e.output) {
    const lines = e.output.split("\n");
    const short = !isOpen && lines.length > 6 && e.name !== "Read";
    if (e.name === "Read" && !isOpen) { const more = el("button", "more", L("chat.n_lines_read_show", { n: e.outLines })); more.type = "button"; more.onclick = () => { expanded.add(e.id); renderLog(false); }; body.append(more); }
    else {
      body.append(el("pre", "out" + (e.isError ? " error" : ""), short ? lines.slice(0, 6).join("\n") : e.output));
      if (short) { const more = el("button", "more", L("chat.n_lines", { n: lines.length - 6 })); more.type = "button"; more.onclick = () => { expanded.add(e.id); renderLog(false); }; body.append(more); }
    }
  }
  const hasBody = body.childElementCount > 0;
  const bigDiff = e.diff && (e.diff.old + "\n" + e.diff.new).split("\n").length > 24;
  // Small diffs and outputs show by default; big diffs open on click.
  // A subagent at work stays open so you can follow it.
  body.hidden = !hasBody || ((bigDiff || foldedByDefault(e.name)) && !isOpen && ag?.status !== "running");
  head.setAttribute("aria-expanded", String(!body.hidden));
  head.onclick = () => {
    if (!hasBody) return;
    body.hidden = !body.hidden;
    head.setAttribute("aria-expanded", String(!body.hidden));
    if (body.hidden) expanded.delete(e.id); else expanded.add(e.id);
  };
  t.append(body);
  return t;
}
function eventRow(e) {
  const kind = e.t === "done" ? "done" : e.t === "error" || e.icon === "x" ? "error" : e.icon === "lock" || e.icon === "question" ? "lock" : "";
  const icon = e.t === "done" ? "check-circle" : e.t === "error" ? "x-circle-fill" : TOOL_ICON[e.icon] || "info";
  const row = el("div", "event " + kind);
  let text = noEmoji(e.text);
  if (e.t === "done" && e.turnTokens) text += L("chat.n_tokens_read_written_cache", { n: ktok(e.turnTokens) });
  row.append(oct(icon), el("span", "txt", text));
  if (e.url && /^https:\/\//.test(e.url)) { const a = el("a", "qprlink", L("chat.open_pr")); a.href = e.url; a.target = "_blank"; a.rel = "noopener noreferrer"; row.append(a); }
  row.append(timeEl(e.ts, hhmm(e.ts)));
  return row;
}

// What the log on screen was built from, so new entries can be appended instead of rebuilding
// the whole conversation (and re-rendering all its markdown) on every streamed event.
let logCtx = null; // { log, n, lastDay, tools, msgs, rows: Map(entry id -> tool row), dayFmt }
function addLogEntry(box, e) {
  const c = logCtx; c.n++;
  const day = c.dayFmt.format(new Date(e.ts));
  if (day !== c.lastDay) { box.append(el("div", "daysep", day)); c.lastDay = day; c.tools = null; }
  const isCall = e.t === "tool" && (e.name || !["lock", "check", "x", "question"].includes(e.icon));
  if (isCall) {
    if (!c.tools) { c.tools = el("div", "tools"); box.append(c.tools); }
    const row = toolRow(e); c.tools.append(row);
    if (e.id) c.rows.set(e.id, row);
    return;
  }
  c.tools = null;
  if (e.t === "user") {
    if (!waits(e)) c.msgs++; // a queued message counts once it shows up here (Claude read it, or it was taken back)
    const w = userRow(e);
    if (e.id) c.rows.set(e.id, w);
    box.append(w);
  } else if (e.t === "claude") {
    c.msgs++;
    const w = el("div"); const who = el("div", "who-line"); who.append(oct("cpu"), el("b", null, "Claude"), timeEl(e.ts)); w.append(who, renderMarkdown(e.text)); box.append(w);
  } else box.append(eventRow(e));
}
// Messages you sent with "Enviar ya": on screen they are sent from the click on, though the server still says "queued" until
// Claude reads them (it has to be interrupted first).
const sendingNow = new Set(); // uuids
const waits = (e) => !!e.queued && !sendingNow.has(e.uuid);
function msgBtn(icon, label, title, onclick) {
  const b = el("button", "linkbtn"); b.type = "button"; b.append(oct(icon), document.createTextNode(label)); b.title = title; b.onclick = onclick;
  return b;
}
function userRow(e) {
  const w = el("div", "mine" + (waits(e) ? " queued" : e.cancelled ? " unsent" : "")); const who = el("div", "who-line"); who.append(el("b", null, L("chat.you")), timeEl(e.ts)); w.append(who);
  // Still waiting: shown pinned above the message box (renderQueue), and here once Claude reads it.
  w.hidden = waits(e);
  if (e.queued && !waits(e)) who.append(el("span", "msgstate", L("chat.sending_now")));
  else if (e.queued) {
    // Sent while Claude works: it waits until Claude reads it, and until then it can be taken back.
    who.append(el("span", "msgstate", L("chat.queued")));
    const acts = el("span", "msgacts on");
    acts.append(msgBtn("x", L("chat.cancel_sending"), L("chat.claude_wont_read_text_goes"), (ev) => unsendMsg(e, ev.currentTarget)));
    who.append(acts);
  } else if (e.cancelled) {
    who.append(el("span", "msgstate", L("chat.not_sent")));
    const acts = el("span", "msgacts");
    acts.append(msgBtn("pencil", L("chat.get_text_back"), L("chat.puts_back_message_box"), () => toComposer(e.text, e.files)));
    who.append(acts);
  } else if (e.uuid) {
    // Undo the file changes made from this message on, or start a new task from just before it.
    const acts = el("span", "msgacts");
    acts.append(
      msgBtn("history", L("chat.undo_here"), L("chat.puts_files_back_before_message"), () => undoFrom(e)),
      msgBtn("git-branch", L("chat.fork_here"), L("chat.new_task_conversation_up_just"), () => forkFrom(e)));
    who.append(acts);
  }
  if (e.text || !e.files?.length) { const p = el("div", "prompt"); p.append(oct(waits(e) ? "clock" : e.cancelled ? "skip" : "chevron-right"), el("span", null, e.text)); w.append(p); }
  if (e.files?.length) w.append(attList(e.files));
  return w;
}
// back: the text returns to the message box to change it. Without it, it is just not sent (it can be recovered from the conversation).
async function unsendMsg(e, btn, back = true) {
  const id = current.id;
  btn.disabled = true;
  try {
    const r = await api(`/api/chats/${id}/unsend`, { uuid: e.uuid });
    if (back && current?.id === id) toComposer(r.text, r.files);
    toast(back ? L("chat.not_sent_text_back_message") : L("chat.cancelled_claude_not_read"), "success");
  } catch (err) { btn.disabled = false; toast(err.message, 6000, "error"); }
}
function queuedActs(e) {
  return [
    msgBtn("pencil", L("common.edit"), L("chat.claude_wont_read_text_goes"), (ev) => unsendMsg(e, ev.currentTarget)),
    msgBtn("x", L("common.cancel"), L("chat.claude_not_read_if_change"), (ev) => unsendMsg(e, ev.currentTarget, false))];
}
// Shown as sent at once; if the panel can't, they go back to the queue.
async function sendQueueNow() {
  const chat = current, ids = chat.log.filter((e) => e.t === "user" && waits(e)).map((e) => e.uuid);
  const mark = (on) => {
    for (const id of ids) { on ? sendingNow.add(id) : sendingNow.delete(id); if (current?.id === chat.id) changedRows.add(id); }
    if (current?.id === chat.id) queueChatPaint();
  };
  follow = true; mark(true);
  try { await api(`/api/chats/${chat.id}/sendnow`, {}); } catch (err) { mark(false); toast(err.message, 6000, "error"); }
}
// The messages waiting for Claude, stacked above the message box in the order they will be read.
function renderQueue() {
  const box = $("#queue"), q = (current?.log || []).filter((e) => e.t === "user" && waits(e));
  box.hidden = !q.length;
  if (!q.length) return box.replaceChildren();
  const head = el("div", "qhead"); head.append(oct("clock"), el("span", null, L("chat.n_queued_claude_read_when", { n: q.length })),
    msgBtn("zap", L("chat.send_now"), L("chat.interrupts_what_claude_doing_gives"), sendQueueNow));
  box.replaceChildren(head, ...q.map((e) => {
    const r = el("div", "qmsg"), t = el("div", "qtxt", e.text);
    if (e.files?.length) t.append(el("small", null, L("chat.n_attachment_s", { n: e.files.length })));
    const a = el("span", "qbtns"); a.append(...queuedActs(e));
    r.append(oct("clock"), t, a); return r;
  }));
}
// Back into the message box, after whatever is already written there.
function toComposer(text, files) {
  const t = $("#text");
  if (text) t.value = t.value.trim() ? t.value.replace(/\s+$/, "") + "\n\n" + text : text;
  if (files?.length) putBackAttachments(files.filter((f) => !attachments.some((a) => a.path === f.path)));
  autosize(); histMark(); t.focus();
}
// Opening a task loads and paints only its last LOG_TAIL entries; the rest come on demand.
const LOG_TAIL = 120;
async function loadOlder() {
  const id = current.id, scroller = $("#scroller"), fromBottom = scroller.scrollHeight - scroller.scrollTop;
  let full;
  try { full = await api(`/api/chats/${id}`); } catch (e) { return toast(e.message, "error"); }
  if (current?.id !== id) return;
  // Keep what streamed in meanwhile: the full log is the server's, which already has it.
  current.log = full.log; current.logTotal = full.logTotal; current.msgCount = full.msgCount;
  renderLog(false);
  scroller.scrollTop = scroller.scrollHeight - fromBottom;
}
function renderLog(scroll, changed) {
  const box = $("#log");
  const c = logCtx;
  if (changed && c && c.log === current.log && c.n > 0 && c.n <= current.log.length) {
    // Incremental: re-draw only the tool rows whose result arrived, then append what is new.
    for (const id of changed) {
      const old = c.rows.get(id), e = current.log.find((x) => x.id === id);
      if (old && e) {
        const row = e.t === "user" ? userRow(e) : toolRow(e);
        if (e.t === "user") c.msgs += !row.hidden - !old.hidden; // out of the queue: it counts now
        old.replaceWith(row); c.rows.set(id, row);
      }
    }
    for (let i = c.n; i < current.log.length; i++) addLogEntry(box, current.log[i]);
  } else {
    box.replaceChildren();
    const hidden = (current.logTotal || 0) - current.log.length;
    if (hidden > 0) {
      const b = el("button", "btn olderBtn", L("chat.show_n_earlier_entries", { n: hidden })); b.type = "button";
      b.onclick = () => { b.disabled = true; loadOlder(); };
      box.append(b);
    }
    logCtx = { log: current.log, n: 0, lastDay: "", tools: null, msgs: 0, rows: new Map(),
      dayFmt: new Intl.DateTimeFormat(LANG, { weekday: "long", day: "numeric", month: "long" }) };
    for (const e of current.log) addLogEntry(box, e);
    // Messages in the part of the log not loaded yet still count in the tab.
    // The server's count includes the queued ones, which only count once they leave the queue.
    logCtx.hiddenMsgs = Math.max(0, (current.msgCount || 0) - logCtx.msgs - current.log.filter((e) => e.t === "user" && waits(e)).length);
    if (!current.log.length) { const b = el("div", "blank"); b.append(el("p", null, L("chat.write_below_what_want_claude"))); box.append(b); }
    measureLog();
  }
  if (scroll) follow = true;
  if (follow) toEnd();
  updToBottom();
}
// Entries off screen wait at a guessed 80px until first drawn (transcript.css). Scrolling up, each one that then took its
// real height moved the conversation under the reader. Drawn whole for one frame, every entry keeps its own height.
let measureFrame = 0;
function measureLog() {
  const box = $("#log");
  cancelAnimationFrame(measureFrame); box.classList.add("measure");
  // Heights are kept when the frame is drawn, so the class stays for one whole frame.
  measureFrame = requestAnimationFrame(() => { measureFrame = requestAnimationFrame(() => box.classList.remove("measure")); });
}
// Narrower or wider, the text wraps anew and the kept heights no longer hold.
let logWidth = 0;
new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w && logWidth && w !== logWidth && current) measureLog(); logWidth = w; }).observe($("#log"));
// Streamed events for the open task are painted at most once per frame.
let paintQueued = false;
const changedRows = new Set();
function queueChatPaint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => {
    paintQueued = false;
    if (!current) { changedRows.clear(); return; }
    renderHeader(); renderLog(false, [...changedRows]); renderAsks(); renderPending();
    changedRows.clear();
  });
}

function renderAsks() {
  const asks = current.asks || [];
  $("#cntAsks").textContent = asks.length;
  const list = $("#askTab"); list.replaceChildren();
  if (!asks.length) list.append(el("li", "muted", L("chat.not_asked_anything_task_yet")));
  const byUuid = new Map((current.log || []).filter((e) => e.t === "user" && e.uuid).map((e) => [e.uuid, e]));
  asks.forEach((a, i) => {
    const e = a.uuid && byUuid.get(a.uuid);
    if (e?.cancelled) return; // taken back: the server drops it from this list too
    const li = el("li", e && waits(e) ? "queued" : null); li.append(el("span", "n num", "#" + (i + 1)));
    const d = el("div"); d.append(timeEl(a.ts, `${ago(a.ts)} · ${hhmm(a.ts)}`), el("div", "txt", a.text));
    if (e && waits(e)) {
      const st = el("div", "askstate"); st.append(el("span", "msgstate", L("chat.queued_not_sent_yet")), ...queuedActs(e)); d.append(st);
    }
    li.append(d); list.append(li);
  });
}

