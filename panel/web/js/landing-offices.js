// ---------- the start page as offices (DESIGN.md, "Start page"): a small room per project with a team ----------
// Everything comes from the team's summary (state.crews: /api/state and its live changes), so there is nothing to ask for.
// Each room changes on its own, and only when its team does: the rest of the page stays as it is. Classes start with .lo-
const LO_KEY = "panelLandingView";
let loView = localStorage.getItem(LO_KEY) === "offices" ? "offices" : "projects"; // remembered in this browser

function loSwitch() {
  const box = el("div", "of-switch lo-switch"); box.setAttribute("role", "group"); box.setAttribute("aria-label", L("landing.view"));
  for (const [v, text] of [["projects", "landing.projects"], ["offices", "landing.offices"]]) {
    const b = pjButton("lv:" + v, "btn", [L(text)], () => { loView = v; localStorage.setItem(LO_KEY, v); lnDraw(); });
    b.setAttribute("aria-pressed", String(v === loView)); box.append(b);
  }
  return box;
}
// First the ones that need you, then the ones at work (also waiting for credits), and last the ones that stopped.
const loRank = (t) => (t.pending ? 0 : ["off", "ended"].includes(t.state) ? 2 : 1);
// The order of the rooms. While one is in use (`was`: the order on screen) nothing changes place; a new one goes last.
function loOrder(names, crews, was = []) {
  const sorted = names.toSorted((a, b) => loRank(crews[a]) - loRank(crews[b]) || byName(a, b));
  return [...was.filter((n) => names.includes(n)), ...sorted.filter((n) => !was.includes(n))];
}
// The summary as the team the room is drawn from (crOffice, ofSeats, crJob, and crProgress for its whiteboard: its open sprint, as number 1).
const loCrew = (project, t) => ({ project, on: !["off", "ended"].includes(t.state), wait: ["waiting", "queued"].includes(t.state), team: t.team, devs: t.devs, jobs: t.jobs, pending: t.pending, done: t.done,
  sprints: t.sprint ? [{ n: 1 }] : [], stories: [...t.jobs.map((j) => ({ id: j.story, title: j.title })), ...(t.sprint?.states || []).map((state) => ({ state, sprint: 1 }))] });
const loTeam = (project) => { goCamino({ project, tab: "equipo" }); $("#pageCamino").scrollTop = 0; };

// On top of the drawing (items of ofKeep), a button on each desk with work. Its name shows when you point at it or get there with the keyboard.
function loSeats(name, c) {
  return ofSeats(c).seats.filter((s) => s.job).map((s) => {
    const [x, y] = OF_CELL[s.id], [a, b] = ofAt(x, y), text = `${ofName(s)}: ${ofDoing(c, s)}${s.more ? `, ${L("crew.more_jobs", { n: s.more })}` : ""}`;
    return ["lo:" + s.id, JSON.stringify([text, s.job.chat, LANG]), () => {
      const seat = pjButton(`lo:${name}:${s.id}`, "lo-seat", [el("span", "lo-tag" + (a < -100 ? " start" : a > 100 ? " end" : ""), text)], () => goPage("proyecto", { chat: s.job.chat }));
      seat.style.left = ((a + 400) / 8).toFixed(2) + "%"; seat.style.top = ((b + 160 - 18) / 5.6).toFixed(2) + "%";
      seat.setAttribute("aria-label", `${text}. ${L("crew.open_task")}`); return seat;
    }];
  });
}
function loRoom(name, t) {
  const c = loCrew(name, t), shot = crOffice(c, { size: "small", hue: projectHue(name), over: loSeats(name, c) }), body = el("div", "lo-body"), h = el("h2"), line = el("p", "lo-line"), [icon, label] = LN_TEAM[t.state];
  const open = pjButton("lo:" + name, "lo-name", [name], () => loTeam(name)); open.title = name; open.setAttribute("aria-label", L("landing.team_of", { p: name })); h.append(pjIcon(name), open);
  const part = (i, cls, text) => { const s = el("span", cls); if (i) s.append(i); s.append(text); line.append(s); };
  part(oct(icon, `cr-st ${t.state === "ended" ? "working" : t.state}`), "lo-state", L(label));
  if (t.pending) part(oct("alert-fill"), "lo-pend", cmCount("landing.one_pending", "landing.n_pending", t.pending)); else part(null, "lo-quiet", L("landing.team_nothing"));
  const prog = el("p", "lo-prog");
  if (t.sprint) { const bar = el("span", "lo-bar"), done = el("i"); done.style.width = (t.sprint.total ? (100 * t.sprint.done) / t.sprint.total : 0) + "%"; bar.setAttribute("aria-hidden", "true"); bar.append(done); prog.append(bar, el("span", "num", L("crew.done_so_far", { d: t.sprint.done, t: t.sprint.total }))); }
  else prog.append(el("span", "lo-quiet", L("landing.no_sprint")));
  body.append(h, line, prog); return [shot, body];
}

// The rooms: always the same boxes, so a change in one doesn't touch the others, the scroll or the focus.
const loGrid = el("div", "ln-grid lo-grid"), loRooms = new Map(); // project -> its card
const loInUse = () => loGrid.isConnected && (loGrid.contains(document.activeElement) || loGrid.matches(":hover") || coTalking());
function loDraw(list) {
  const names = list.map((p) => p.name).filter((n) => state.crews[n]), was = [...loRooms.keys()].filter((n) => loRooms.get(n).isConnected);
  const order = loOrder(names, state.crews, loInUse() ? [...loGrid.children].map((x) => x.dataset.project) : []);
  for (const n of was) if (!names.includes(n)) loRooms.get(n).remove();
  for (const [i, n] of order.entries()) {
    let card = loRooms.get(n);
    if (!card) {
      card = el("article", "lo-card"); card.dataset.project = n; card.setAttribute("aria-label", n);
      // .lo-room changes with its team; .lo-orders never is: it has the box to tell it something (crew-orders.js).
      card.append(el("div", "lo-room"), el("div", "lo-orders")); loRooms.set(n, card); card.lastChild.append(...coDraw(n));
    }
    coDraw(n);
    const room = card.firstChild, seat = room.contains(document.activeElement);
    pjDraw(room, JSON.stringify([state.crews[n], LANG]), () => loRoom(n, state.crews[n]));
    ofWatch(room.querySelector(".of-room")); // it may be back on the page with nothing new to draw
    if (seat && !room.contains(document.activeElement)) room.querySelector(".lo-name").focus({ preventScroll: true }); // that desk has no work now
    if (loGrid.children[i] !== card) loGrid.insertBefore(card, loGrid.children[i] || null);
  }
  loGrid.classList.toggle("one", order.length === 1);
  return loGrid;
}
// Puts the page together around the rooms without taking them out of it: out, even for a moment, they lose the focus and the finger on the microphone.
function loPut(box, parts) {
  const i = parts.indexOf(loGrid);
  if (i < 0 || loGrid.parentNode !== box) return box.replaceChildren(...parts);
  for (const x of [...box.childNodes]) if (x !== loGrid) x.remove();
  loGrid.before(...parts.slice(0, i)); loGrid.after(...parts.slice(i + 1));
}
// Nobody is using them any more: now each one goes to its place.
const loLeft = () => setTimeout(() => { if (loView === "offices" && loGrid.isConnected && !$("#cmLanding").hidden && !loInUse()) lnDraw(); });
loGrid.addEventListener("pointerleave", loLeft); loGrid.addEventListener("focusout", loLeft);

// A project without a team: straight to where it is made.
function loNone(p) {
  const b = pjButton("lo:" + p.name, "ln-mini lo-none", [pjIcon(p.name), el("span", "ln-name", p.name), el("span", "lo-make", L("landing.make_team"))], () => loTeam(p.name));
  b.title = p.name; b.setAttribute("aria-label", L("landing.make_team_in", { p: p.name })); return b;
}
