import { TAILSCALE, get, port, post } from "../testing/serve.mjs";
import { DEV, PORT } from "../testing/home.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const { createChat } = await import("../new-chat.mjs");
const config = await import("../config.mjs"); // whole: panelConfig is replaced on each save
const { portUse } = await import("../tailscale.mjs");
const HOST = "pc.net.ts.net", ME = "me@example.com";
const net = (more) => fs.writeFileSync(TAILSCALE, JSON.stringify({ status: { BackendState: "Running", Self: { DNSName: HOST + ".", UserID: 7 }, User: { 7: { LoginName: ME } }, CertDomains: [HOST] }, ...more }));
// What Tailscale's proxy passes on for a request of the phone.
const via = (more) => ({ host: HOST, origin: `https://${HOST}`, "x-forwarded-for": "100.64.0.2", "x-forwarded-host": HOST, "x-forwarded-proto": "https", "tailscale-user-login": ME, "user-agent": "Mozilla/5.0 (Linux; Android 16)", ...more });
const newCode = async () => (await post("/api/phone/code")).json();
async function paired() {
  const r = await post("/api/pair", { code: (await newCode()).code }, via());
  assert.equal(r.status, 200);
  return via({ cookie: r.headers["set-cookie"][0].split(";")[0] });
}
beforeEach(async () => { net(); assert.equal((await post("/api/phone/on")).json().on, true); });

test("off by default and after turning it off: the address answers nothing", async () => {
  const phone = await paired();
  assert.equal((await get("/api/state", phone)).status, 200);
  const off = (await post("/api/phone/off")).json();
  assert.equal(off.on, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(TAILSCALE, "utf8")).serve.TCP, {}, "no longer served");
  assert.equal((await get("/api/state", phone)).status, 403);
  assert.equal((await get("/", phone)).status, 403);
});

test("a device can't pass for this computer by writing its Host", async () => {
  for (const host of [`127.0.0.1:${PORT}`, `localhost:${PORT}`]) {
    assert.equal((await get("/api/state", via({ host }))).status, 403);
    assert.equal((await get("/api/state", { host, "x-forwarded-host": host })).status, 403);
    assert.equal((await get("/api/state", { host, "tailscale-user-login": ME })).status, 403);
  }
});

test("only through Tailscale, from the same account, never from Funnel", async () => {
  const phone = await paired();
  for (const bad of [{ "tailscale-user-login": "other@example.com" }, { "tailscale-user-login": "" }, { "tailscale-funnel-request": "?1" }, { "x-forwarded-for": "" }, { host: "evil.com" }, { host: HOST + ":8443" }])
    assert.equal((await get("/api/state", { ...phone, ...bad })).status, 403, JSON.stringify(bad));
});

test("without pairing: the page that asks for the code, the icons and nothing else", async () => {
  const page = await get("/", via({ "accept-language": "en-GB,en" }));
  assert.equal(page.status, 200);
  assert.match(page.text, /Connect to Claude Panel/);
  assert.match(page.headers["content-security-policy"], /default-src 'self'/);
  assert.ok(!page.text.includes("I18N"), "not the panel");
  assert.equal((await get("/icon.svg", via())).status, 200);
  for (const p of ["/api/state", "/api/events", "/vendor/xterm.js", "/api/phone"]) assert.equal((await get(p, via())).status, 401, p);
  for (const p of ["/api/chats", "/api/upload", "/api/phone/code"]) assert.equal((await post(p, {}, via())).status, 401, p);
  assert.equal((await get("/api/state", via({ cookie: "__Host-panel=nope" }))).status, 401);
});

test("a code works once, and a few wrong ones spend it", async () => {
  const { code, qr } = await newCode();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.ok(qr.size > 20 && qr.path.startsWith("M0 0h1v1h-1z"));
  assert.equal((await post("/api/pair", { code })).status, 404, "this computer has nothing to pair");
  assert.equal((await post("/api/pair", { code }, via({ origin: "https://evil.com" }))).status, 403);
  const ok = await post("/api/pair", { code: code.toLowerCase() }, via());
  assert.match(ok.headers["set-cookie"][0], /^__Host-panel=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
  assert.equal((await post("/api/pair", { code }, via())).status, 403, "spent");
  const next = (await newCode()).code;
  for (let i = 0; i < 5; i++) assert.equal((await post("/api/pair", { code: "AAAA-AAAA" }, via())).status, 403);
  assert.equal((await post("/api/pair", { code: next }, via())).status, 403, "five wrong ones");
});

test("the cookie is not kept, only its hash", async () => {
  const token = (await paired()).cookie.split("=")[1];
  assert.ok(config.panelConfig.phone.devices.at(-1).hash);
  assert.ok(!JSON.stringify(config.panelConfig).includes(token));
  assert.ok(!(await get("/api/phone")).text.includes("hash"));
});

test("a paired phone uses the panel, but not what belongs to the computer", async () => {
  fs.mkdirSync(path.join(DEV, "app"), { recursive: true });
  const phone = await paired(), chat = createChat({ name: "app", path: path.join(DEV, "app") }, "Hola", "default"), at = `/api/chats/${chat.id}`;
  assert.match((await get("/", phone)).text, /I18N/);
  assert.equal((await get("/pair", phone)).status, 302);
  assert.equal((await post(at + "/rename", { title: "Desde el móvil" }, phone)).status, 200);
  assert.equal((await post(at + "/rename", { title: "x" }, { ...phone, origin: "https://evil.com" })).status, 403);
  assert.equal((await post(at + "/rename", { title: "x" }, { ...phone, origin: `http://127.0.0.1:${PORT}` })).status, 403, "the Origin has to be the phone's address");
  for (const p of [at + "/term", "/api/dirs", "/api/editors", "/api/phone", `/api//chats/${chat.id}/term/`]) assert.equal((await get(p, phone)).status, 403, p);
  for (const p of [at + "/term/input", at + "/terminal", at + "/open-file", "/api/editor", at + "/quality/save", at + "/quality/trust", "/api/projects/quality/save", "/api/stop", "/api/restart", "/api/update", "/api/open", "/api/setup/root",
    "/api/projects/delete", "/api/tools", "/api/mcp/global", "/api/jira/config", "/api//jira/config/", "/api/figma/config", "/api/phone/code", "/api/phone/on"]) assert.equal((await post(p, {}, phone)).status, 403, p);
});

test("removing a phone cuts what it has open", async () => {
  const phone = await paired();
  const cut = new Promise((r) => http.get({ host: "127.0.0.1", port, path: "/api/events", headers: phone }, (res) => { assert.equal(res.statusCode, 200); res.on("error", () => {}).on("close", () => r("cut")).resume(); }));
  await new Promise((r) => setTimeout(r, 100));
  const { devices } = (await get("/api/phone")).json();
  assert.equal(devices.at(-1).name, "Android");
  assert.equal((await post("/api/phone/forget", { id: devices.at(-1).id })).status, 200);
  assert.equal(await Promise.race([cut, new Promise((r) => setTimeout(r, 2000, "still open"))]), "cut");
  assert.equal((await get("/api/state", phone)).status, 401);
  assert.equal((await post("/api/phone/forget", { id: "nope" })).status, 404);
});

test("what is missing in Tailscale, and a refusal, are said", async () => {
  await post("/api/phone/off");
  net({ denied: true });
  const r = await post("/api/phone/on");
  assert.equal(r.status, 409);
  assert.match(r.json().error, /--operator=\$USER/);
  fs.writeFileSync(TAILSCALE, JSON.stringify({ status: { BackendState: "NeedsLogin" } }));
  assert.equal((await get("/api/phone")).json().state, "stopped");
  fs.writeFileSync(TAILSCALE, JSON.stringify({ status: { BackendState: "Running", Self: { DNSName: HOST + ".", UserID: 7 }, User: { 7: { LoginName: ME } } } }));
  assert.equal((await get("/api/phone")).json().state, "https");
});

test("someone else's served port is left alone, and a public one is never ours", async () => {
  const other = { TCP: { 443: { HTTPS: true } }, Web: { [HOST + ":443"]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } } };
  await post("/api/phone/off");
  net({ serve: other });
  assert.equal((await post("/api/phone/on")).json().address, HOST + ":8443");
  assert.deepEqual(JSON.parse(fs.readFileSync(TAILSCALE, "utf8")).serve.Web[HOST + ":443"], other.Web[HOST + ":443"]);
  const ours = { TCP: { 443: { HTTPS: true } }, Web: { [HOST + ":443"]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${PORT}` } } } } };
  assert.equal(portUse(ours, HOST, 443), "ours");
  assert.equal(portUse({ ...ours, AllowFunnel: { [HOST + ":443"]: true } }, HOST, 443), "taken");
  assert.equal(portUse({ Foreground: { a: other } }, HOST, 443), "taken");
});

test("a phone stays paired: however long it was away, and its cookie is renewed on each visit", async () => {
  const phone = await paired(), d = config.panelConfig.phone.devices.at(-1);
  d.seen = d.created = Date.now() - 1000 * 86_400_000;
  assert.equal((await get("/api/paired", phone)).status, 200);
  const r = await get("/", phone);
  assert.match(r.text, /I18N/);
  assert.ok(r.headers["set-cookie"][0].startsWith(phone.cookie + "; ") && /SameSite=Lax; Max-Age=34560000/.test(r.headers["set-cookie"][0]));
  assert.ok((await get("/api/phone")).json().devices.some((x) => x.id === d.id && Date.now() - x.seen < 60_000));
  assert.equal((await get("/api/paired", via())).status, 401);
  assert.equal((await get("/api/paired")).status, 404);
});
