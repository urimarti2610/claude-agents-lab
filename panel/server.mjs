#!/usr/bin/env node
// Claude panel: talk to Claude Code per project from a local web page.
//
// Each "task" (chat) is one Claude Code session in a project folder, driven
// through the Claude Agent SDK in streaming-input mode, so you can keep
// writing while it works. Permission requests and Claude's questions are
// answered from the page. Chats persist on disk and resume after restarts.
//
// Listens only on 127.0.0.1. Every request must carry a matching Host header
// (blocks DNS rebinding); POSTs also need a same-origin Origin (if sent) and a
// JSON body (blocks cross-site form posts). See server/router.mjs. The person's phone comes in through
// `tailscale serve` on this computer, only once they turn it on and pair it: see server/phone.mjs.
//
// This file only starts it. The code is in server/, and the page in index.html and web/.

import http from "node:http";
import { PORT } from "./server/config.mjs";
import { refreshProjects } from "./server/projects.mjs";
import { handle } from "./server/router.mjs";
import { afterListening, startJobs } from "./server/jobs.mjs";

const server = http.createServer(handle);
startJobs();

// Scan the projects once before answering, so the first page already has them.
await refreshProjects().catch(() => {});
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Panel en http://127.0.0.1:${PORT}`);
  afterListening();
});
