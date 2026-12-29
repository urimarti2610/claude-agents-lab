// ---------- telling a team something: the box of its tab, and the one in each room of the start page's offices ----------
// Each room has its own box, made for its project once and never drawn again: a live change can't take the text, the
// recording or who it is for. What you say or write is a message for the team; it never presses a button. Classes start with .co-
const crWhere = (project) => "crew:" + project;
let crWriting = ""; // the project whose text is in the tab's box
const coRooms = new Map(); // project -> its box: { form, field, send, mic, tell, play, said, sent, sending, acting }
let coOpen = ""; // the only one open

// What you were writing to a team stays with its project, as you write it, and it is the same in its tab and in its room.
function crKeep(project, text) {
  const key = draftKey(crWhere(project));
  if (text.trim()) localStorage.setItem(key, text); else localStorage.removeItem(key);
  for (const f of [project === crWriting && $("#crText"), coRooms.get(project)?.field]) if (f && f.value !== text) f.value = text;
}
const crKept = (project) => localStorage.getItem(draftKey(crWhere(project))) || "";
function crDraft(project) { if (project !== crWriting) { crWriting = project; $("#crText").value = crKept(project); } }
// It was sent: only that goes away, not what you wrote meanwhile.
function crSent(project, sent, now) { crKeep(project, now.startsWith(sent) ? now.slice(sent.length).trimStart() : now); }
$("#crText").oninput = () => crKeep(crWriting, $("#crText").value);
$("#crTell").onsubmit = async (e) => {
  e.preventDefault();
  const t = $("#crText"), project = crWriting, was = t.value, text = was.trim();
  if (!text) return t.focus();
  if (await crActIn(project, "note", { text })) { crSent(project, was, project === crWriting ? t.value : crKept(project)); toast(L("crew.told"), 3000, "success"); }
};

// ---- in its room ----
const coReader = (t) => (t.team.pm ? "pm" : t.team.em ? "em" : "dev"); // as roleOf in crew.mjs
const CO_WHEN = { working: "orders.when_soon", starting: "orders.when_soon", waiting: "orders.when_credits", off: "orders.when_play", ended: "orders.when_run" };
// Being recorded in a room: it is in use, also with nothing focused (a finger on the microphone).
const coTalking = () => !!vc && [...coRooms.values()].some((r) => r.box === vc.p.box);

function coMake(project) {
  const r = { form: el("form", "co-form"), field: el("textarea", "input"), box: el("div", "cr-box"), send: el("button", "btn primary", L("main.send")), said: el("div", "co-said"), tell: tdButton("btn"), play: tdButton("btn"), acts: el("div", "co-acts") };
  coRooms.set(project, r);
  const id = "coText" + coRooms.size, to = el("label", "co-to"), name = el("b", null, project);
  r.form.id = id + "F"; r.form.hidden = true; r.field.id = to.htmlFor = id; r.field.rows = 2; r.field.maxLength = 4000; r.field.placeholder = L("crew.tell_ph"); r.field.value = crKept(project);
  name.title = project; to.append(el("span", null, L("orders.for")), pjIcon(project), name);
  r.send.type = "submit"; r.send.setAttribute("aria-label", L("orders.send_to", { p: project }));
  r.tell.append(oct("comment"), L("crew.tell")); r.tell.setAttribute("aria-label", L("orders.tell_p", { p: project })); r.tell.setAttribute("aria-controls", r.form.id); r.tell.setAttribute("aria-expanded", "false");
  r.said.setAttribute("role", "status");
  r.box.append(r.field, r.send); r.form.append(to, r.box); r.acts.append(r.tell, r.play);
  r.field.oninput = () => crKeep(project, r.field.value);
  r.form.onsubmit = (e) => { e.preventDefault(); void coSend(project); };
  r.form.onkeydown = (e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); coShow(""); r.tell.focus(); } };
  r.tell.onclick = () => { coShow(coOpen === project ? "" : project); if (coOpen) readyToType(r.field); };
  r.play.onclick = () => coPlay(project);
  if (VC_API) {
    r.mic = tdButton("btn vc-btn"); r.box.append(r.mic);
    vcMount({ btn: r.mic, field: r.field, box: r.box, name: L("orders.for_p", { p: project }), where: () => crWhere(project), send: () => r.form.requestSubmit() });
  }
  return r;
}
// Opens one box and closes the other; what it had stays as its draft (and what was being said, voice.js leaves it there).
function coShow(project) {
  coOpen = project;
  for (const [p, r] of coRooms) { r.form.hidden = p !== project; r.tell.setAttribute("aria-expanded", String(p === project)); }
  if (project) coFill(project);
}
function coFill(project) { const f = coRooms.get(project).field; if (document.activeElement !== f && f.value !== crKept(project)) f.value = crKept(project); }
async function coSend(project) {
  const r = coRooms.get(project), was = r.field.value, text = was.trim();
  if (r.sending) return;
  if (!text) return r.field.focus();
  r.sending = true; r.send.setAttribute("aria-disabled", "true"); if (r.mic) r.mic.disabled = true;
  const c = await crActIn(project, "note", { text }, "orders.failed");
  r.sending = false; r.send.removeAttribute("aria-disabled"); if (r.mic) r.mic.disabled = false;
  if (!c) return;
  crSent(project, was, r.field.value);
  r.sent = { text, t: c.diary.findLast((d) => d.role === "you")?.t || Date.now() }; // the server's clock, as the diary's: a phone's may differ
  if (!TOUCH && r.form.contains(document.activeElement)) r.field.focus();
  coDraw(project);
}
// Pausing and going on. After its end there are questions first, and they are in its tab.
async function coPlay(project) {
  const r = coRooms.get(project), { state: st } = state.crews[project], on = !["off", "ended"].includes(st);
  if (r.acting) return;
  if (st === "ended") return crAskIn(project);
  r.acting = true; r.play.setAttribute("aria-disabled", "true");
  await crActIn(project, on ? "pause" : "play", on ? {} : crModel(), "orders.failed_act");
  r.acting = false; r.play.removeAttribute("aria-disabled");
}
// What changes with its team: the button, when the order will be read and what the team wrote after it. The box, never.
function coDraw(project) {
  const r = coRooms.get(project) || coMake(project), t = state.crews[project], [icon, label, said] = t.state === "ended" ? ["play", "crew.new_run", "orders.new_run_p"] : t.state === "off" ? ["play", "orders.resume", "orders.resume_p"] : ["pause", "crew.pause", "orders.pause_p"];
  pjDraw(r.play, label, () => [oct(icon), document.createTextNode(L(label))]); r.play.setAttribute("aria-label", L(said, { p: project }));
  if (!r.sending) coFill(project);
  const after = r.sent && t.said?.t > r.sent.t ? t.said : null;
  pjDraw(r.said, JSON.stringify([r.sent, after, r.sent && [t.state, coReader(t)]]), () => {
    if (!r.sent) return [];
    const got = el("div", "co-line"), text = el("div");
    text.append(el("b", null, L("orders.got", { p: project })), el("p", "co-mine", r.sent.text));
    if (!after) text.append(el("p", "co-when", L(CO_WHEN[t.state], { r: L(CR_ROLE[coReader(t)]) })));
    got.append(oct("check-circle-fill", "co-ok"), text);
    if (!after) return [got];
    // It may be about something else: it is the last thing written, not "the answer".
    const line = el("div", "co-line"), what = el("div"), who = el("b", null, L("orders.last_of", { r: L(CR_ROLE[after.role]), p: project }));
    what.append(who, " ", timeEl(after.t, hhmm(after.t)), el("p", null, after.text)); line.append(crFace(after.role), what);
    return [got, line];
  });
  return [r.acts, r.form, r.said];
}
