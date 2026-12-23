// ---------- Preferences → Phone: the panel from the phone, over Tailscale ----------
const PHONE_STATE = { ready: "phone.is_off", missing: "phone.state_missing", stopped: "phone.state_stopped", https: "phone.state_https" };
let phoneInfo = null, phoneCode = null, phoneTick = null;
const phoneBtn = (text, cls, fn) => { const b = el("button", "btn sm" + (cls ? " " + cls : ""), text); b.type = "button"; b.onclick = () => fn(b); return b; };
async function loadPhone() {
  try { phoneInfo = await api("/api/phone"); } catch (e) { phoneInfo = { error: e.message }; }
  renderPhone();
}
// Runs one of its actions and draws what it answers.
async function phoneAct(b, path, body, then) {
  b.disabled = true;
  try { const r = await api("/api/phone/" + path, body || {}); then(r); renderPhone(r.warning || ""); }
  catch (e) { renderPhone(e.message); }
}
function phoneSteps() {
  const s = phoneInfo.state, ol = el("ol"), step = (key, code) => { const li = el("li", null, L(key)); if (code) li.append(" ", el("code", "mono", code)); ol.append(li); };
  if (s === "missing") step("phone.step_install");
  if (s !== "https") step("phone.step_login", IS_MAC ? "" : "sudo tailscale up");
  if (s !== "https" && !IS_MAC) step("phone.step_operator", "sudo tailscale set --operator=$USER");
  const li = el("li", null, L("phone.step_https") + " "), a = el("a", null, L("phone.open_tailscale_dns")); a.href = "https://login.tailscale.com/admin/dns"; a.target = "_blank"; a.rel = "noopener noreferrer"; li.append(a); ol.append(li);
  step("phone.step_phone");
  return ol;
}
function phoneQr({ size, path }) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS(svg.namespaceURI, "path");
  svg.setAttribute("viewBox", `-4 -4 ${size + 8} ${size + 8}`); svg.setAttribute("shape-rendering", "crispEdges"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", L("phone.qr_label"));
  p.setAttribute("d", path); p.setAttribute("fill", "#000"); svg.append(p);
  return svg;
}
function renderPhone(error = "") {
  const box = $("#pPhone"), i = phoneInfo; clearInterval(phoneTick);
  if (!i) return box.replaceChildren(el("div", "pcard phbox", L("common.loading")));
  const card = el("div", "pcard phbox"), head = el("div", "phhead" + (i.on ? " on" : "")), row = el("div", "phrow"), err = el("p", "pherr", error || i.error || ""); err.setAttribute("role", "alert");
  if (i.error) return box.replaceChildren(card), card.append(err);
  if (!i.on) phoneCode = null;
  head.append(oct(i.on ? "check-circle-fill" : "circle"), document.createTextNode(L(i.on ? "phone.is_on" : PHONE_STATE[i.state])));
  card.append(head);
  if (i.on) {
    card.append(el("span", "mono phaddr", "https://" + i.address), el("p", null, L("phone.on_hint", { who: i.owner })));
    row.append(phoneBtn(L("phone.pair_phone"), "primary", (b) => phoneAct(b, "code", {}, (r) => (phoneCode = r))),
      phoneBtn(L("phone.turn_off"), "", (b) => phoneAct(b, "off", {}, (r) => (phoneInfo = r))));
  } else if (i.state === "ready") {
    card.append(el("p", null, L("phone.off_hint")));
    row.append(phoneBtn(L("phone.turn_on"), "primary", (b) => phoneAct(b, "on", {}, (r) => (phoneInfo = r))));
  } else { card.append(phoneSteps()); row.append(phoneBtn(L("phone.check_again"), "", (b) => { b.disabled = true; loadPhone(); })); }
  card.append(row, err);
  const out = [card];
  if (phoneCode) {
    const pair = el("div", "pcard phbox"), body = el("div", "phpair"), text = el("div"), left = el("span", "phaddr");
    text.append(el("span", null, L("phone.scan")), el("span", null, L("phone.or_type")), el("span", "mono", phoneCode.code), left);
    body.append(phoneQr(phoneCode.qr), text); pair.append(body); out.push(pair);
    const tick = () => {
      const s = Math.round((phoneCode.until - Date.now()) / 1000);
      if (s <= 0 || !$("#prefsDlg").open) { phoneCode = null; return renderPhone(); }
      left.textContent = L("phone.expires_in", { t: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` });
    };
    phoneTick = setInterval(tick, 1000); tick();
  }
  if (i.devices.length) {
    const list = el("div", "pcard");
    for (const d of i.devices) {
      const r = el("div", "phdev"), t = el("div"), seen = el("small", null, L("phone.last_seen") + " "); seen.append(timeEl(d.seen));
      t.append(el("b", null, d.name === "?" ? L("phone.a_device") : d.name), seen);
      const b = phoneBtn(L("phone.forget"), "danger", (x) => phoneAct(x, "forget", { id: d.id }, (n) => (phoneInfo = n))); b.setAttribute("aria-label", `${L("phone.forget")}: ${d.name}`);
      r.append(oct("phone"), t, b); list.append(r);
    }
    out.push(list);
  }
  box.replaceChildren(...out);
}
$("#ptPhone").addEventListener("click", () => { renderPhone(); loadPhone(); });
// Said on every open page: nobody gets in without the person seeing it.
function phonePaired(name) {
  if (ON_PHONE) return;
  phoneCode = null; toast(L("phone.paired_toast", { n: name === "?" ? L("phone.a_device") : name }), 8000, "success");
  if ($("#prefsDlg").open && !$("#ppPhone").hidden) loadPhone();
}
