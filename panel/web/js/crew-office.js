// ---------- the team's room (DESIGN.md, "Room"): who is at each desk and what they are doing, as a drawing ----------
// Three steps: ofSeats says who sits where, ofScene draws the room, and crOffice puts the names on top. All of it comes
// from the crew they get, never from crNow, and the drawing has no ids: there can be many rooms on the page. The numbers are
// The room stays on the page and each piece of it changes only when what it shows does (ofKeep), so nothing that moves starts again.
// not counted here: the whiteboard's come from crProgress, as the board's, and the tray's is `pending`, as on the start page.
const OF_CELL = { pm: [2, 6], em: [6, 2], dev1: [6, 6], dev2: [10, 6], dev3: [6, 10], dev4: [10, 10], qa: [10, 2] }, OF_TRAY = [2, 10];
const OF_NAME = { pm: "PM", em: "EM", dev: "DEV", qa: "QA" }, OF_DEVS = 4;

// { state: "on" | "limit" | "paused", seats: [{ id, role, n, job, active, pose, more }], plants: roles that are not here }.
// A job always has a seat, also when its role was turned off or there are fewer developers now; `more` are the ones that don't fit.
function ofSeats(c) {
  const seats = [], plants = [], active = (j) => c.on && !j.halted;
  for (const role of ["pm", "em", "dev", "qa"]) {
    const jobs = c.jobs.filter((j) => j.role === role).sort((a, b) => active(b) - active(a));
    const n = role === "dev" ? Math.min(OF_DEVS, Math.max(1, c.devs, jobs.length)) : c.team[role] || jobs.length ? 1 : 0;
    if (!n) plants.push(role);
    for (let i = 0; i < n; i++) {
      const job = jobs[i] || null, works = !!job && active(job);
      seats.push({ id: role === "dev" ? "dev" + (i + 1) : role, role, n: role === "dev" ? i + 1 : 0, job, active: works,
        pose: works ? "work" : !c.on ? "sleep" : c.wait ? "rest" : "wait", more: i === n - 1 ? jobs.length - Math.min(n, jobs.length) : 0 });
    }
  }
  return { state: !c.on ? "paused" : c.wait ? "limit" : "on", seats, plants };
}

// ---- the drawing: 2:1 projection, tiles of 32×16, a floor of 12×12 and walls 150 high ----
const OF_N = 12, OF_W = 150;
const ofAt = (x, y, z = 0) => [(x - y) * 32, (x + y) * 16 - z];
const ofPoly = (cls, ...pts) => `<polygon class="${cls}" points="${pts.map((p) => p.map((v) => +v.toFixed(1)).join(",")).join(" ")}"/>`;
const ofWallR = (cls, x0, x1, z0, z1) => ofPoly(cls, ofAt(x0, 0, z0), ofAt(x1, 0, z0), ofAt(x1, 0, z1), ofAt(x0, 0, z1));
const ofWallL = (cls, y0, y1, z0, z1) => ofPoly(cls, ofAt(0, y0, z0), ofAt(0, y1, z0), ofAt(0, y1, z1), ofAt(0, y0, z1));
const ofBox = (kind, x0, y0, x1, y1, z0, z1) => `<g class="of-box of-${kind}">${ofPoly("t", ofAt(x0, y0, z1), ofAt(x1, y0, z1), ofAt(x1, y1, z1), ofAt(x0, y1, z1))}${ofPoly("l", ofAt(x0, y1, z0), ofAt(x1, y1, z0), ofAt(x1, y1, z1), ofAt(x0, y1, z1))}${ofPoly("r", ofAt(x1, y0, z0), ofAt(x1, y1, z0), ofAt(x1, y1, z1), ofAt(x1, y0, z1))}</g>`;
function ofDesk(x, y, on) {
  const face = (cls, a, b, z0, z1) => ofPoly(cls, ofAt(x + a, y - 1.2, z0), ofAt(x + b, y - 1.2, z0), ofAt(x + b, y - 1.2, z1), ofAt(x + a, y - 1.2, z1));
  return `<g${on ? ' class="of-on"' : ""}>${ofBox("leg", x - .7, y - 1.9, x - .55, y - .8, 0, 20)}${ofBox("leg", x + 1.25, y - 1.9, x + 1.4, y - .8, 0, 20)}${ofBox("desk", x - .8, y - 2, x + 1.5, y - .7, 20, 25)}${ofBox("mon", x + .3, y - 1.5, x + .5, y - 1.3, 25, 32)}${ofBox("mon", x - .3, y - 1.4, x + 1.2, y - 1.2, 31, 58)}${face("of-scr", -.2, 1.1, 34, 55)}${on ? [[49, .75], [43, .4], [37, .6]].map(([z, b], i) => face("of-code" + (i === 2 ? " of-line" : ""), -.05, b, z, z + 3)).join("") : ""}</g>`;
}
function ofPlant(x, y) {
  const [a, b] = ofAt(x, y, 22);
  return ofBox("pot", x - .35, y - .35, x + .35, y + .35, 0, 20) + `<path class="of-leaf" d="M${a} ${b}c-26-8-24-34-20-42 14 6 20 22 20 42Zm0 0c-4-24 2-44 10-52 10 16 4 40-10 52Zm0 0c6-18 18-28 30-28-2 16-14 28-30 28Z"/>`;
}
// The whiteboard: a note per story, in the four groups of the board; the blocked ones, in red, with what is still to do.
const OF_NOTES = 8; // the ones that fit in a group: how many there are is said as text
function ofBoard(p) {
  let s = ofWallR("of-bd", 3, 9, 50, 120);
  if (p) CR_COLS.forEach((k, i) => [...(i ? [] : p.blocked.map(() => "blocked")), ...p.cols[k.id].map(() => k.id)].slice(0, OF_NOTES).forEach((cls, j) => {
    const x = 3.3 + i * 1.42 + (j % 2) * .58, z = 108 - Math.floor(j / 2) * 13; s += ofWallR("of-n-" + cls, x, x + .46, z - 9, z);
  }));
  return s;
}
// The tray at the door: a paper per thing that waits for you, up to a pile that still looks like one, and a "!" over it.
const OF_PAPERS = 6;
function ofTray(n) {
  const [x, y] = OF_TRAY, papers = Math.min(n, OF_PAPERS), [a, b] = ofAt(x, y - .8, 38 + papers * 5);
  let s = ofBox("leg", x - .8, y - 1.6, x + .8, y, 0, 18) + ofBox("desk", x - .9, y - 1.7, x + .9, y + .1, 18, 23) + ofBox("tray" + (n ? " full" : ""), x - .6, y - 1.4, x + .6, y - .2, 23, 27);
  for (let i = 0; i < papers; i++) s += ofBox("paper", x - .45 + i * .06, y - 1.25, x + .4 + i * .06, y - .35, 27 + i * 5, 30 + i * 5);
  return s + (n ? `<path class="of-bang" d="M${a} ${b - 20}v11m0 8v.1"/>` : "");
}
function ofShell(limit) {
  const N = OF_N, W = OF_W, [kx, ky] = ofAt(0, 10.6, 92), [sx, sy] = ofAt(0, 2.4, 112);
  let s = ofPoly("of-edge", ofAt(0, N), ofAt(N, N), ofAt(N, N, -10), ofAt(0, N, -10)) + ofPoly("of-edge2", ofAt(N, 0), ofAt(N, N), ofAt(N, N, -10), ofAt(N, 0, -10)) + ofPoly("of-fl", ofAt(0, 0), ofAt(N, 0), ofAt(N, N), ofAt(0, N));
  for (let x = 0; x < N; x += 2) for (let y = 0; y < N; y += 2) if (((x + y) / 2) % 2) s += ofPoly("of-fl2", ofAt(x, y), ofAt(x + 2, y), ofAt(x + 2, y + 2), ofAt(x, y + 2));
  s += ofWallL("of-wl", 0, N, 0, W) + ofWallR("of-wr", 0, N, 0, W) + ofWallL("of-band", 0, N, W - 7, W) + ofWallR("of-band", 0, N, W - 7, W);
  s += ofWallL("of-win", 1.4, 4.4, 62, 126) + `<circle class="of-sun" cx="${sx}" cy="${sy}" r="9"/>` + ofWallL("of-win", 6, 9, 62, 126);
  s += `<ellipse class="of-clock${limit ? " hot" : ""}" cx="${kx}" cy="${ky}" rx="15" ry="19"/><path class="of-hand" d="M${kx} ${ky}v-10M${kx} ${ky}l6 5"/>`;
  return s + ofPoly("of-rug", ofAt(4.2, 4.2), ofAt(11.8, 4.2), ofAt(11.8, 11.8), ofAt(4.2, 11.8));
}
// Leaves in `box` one child per item, in order: [key, sig, make]. The one that had that key stays where it is, untouched while its
// sig is the same; make(old) gives the new one, or `old` itself brought up to date.
function ofKeep(box, items) {
  const was = new Map([...box.children].map((x) => [x.ofKey, x]));
  const now = items.map(([key, sig, make]) => { const old = was.get(key); if (old?.ofSig === sig) return old; const x = make(old); x.ofKey = key; x.ofSig = sig; return x; });
  for (const x of [...box.children]) if (!now.includes(x)) x.remove();
  now.forEach((x, i) => { if (box.children[i] !== x) box.insertBefore(x, box.children[i] || null); });
}
const ofArt = (key, markup) => [key, markup, () => crSvgG("", markup)];
// A desk and its character, that is the same one whatever it does.
function ofWorker(seat, x, y) {
  const [a, b] = ofAt(x, y), desk = ofDesk(x, y, seat.pose === "work") + `<ellipse class="of-shadow" cx="${a}" cy="${b + 1}" rx="22" ry="8"/>`;
  return [seat.id, seat.pose, (old) => {
    const g = old || crSvgG("", ""), who = old?.lastChild || crSvgG("", "");
    if (old) crPosed(who, seat.role, seat.pose);
    else {
      const face = crFace(seat.role, seat.pose); who.setAttribute("class", face.getAttribute("class")); who.append(...face.childNodes);
      who.querySelector(".life").append(crSvgG("tick", `<path d="M8-9.5l2.2 2.2L14-11"/>`)); who.style.setProperty("--at", `${-.67 * Object.keys(OF_CELL).indexOf(seat.id)}s`);
      who.setAttribute("transform", `translate(${a - 26.4} ${b - 45}) scale(2.4)`); g.append(who); // with its feet on the tile
    }
    ofKeep(g, [ofArt("desk", desk), ["who", "", () => who]]); return g;
  }];
}
// From back to front, so what is nearer covers what is behind.
function ofScene(svg, { state, seats, plants, sprint, pending }) {
  const things = [[1.4, 1.4, ofArt("plant", ofPlant(1.4, 1.4))], [...OF_TRAY, ofArt("tray", ofTray(pending))]];
  for (const role of plants) { const [x, y] = OF_CELL[role]; things.push([x, y, ofArt("plant:" + role, ofPlant(x, y - .8))]); }
  for (const seat of seats) { const [x, y] = OF_CELL[seat.id]; things.push([x, y, ofWorker(seat, x, y)]); }
  things.sort((p, q) => p[0] + p[1] - q[0] - q[1]);
  ofKeep(svg, [ofArt("shell", ofShell(state === "limit")), ofArt("board", ofBoard(sprint)), ...things.map((t) => t[2]),
    ...(state === "paused" ? [ofArt("dim", ofPoly("of-dim", ofAt(0, 0, OF_W), ofAt(OF_N, 0, OF_W), ofAt(OF_N, 0, -10), ofAt(OF_N, OF_N, -10), ofAt(0, OF_N, -10), ofAt(0, OF_N, OF_W)))] : [])]);
}

// ---- when it moves: only the rooms on screen (.moving), and none while this tab of the browser is hidden ----
const ofRooms = new Map(), OF_PARTY = 2400; // "size:project" -> its room; and how long a celebration stays, also when nothing moves
let ofEye = null;
function ofMove(room) {
  const on = !!room.ofSeen && !document.hidden; room.classList.toggle("moving", on);
  if (!on) return room.classList.remove("party");
  if (!room.ofDue) return;
  room.ofDue = false; room.classList.add("party"); clearTimeout(room.ofEnd); room.ofEnd = setTimeout(() => room.classList.remove("party"), OF_PARTY);
}
// Again for one that was taken out of the page and comes back: out of it, it is not watched.
function ofWatch(room) {
  if (!ofEye) {
    ofEye = new IntersectionObserver((list) => { for (const { target: r, isIntersecting } of list) { r.ofSeen = isIntersecting && r.isConnected; if (!r.isConnected) ofEye.unobserve(r); ofMove(r); } });
    document.addEventListener("visibilitychange", () => { for (const box of ofRooms.values()) ofMove(box.firstChild); });
  }
  ofEye.observe(room);
}

// ---- the room with its names ----
const OF_STATE = { paused: ["pause", "crew.st_off"], limit: ["hourglass", "crew.st_waiting"] };
const ofName = (s) => OF_NAME[s.role] + (s.n ? " " + s.n : "");
const ofDoing = (c, s) => (!s.job ? L("crew.idle") : s.active ? crJob(c, s.job) : L("crew.half_done", { t: crJob(c, s.job) }));
// size: "full", with names and a way into each task, or "small", only the drawing (whoever uses it writes its state as text).
// over: what goes on top of a small one, as items of ofKeep. The room of a project is the same one while it is on the page.
// hue: the project's colour. open(chat): what a desk with work does. go("board" | "wait"): to the sprint, or to what waits for you.
function crOffice(c, { size = "full", hue = 212, open, go, over = [] } = {}) {
  const data = { ...ofSeats(c), sprint: crProgress(c), pending: c.pending || 0 }, key = `${size}:${c.project}`, done = c.done ?? c.stories.filter((s) => s.state === "done").length;
  let box = ofRooms.get(key);
  if (!box?.isConnected) {
    box = el("div", "of-office " + size); const svg = document.createElementNS(SVGNS, "svg"), room = el("div", "of-room");
    svg.setAttribute("viewBox", "-400 -160 800 560"); svg.setAttribute("aria-hidden", "true"); svg.ofKey = "svg"; svg.ofSig = ""; room.append(svg); box.append(room);
    if (size !== "small") box.append(el("ul", "of-list"));
    ofRooms.set(key, box); ofWatch(room);
  } else if (done > box.ofDone) { box.firstChild.ofDue = true; ofMove(box.firstChild); } // one more than the last time it was drawn: never when it opens
  box.ofDone = done; box.style.setProperty("--td-hue", hue);
  const room = box.firstChild, svg = room.firstChild, items = [["svg", ""]], rows = []; ofScene(svg, data);
  if (size === "small") { ofKeep(room, [...items, ...over]); return pjStay(box); }
  if (OF_STATE[data.state]) { const [icon, text] = OF_STATE[data.state]; items.push(["state", L(text), () => { const p = el("p", "of-state " + data.state); p.append(oct(icon), document.createTextNode(L(text))); return p; }]); }
  // The whiteboard and the tray: a button when there is somewhere to go, with its row in the list as the desks.
  const thing = (k, cls, { name, tag, text, more, go: to }, at) => {
    const said = `${name}: ${text}`, sig = JSON.stringify([said, tag, to, cls]), make = (id, c2) => (to ? pjButton(id + k, c2, [], () => go?.(k)) : el("div", c2));
    items.push([k, sig, () => {
      const b = make("o:", cls), t = el("span", "of-tag num"); b.setAttribute("aria-label", to ? `${said}. ${to}` : said); if (!to) { b.tabIndex = 0; b.setAttribute("role", "img"); b.dataset.k = "o:" + k; }
      t.append(el("b", null, tag)); if (more) t.append(more); b.append(t); if (at) ofPlace(b, at); return b;
    }]);
    rows.push([k, sig, () => { const row = make("ol:", "of-row"), li = el("li"); row.append(el("b", null, name), el("span", "num " + (to ? "of-link" : "muted"), text)); li.append(row); return li; }]);
  };
  thing("board", "of-board", ofSprintSaid(c, data.sprint));
  for (const s of data.seats) {
    const name = ofName(s), text = ofDoing(c, s), more = s.more ? L("crew.more_jobs", { n: s.more }) : "", said = `${name}: ${text}${more && `, ${more}`}`, sig = JSON.stringify([said, s.job?.chat]);
    const head = () => { const b = el("b", "num", name); if (more) b.append(el("span", "of-more", more)); return b; };
    const make = (k, cls) => (s.job ? pjButton(k + s.id, cls, [], () => open?.(s.job.chat)) : el("div", cls));
    items.push([s.id, sig, () => {
      const seat = make("o:", "of-seat"), tag = el("span", "of-tag"); ofPlace(seat, OF_CELL[s.id]);
      seat.setAttribute("aria-label", s.job ? `${said}. ${L("crew.open_task")}` : said);
      if (!s.job) { seat.tabIndex = 0; seat.setAttribute("role", "img"); seat.dataset.k = "o:" + s.id; }
      tag.append(head(), el("small", null, text)); seat.append(tag); return seat;
    }]);
    rows.push([s.id, sig, () => { const row = make("ol:", "of-row"), li = el("li"); row.append(head(), el("span", s.job ? "of-link" : "muted", text)); li.append(row); return li; }]);
  }
  const n = data.pending;
  thing("wait", "of-seat of-wait" + (n ? " full" : ""), { name: L("crew.tray"), tag: n ? L("crew.tray_n", { n }) : L("crew.tray_empty"), text: n ? cmCount("landing.one_pending", "landing.n_pending", n) : L("crew.tray_none"), go: n && L("crew.tray_go") }, OF_TRAY);
  ofKeep(room, items); ofKeep(box.lastChild, rows); return pjStay(box);
}
function ofPlace(x, cell) { const [a, b] = ofAt(...cell); x.style.left = ((a + 400) / 8).toFixed(2) + "%"; x.style.top = ((b + 160) / 5.6).toFixed(2) + "%"; x.style.zIndex = cell[0] + cell[1]; }
// What the whiteboard says: the sprint, how far it is and how many stories each column has. Between two sprints there is no board to go to.
function ofSprintSaid(c, p) {
  const name = L("crew.board"), go = L("crew.board_go");
  if (!p) { const text = L(c.sprints.length ? "crew.no_open_sprint" : "crew.no_sprint"); return { name, tag: text, text, go: c.sprints.length ? "" : go }; }
  const cols = [...CR_COLS.map((k) => [k.id, k.icon, k.name, p.cols[k.id].length]), ...(p.blocked.length ? [["blocked", "alert", "crew.blocked", p.blocked.length]] : [])], more = el("small");
  for (const [id, icon, label, n] of cols) { const x = el("span", "c-" + id); x.title = L(label); x.append(oct(icon), document.createTextNode(n)); more.append(x); }
  return { name, tag: `${L("crew.sprint_n", { n: p.sprint.n })} · ${L("crew.done_of", { d: p.done, t: p.total })}`, more, go,
    text: `${L("crew.sprint_n", { n: p.sprint.n })}, ${L("crew.done_so_far", { d: p.done, t: p.total })}. ${cols.map(([, , label, n]) => `${L(label)}: ${n}`).join(", ")}` };
}

// ---- Office or List: which of the two you see, remembered in this browser ----
const OF_KEY = "panelCrewView";
let ofView = localStorage.getItem(OF_KEY) === "list" ? "list" : "office";
function ofSwitch() {
  const box = el("div", "of-switch"); box.setAttribute("role", "group"); box.setAttribute("aria-label", L("crew.view"));
  for (const [v, text] of [["office", "crew.view_office"], ["list", "crew.view_list"]]) {
    const b = pjButton("v:" + v, "btn", [L(text)], () => { ofView = v; localStorage.setItem(OF_KEY, v); for (const x of box.children) x.setAttribute("aria-pressed", String(x === b)); crPaint(); });
    b.setAttribute("aria-pressed", String(v === ofView)); box.append(b);
  }
  return box;
}
