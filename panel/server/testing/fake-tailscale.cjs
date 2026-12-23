#!/usr/bin/env node
// Stands in for `tailscale`: its answers come from FAKE_TAILSCALE (a JSON file: { status, serve, denied }), which `serve` changes.
const fs = require("node:fs");
const file = process.env.FAKE_TAILSCALE, [cmd, ...args] = process.argv.slice(2);
const s = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { status: { BackendState: "Stopped" } };
const save = () => fs.writeFileSync(file, JSON.stringify(s));
s.serve ||= {};
if (cmd === "status") console.log(JSON.stringify(s.status));
else if (cmd === "serve" && args[0] === "status") console.log(JSON.stringify(s.serve));
else if (cmd === "serve") {
  if (s.denied) { console.error("Access denied: serve config denied\n\nUse 'sudo tailscale serve'."); process.exit(1); }
  const port = args.find((a) => a.startsWith("--https=")).slice(8), at = s.status.Self.DNSName.replace(/\.$/, "") + ":" + port;
  if (args.at(-1) === "off") { delete s.serve.TCP?.[port]; delete s.serve.Web?.[at]; }
  else { (s.serve.TCP ||= {})[port] = { HTTPS: true }; (s.serve.Web ||= {})[at] = { Handlers: { "/": { Proxy: args.at(-1) } } }; }
  save();
} else process.exit(2);
