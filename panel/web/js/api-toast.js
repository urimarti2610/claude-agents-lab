async function api(url, body) {
  const r = await fetch(url, body === undefined ? { cache: "no-store", headers: { "X-Panel-Lang": LANG } } : { method: "POST", headers: { "Content-Type": "application/json", "X-Panel-Lang": LANG }, body: JSON.stringify(body) });
  if (r.status === 401 && ON_PHONE) location.reload(); // no longer paired: the page that asks for a code
  const j = await r.json().catch(() => ({}));
  // A leftover copy in the way of a new task: its error in the bell gets a "Borrar copia" button
  // (the caller's toast of the same text then just bumps this entry).
  if (!r.ok && j.purge) inboxAdd({ kind: "error", cat: "error", text: j.error, act: { purge: j.purge } }, false);
  if (!r.ok) throw new Error(j.error || "Error");
  return j;
}
// While a box reloads: its refresh button spins and the content stays as it is (no dimming: refreshes run on
// their own every little while, and dimming a whole page or panel each time made the screen flicker darker).
// A refresh button spins while it works, for at least a turn: a quick answer must still show it was pressed.
function setBusy(btn, box, on) {
  clearTimeout(btn.busyT);
  const set = () => { btn.classList.toggle("busy", on); box.setAttribute("aria-busy", String(on)); };
  if (on) { btn.busyAt = Date.now(); return set(); }
  const left = 700 - (Date.now() - (btn.busyAt || 0));
  if (left > 0) btn.busyT = setTimeout(set, left); else set();
}
const loading = (text) => { const d = el("div", "jnote loading"); d.append(oct("sync", "spin"), document.createTextNode(text)); return d; };
// Toasts stack in the bottom-right corner, coloured by kind: success (default), info, warning, error.
// toast(msg), toast(msg, ms), toast(msg, "error") or toast(msg, ms, "error"). Errors stay longer and are announced right away.
const TOAST_ICON = { success: "check-circle-fill", info: "info", warning: "alert-fill", error: "x-circle-fill" };
function toast(msg, ms, kind) {
  if (typeof ms === "string") [ms, kind] = [0, ms];
  kind = TOAST_ICON[kind] ? kind : "success";
  // Errors also stay in the bell (before the bell is ready, at load, just the toast).
  if (kind === "error") try { return inboxAdd({ kind, cat: "error", text: String(msg), ms }); } catch {}
  showToast(msg, ms, kind);
}
// act: { label, fn } adds a button to it ("Deshacer"); pressing it closes the toast.
// ms = Infinity: it stays until closed. task: the task it is about; opening that task closes it (see closeTaskToasts).
function showToast(msg, ms, kind, act, task) {
  if (ms !== Infinity) ms = Math.max(ms || 0, kind === "error" ? 7000 : kind === "warning" ? 5000 : 2800);
  const box = $("#toasts");
  // The same message again (a reconnect loop, a double click) refreshes the one on screen instead of stacking.
  let t = !act && [...box.children].find((x) => x._msg === msg && x._kind === kind);
  if (task) { t = [...box.children].find((x) => x._task === task); t?.remove(); t = null; }
  if (!t) {
    t = el("div", "toast " + kind); t._msg = msg; t._kind = kind; t._task = task; t._sticky = ms === Infinity;
    t.classList.toggle("sticky", t._sticky);
    t.setAttribute("role", kind === "error" ? "alert" : "status");
    const x = el("button", "tx"); x.type = "button"; x.setAttribute("aria-label", L("common.close")); x.append(oct("x"));
    t.append(oct(TOAST_ICON[kind]), el("span", "tmsg", msg), x);
    // The whole toast is the link: a click anywhere but its ✕ (or on text being selected to copy) does what the button does.
    if (act) {
      const b = el("button", "tact", act.label); b.type = "button"; x.before(b); t.classList.add("link");
      t.onclick = (e) => { if (e.target.closest(".tx") || (e.target !== b && String(getSelection()))) return; t._close(); act.fn(); };
    }
    const close = () => { clearTimeout(t._t); t.classList.add("out"); setTimeout(() => t.remove(), 180); };
    t._close = close; x.onclick = close;
    // Hovering keeps it open, to read or copy a long error.
    t.onmouseenter = () => clearTimeout(t._t);
    t.onmouseleave = () => { if (!t._sticky) t._t = setTimeout(close, 2000); };
    box.append(t);
    // At most four: the ones that go away on their own leave first.
    while (box.children.length > 4) ([...box.children].find((x) => !x._sticky) || box.firstElementChild).remove();
  }
  clearTimeout(t._t); if (ms !== Infinity) t._t = setTimeout(t._close, ms);
}
// The task was opened (here or from the list) or got back to work: its "ha terminado" is no longer news.
function closeTaskToasts(id) { for (const t of $("#toasts").children) if (t._task === id) t._close(); }
