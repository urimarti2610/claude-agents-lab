// ---------- the start page's box: say what you want with no project chosen, several in a row ----------
// The server finds the project or the open task (server/quick.mjs). Each message is a line under the box until it is dealt with.
// What isn't sent yet is kept in this browser: a phone may close the page at any moment. Classes start with .qk-
const QK_KEY = "panelQuick", QK_SHOWN = 120_000; // how long a sent one stays in the list
// { id, text, st: "sending" | "sent" | "ask" | "error" | "undoing", … }; lost: it failed for lack of connection
let qkItems = [];
const qkSave = () => {
  try { localStorage.setItem(QK_KEY, JSON.stringify({ draft: $("#qkText").value, items: qkItems.filter((x) => x.st !== "sent" && x.st !== "undoing") })); } catch {}
};
const qkId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
function qkSet(x, patch) { Object.assign(x, patch); qkSave(); qkDraw(); }
function qkDrop(x) { qkItems = qkItems.filter((y) => y !== x); qkSave(); qkDraw(); }

// to: { project } or { chat } when the person chose it.
async function qkSendItem(x, to = x.to) {
  qkSet(x, { st: "sending", to, error: "", lost: false });
  let r;
  try { r = await api("/api/quick", { id: x.id, text: x.text, ...to, mode: prefs.mode, ...newModel() }); }
  catch (e) { const lost = e instanceof TypeError; return qkSet(x, { st: "error", lost, error: lost ? L("quick.no_connection") : e.message }); }
  if (r.options) return qkSet(x, { st: "ask", options: r.options });
  qkSet(x, { st: "sent", chat: r.chat, project: r.project, title: r.title, isNew: r.isNew, uuid: r.uuid });
  setTimeout(() => { if (x.st === "sent") qkDrop(x); }, QK_SHOWN);
  refreshState().catch(() => {});
}
// Undone, the message comes back to be sent somewhere else, or discarded.
async function qkUndo(x) {
  qkSet(x, { st: "undoing" });
  try {
    if (x.isNew) {
      await api(`/api/chats/${x.chat}/stop`, {});
      // It takes a moment to stop; until then it can't be archived.
      for (let n = 0; ; n++) {
        try { await api(`/api/chats/${x.chat}/archive`, {}); break; }
        catch (e) { if (n >= 9) throw e; await new Promise((r) => setTimeout(r, 400)); }
      }
    } else await api(`/api/chats/${x.chat}/unsend`, { uuid: x.uuid });
  } catch (e) { toast(x.isNew ? L("quick.still_there") : e.message, 7000, "error"); return qkSet(x, { st: "sent", uuid: null, isNew: x.isNew, noUndo: true }); }
  const rest = state.projects.filter((p) => p.name !== x.project && !p.worktreeOf).slice(0, 2).map((p) => ({ project: p.name }));
  qkSet(x, { st: "ask", id: qkId(), to: null, options: [{ project: x.project }, ...rest] });
  refreshState().catch(() => {});
}

function qkRow(x) {
  const li = el("li", "qk-row " + x.st), say = el("div", "qk-say"), acts = el("div", "qk-acts");
  const button = (cls, text, k, fn) => { const b = tdButton(cls, text); b.dataset.k = k + ":" + x.id; b.onclick = fn; acts.append(b); return b; };
  const icon = x.st === "sending" || x.st === "undoing" ? oct("sync", "spin") : x.st === "sent" ? oct("check-circle-fill") : x.st === "ask" ? oct("question") : oct("alert");
  const what = { sending: () => L("quick.sending"), undoing: () => L("quick.undoing"), ask: () => L("quick.which"), error: () => x.error,
    sent: () => (x.isNew ? L("quick.new_in", { p: x.project }) : L("quick.follow", { t: x.title, p: x.project })) }[x.st]();
  say.append(el("b", null, what), el("span", null, x.text));
  if (x.st === "sent") {
    button("btn sm", L("common.view"), "see", () => goPage("proyecto", { chat: x.chat }));
    if ((x.isNew || x.uuid) && !x.noUndo) button("btn sm", L("common.undo"), "undo", () => qkUndo(x));
  }
  if (x.st === "ask") {
    for (const o of x.options) {
      const b = button("btn sm qk-opt", o.chat ? L("quick.continue_t", { t: o.title }) : o.project, "to" + (o.chat || o.project), () => qkSendItem(x, o.chat ? { chat: o.chat } : { project: o.project }));
      b.prepend(pjIcon(o.project));
    }
    const rest = state.projects.filter((p) => !p.worktreeOf && !x.options.some((o) => !o.chat && o.project === p.name));
    if (rest.length) {
      const s = el("select", "input"); s.setAttribute("aria-label", L("quick.another")); s.dataset.k = "other:" + x.id;
      s.append(new Option(L("quick.another"), ""), ...rest.toSorted((a, b) => byName(a.name, b.name)).map((p) => new Option(p.name, p.name)));
      s.onchange = () => s.value && qkSendItem(x, { project: s.value }); acts.append(s);
    }
  }
  if (x.st === "error") button("btn sm", L("quick.retry"), "retry", () => qkSendItem(x));
  li.append(icon, say, acts);
  if (x.st !== "sending" && x.st !== "undoing") {
    const b = tdButton("qk-x"); b.append(oct("x")); b.title = L(x.st === "sent" ? "quick.hide" : "quick.discard"); b.setAttribute("aria-label", b.title); b.dataset.k = "x:" + x.id; b.onclick = () => qkDrop(x); li.append(b);
  }
  return li;
}
function qkDraw() {
  const box = $("#qkList"), focus = box.contains(document.activeElement) && document.activeElement.dataset.k;
  box.replaceChildren(...qkItems.map(qkRow)); box.hidden = !qkItems.length;
  if (focus) box.querySelector(`[data-k="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
function qkTyped() {
  const t = $("#qkText"); $("#qkSend").disabled = !t.value.trim();
  t.style.height = "auto"; if (t.value) t.style.height = Math.min(t.scrollHeight + 2, 240) + "px"; else t.style.height = "";
}
$("#qkText").addEventListener("input", () => { qkTyped(); qkSave(); });
$("#qkText").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#qkForm").requestSubmit(); } });
$("#qkForm").onsubmit = (e) => {
  e.preventDefault();
  const t = $("#qkText"), text = t.value.trim(); if (!text) return;
  const x = { id: qkId(), text, st: "sending" };
  t.value = ""; qkTyped(); t.focus(); // ready for the next one
  qkItems.unshift(x); void qkSendItem(x);
};
// Back with connection: what was cut goes again, with its same id, so the server never does it twice.
function qkAgain() { if (document.visibilityState === "visible") for (const x of qkItems) if (x.lost) void qkSendItem(x); }
document.addEventListener("visibilitychange", qkAgain);
addEventListener("online", qkAgain);
setTimeout(() => {
  try { const s = JSON.parse(localStorage.getItem(QK_KEY)) || {}; $("#qkText").value = s.draft || ""; qkItems = Array.isArray(s.items) ? s.items : []; } catch {}
  qkTyped(); qkDraw();
  for (const x of qkItems) if (x.st === "sending" || x.lost) void qkSendItem(x);
});
