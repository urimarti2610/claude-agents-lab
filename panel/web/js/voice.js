// ---------- talking instead of writing, like a voice message: in a task's box, the start page's and the team's ----------
// Hold the microphone, talk, let go: it is sent. Slide left to cancel, up (or just tap it) to go on hands-free.
// The browser turns the voice into text (SpeechRecognition); without it (Firefox, the Linux app) there is no microphone.
// Only a clean ending sends: if something goes wrong, what was understood stays in the box. Classes start with .vc-
const VC_API = window.SpeechRecognition || window.webkitSpeechRecognition;
// Chrome on Android gives each result with all of the earlier ones in it, and one sentence per session: another one follows it.
const VC_ANDROID = /Android/i.test(navigator.userAgent);
const VC_LANG = (navigator.languages || []).find((l) => l.toLowerCase().startsWith(LANG + "-")) || { es: "es-ES", en: "en-US" }[LANG] || LANG;
const VC_TAP = 500, VC_CANCEL = 100, VC_LOCK = 70, VC_WAIT = 3000; // ms, px, px, ms
const vcJoin = (a, b) => [a, b].map((s) => (s || "").trim()).filter(Boolean).join(" ");
const vcText = (parts, android) => parts.reduce((all, p) => (android && p.trim().toLowerCase().startsWith(all.toLowerCase()) ? p.trim() : vcJoin(all, p)), "");

let vc = null; // the one being recorded: { p, where, rec, said, now, on, held, ending, error, … }

function vcStart(p) {
  const v = vc = { p, where: p.where(), said: "", now: "", down: Date.now(), held: false, short: 0 };
  const drop = tdButton("btn sm vc-drop"); drop.append(oct("trash")); drop.title = L("voice.cancel"); drop.setAttribute("aria-label", drop.title); drop.onclick = () => vcEnd(v, "drop");
  v.bar = el("div", "vc-bar"); v.text = el("div", "vc-text"); v.time = el("span", "vc-time num", "0:00"); v.hint = el("span", "vc-hint");
  const row = el("div", "vc-row"); row.append(drop, el("i", "vc-dot"), v.time, v.hint);
  v.bar.append(v.text, row); p.box.append(v.bar); p.box.classList.add("vc-on");
  v.tick = setInterval(() => {
    // Another task or page on screen: this one ends here, and its words stay where they were meant for.
    if (!v.ending && (p.where() !== v.where || !p.box.checkVisibility())) return vcEnd(v, "keep");
    vcDraw(v);
  }, 250);
  if (!localStorage.getItem("panelVoiceTold")) { localStorage.setItem("panelVoiceTold", "1"); toast(L("voice.who_listens"), 9000, "info"); }
  vcListen(v); if (vc === v) vcDraw(v);
  return v;
}
function vcListen(v) {
  const rec = v.rec = new VC_API(), began = Date.now();
  rec.lang = VC_LANG; rec.interimResults = true; rec.continuous = !VC_ANDROID;
  rec.onstart = () => { if (vc !== v || v.on) return; v.on = Date.now(); navigator.vibrate?.(15); vcDraw(v); };
  rec.onresult = (e) => { if (vc !== v || v.rec !== rec) return; v.now = vcText([...e.results].map((r) => r[0].transcript), VC_ANDROID); vcDraw(v); };
  rec.onerror = (e) => { if (!["no-speech", "aborted"].includes(e.error)) v.error = e.error; };
  rec.onend = () => {
    if (vc !== v || v.rec !== rec) return;
    v.said = vcJoin(v.said, v.now); v.now = "";
    if (v.ending || v.error) return vcDone(v);
    // It ends by itself after a silence: go on until the person ends it, unless it can't even start.
    v.short = Date.now() - began < 400 ? v.short + 1 : 0;
    if (v.short > 4) { v.error = "failed"; return vcDone(v); }
    vcListen(v);
  };
  try { rec.start(); } catch { v.error = "failed"; vcDone(v); }
}
function vcDraw(v) {
  const s = v.on ? Math.floor((Date.now() - v.on) / 1000) : 0;
  v.time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  v.text.textContent = vcJoin(v.said, v.now) || L(v.on ? "voice.listening" : "voice.starting"); v.text.scrollTop = v.text.scrollHeight;
  v.hint.textContent = v.ending ? L("voice.finishing") : v.held ? L("voice.slide") : "";
  v.bar.classList.toggle("held", v.held); v.p.box.classList.toggle("vc-free", !v.held);
  if (v.icon !== v.held) { v.icon = v.held; v.p.btn.replaceChildren(oct(v.held ? "mic" : "paper-airplane")); }
  vcName(v.p, L(v.held ? "voice.hold" : "main.send"));
}
// how: "send", "keep" (leave it in the box) or "drop"
function vcEnd(v, how) {
  if (vc !== v || v.ending) return;
  v.ending = how; v.held = false;
  if (how === "drop") { vcDone(v); return v.rec.abort(); }
  vcDraw(v); setTimeout(() => vcDone(v), VC_WAIT); // the last words take a moment; if they never come, with what there is
  v.rec.stop();
}
function vcDone(v) {
  if (vc !== v) return;
  vc = null; clearInterval(v.tick); v.bar.remove(); v.p.box.classList.remove("vc-on", "vc-free"); vcIdle(v.p);
  if (v.ending === "drop") return;
  if (v.held) vcEatClick();
  const text = vcJoin(v.said, v.now), f = v.p.field;
  if (v.error) { v.rec.abort(); toast(L({ "not-allowed": "voice.not_allowed", "service-not-allowed": "voice.not_allowed", "audio-capture": "voice.no_mic", network: "voice.no_network" }[v.error] || "voice.failed"), 7000, "warning"); }
  if (!text) { if (!v.error && v.ending === "send") toast(L("voice.nothing"), 3000, "info"); return; }
  if (v.p.where() !== v.where) { // another task, or another project's team: to the draft of the first
    const key = draftKey(v.where); localStorage.setItem(key, vcJoin(localStorage.getItem(key), text));
    return toast(L("voice.kept"), 5000, "info");
  }
  f.value = vcJoin(f.value, text); f.dispatchEvent(new Event("input", { bubbles: true }));
  if (v.ending === "send" && !v.error) { v.p.send(); if (TOUCH) f.blur(); }
}
// It ended with the finger still down: Send may now be under it, and letting go must not press it.
function vcEatClick() {
  const eat = (e) => { if (e.detail) { e.preventDefault(); e.stopImmediatePropagation(); } };
  addEventListener("click", eat, true);
  addEventListener("pointerdown", () => removeEventListener("click", eat, true), { once: true, capture: true });
}
function vcIdle(p) { p.btn.replaceChildren(oct("mic")); vcName(p, L("voice.hold")); }
// p.name: who it is for, when there are several microphones on the page.
function vcName(p, text) { p.btn.title = text; p.btn.setAttribute("aria-label", p.name ? `${text}. ${p.name}` : text); }

function vcMount(p) {
  const b = p.btn; b.hidden = false; p.box.classList.add("vc-has"); vcIdle(p);
  let pressed = false, x = 0, y = 0; // pressed: the click that follows is of the press that started it
  const mine = () => (vc?.p === p && vc.held ? vc : null), free = () => { const v = mine(); if (v) { v.held = false; vcDraw(v); } };
  b.addEventListener("pointerdown", (e) => {
    pressed = !vc && e.button === 0; if (!pressed) return;
    x = e.clientX; y = e.clientY;
    const v = vcStart(p); if (vc !== v) return;
    v.held = true; b.setPointerCapture(e.pointerId); vcDraw(v);
  });
  b.addEventListener("pointermove", (e) => {
    const v = mine(); if (!v) return;
    if (x - e.clientX > VC_CANCEL) vcEnd(v, "drop"); else if (y - e.clientY > VC_LOCK) free();
  });
  // Let go before it was listening (the browser was asking for the microphone) or at once: it goes on hands-free.
  b.addEventListener("pointerup", () => { const v = mine(); if (v) { if (!v.on || Date.now() - v.down < VC_TAP) free(); else vcEnd(v, "send"); } });
  for (const t of ["pointercancel", "lostpointercapture"]) b.addEventListener(t, free);
  b.addEventListener("contextmenu", (e) => e.preventDefault()); // a long press on a phone
  b.addEventListener("click", (e) => {
    if (pressed && e.detail) { pressed = false; return; }
    if (!vc) vcStart(p); else if (vc.p === p) vcEnd(vc, "send");
  });
}
if (VC_API) {
  vcMount({ btn: $("#voiceBtn"), field: $("#text"), box: $("#composer .editor"), where: draftId, send: sendText });
  vcMount({ btn: $("#qkVoice"), field: $("#qkText"), box: $("#qkForm .qk-box"), where: () => "quick", send: () => $("#qkForm").requestSubmit() });
  vcMount({ btn: $("#crVoice"), field: $("#crText"), box: $("#crTell .cr-box"), where: () => crWhere(crNow.project), send: () => $("#crTell").requestSubmit() });
  addEventListener("keydown", (e) => { if (vc && e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); vcEnd(vc, "drop"); } }, true);
  document.addEventListener("visibilitychange", () => { if (vc && document.hidden && vc.on) vcEnd(vc, "keep"); });
}
