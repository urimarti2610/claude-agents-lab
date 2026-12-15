// ---------- Open ports (topbar button, in a dialog) ----------
// What listens on this machine, grouped by ~/dev project, with a button to close each one.
let portsBusy = false;
async function loadPorts() {
  if (portsBusy) return;
  portsBusy = true; $("#portsRefresh").classList.add("busy");
  try { renderPorts(await api("/api/ports")); }
  catch (e) { $("#sbPortList").replaceChildren(el("div", "jnote", e.message)); }
  finally { portsBusy = false; $("#portsRefresh").classList.remove("busy"); }
}
// "node …/node_modules/vite/bin/vite.js" → "vite", "python3 -m http.server 8000" → "http.server", "node server.mjs" → "server.mjs".
const RUNTIMES = /^(node|nodejs|bun|deno|python[\d.]*|ruby|php|java|npx|pnpm|npm|yarn|uv|uvx|tsx|ts-node)$/;
function progName(p) {
  const args = String(p.cmd || "").split(/\s+/).filter(Boolean);
  const base = (x) => x.replace(/\/+$/, "").split("/").pop();
  if (!args.length) return p.name || "?";
  const bin = base(args[0]);
  if (!RUNTIMES.test(bin)) return bin;
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === "-m" && args[i + 1]) return args[i + 1];
    if (a === "run" || a === "exec" || a === "x") continue;
    if (a.startsWith("-")) continue;
    const pkg = a.match(/node_modules\/(?:\.bin\/([^/]+)|(@[^/]+\/[^/]+|[^/]+))/);
    const name = pkg ? pkg[1] || pkg[2].replace(/^@[^/]+\//, "") : base(a);
    const sub = args[i + 1];
    return sub && /^(dev|start|serve|preview|watch|server|run)$/.test(sub) ? `${name} ${sub}` : name;
  }
  return bin;
}
function renderPorts({ ports }) {
  const box = $("#sbPortList");
  // Only what you can close from here: no system services (root's) and not the panel itself.
  const mine = ports.filter((p) => p.kind !== "system" && !p.self);
  const cnt = $("#cntPorts"); cnt.textContent = mine.length; cnt.hidden = !mine.length;
  if (!mine.length) { box.replaceChildren(el("div", "ptempty", L("ports.nothing_open_can_close"))); return; }
  const groups = new Map();
  for (const p of mine) {
    const k = p.project || "\u0000other";
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const out = [];
  for (const [k, rows] of groups) {
    const g = el("section", "ptgrp"), h = el("header");
    const other = k === "\u0000other";
    h.append(oct(other ? "terminal" : "repo"), el("span", "gname", other ? L("ports.outside_d", { d: state.root || "~/dev" }) : k), el("span", "gcount", String(rows.length)));
    // A compose project: stop all of it (its database and other containers too), not just one port.
    const compose = [...new Set(rows.map((p) => p.container?.compose).filter(Boolean))];
    if (compose.length === 1 && rows.filter((p) => p.kind === "container").length > 1) {
      const b = armedButton(L("ports.stop_all"), L("ports.stop_n", { n: compose[0] }), () => closePort({ port: rows[0].port, compose: compose[0] }), "linkbtn");
      b.title = L("ports.stops_every_container_n_docker", { n: compose[0] });
      h.append(b);
    }
    const ul = el("ul", "ptlist");
    for (const p of rows) ul.append(portRow(p));
    g.append(h, ul); out.push(g);
  }
  box.replaceChildren(...out);
}
function portRow(p) {
  const li = el("li", "ptrow");
  const a = el("a", "ptnum", String(p.port));
  a.href = `http://localhost:${p.port}/`; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = L("ports.open_browser");
  const name = el("span", "ptname");
  name.append(el("b", "", p.kind === "container" ? p.container.service || p.container.name : progName(p)));
  if (p.exposed) { const t = el("span", "pttag warn"); t.append(oct("globe"), L("ports.network")); t.title = L("ports.listens_every_interface_other_machines"); name.append(t); }
  const sub = el("span", "ptsub");
  if (p.kind === "container") {
    const img = p.container.image.replace(/^.*\//, "");
    sub.append(oct("cpu"), el("span", "mono", img + (p.container.inner !== p.port ? " → :" + p.container.inner : "")));
    li.title = `${p.container.name} (${p.container.id})\n${p.container.image}`;
  } else {
    if (p.task) {
      const t = el("button", "", p.task.title); t.type = "button"; t.title = L("ports.open_task");
      t.onclick = () => { openChat(p.task.id); location.hash = p.task.id; };
      sub.append(oct("comment-discussion"), t);
    } else if (p.worktree) sub.append(oct("git-branch"), el("span", "mono", p.worktree));
    else {
      const root = p.project ? `${state.root || "~/dev"}/${p.project}` : "";
      const rel = root && p.cwd.startsWith(root) ? p.cwd.slice(root.length).replace(/^\//, "") : p.cwd;
      sub.append(oct("file-directory"), el("span", "mono", rel ? rel + "/" : L("ports.project_root")));
    }
    li.title = `pid ${p.pid} · ${p.cwd}\n${p.cmd}`;
  }
  li.append(a, name, closeButton(p), sub);
  return li;
}
// Icon button that asks once ("¿Cerrar?") before acting, like armedButton.
function ptAction(icon, confirm, fn, title) {
  const b = el("button", "ptact"); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.append(oct(icon));
  let t;
  const reset = () => { b.classList.remove("armed"); b.replaceChildren(oct(icon)); };
  b.onclick = async () => {
    if (!b.classList.contains("armed")) { b.classList.add("armed"); b.textContent = confirm; clearTimeout(t); t = setTimeout(reset, 4000); return; }
    clearTimeout(t); b.disabled = true;
    if ((await fn(b)) === false) { b.disabled = false; reset(); }
  };
  return b;
}
function closeButton(p) {
  const ct = p.kind === "container";
  return ptAction(ct ? "square" : "x", ct ? L("ports.stop") : L("ports.close"), async (b) => {
    const r = await closePort(ct ? { port: p.port, container: p.container.id } : { port: p.port, pid: p.pid });
    if (r === "still") {
      // It ignored SIGTERM: offer kill -9 in the same place.
      const f = armedButton(L("ports.force"), L("ports.kill_9"), () => closePort({ port: p.port, pid: p.pid, force: true }), "ptact force");
      f.title = L("ports.did_not_close_gracefully_forcing");
      b.replaceWith(f);
      return;
    }
    return r;
  }, ct ? L("ports.stops_container_n", { n: p.container.name }) : L("ports.closes_process_n_pid_pid", { n: progName(p), pid: p.pid }));
}
async function closePort(body) {
  try {
    const r = await api("/api/ports/close", body);
    if (r.still) { toast(L("ports.process_still_port_p", { p: body.port }), "warning"); return "still"; }
    toast(body.compose ? L("ports.n_stopped", { n: body.compose }) : L("ports.port_p_closed", { p: body.port }));
  } catch (e) { toast(e.message, "error"); loadPorts(); return false; }
  loadPorts();
}
$("#portsRefresh").onclick = loadPorts;
$("#portsBtn").onclick = () => { $("#portsDlg").showModal(); loadPorts(); };
// The count on the button stays fresh while the window is in front.
loadPorts();
setInterval(() => { if (!document.hidden) loadPorts(); }, 15_000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) loadPorts(); });

