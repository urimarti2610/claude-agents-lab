// Where the money goes: reads Claude Code's own history on this machine
// (~/.claude/projects/**/*.jsonl) and splits the cost by folder, MCP server,
// skill, question and context. Nothing leaves the machine; amounts are
// estimates at API prices (on a Max plan they are what it would have cost).
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

// $ per million tokens. read: cache read; omitted read = 0.1 x input.
const PRICES = [
  ["claude-fable-5-2", { in: 8, out: 40, read: 0.2 }],
  ["claude-mythos-5-2", { in: 8, out: 40, read: 0.2 }],
  ["claude-fable-5", { in: 10, out: 50 }],
  ["claude-mythos-5", { in: 10, out: 50 }],
  ["claude-opus-5-5", { in: 4, out: 20, read: 0.2 }],
  ["claude-opus-5", { in: 5, out: 25 }],
  ["claude-opus-4", { in: 5, out: 25 }],
  ["claude-sonnet-5-5", { in: 2, out: 10, read: 0.1 }],
  ["claude-sonnet-5", { in: 2, out: 10 }],
  ["claude-sonnet-4", { in: 3, out: 15 }],
  ["claude-haiku-5-5", { in: 0.1, out: 0.5 }],
  ["claude-haiku-4", { in: 1, out: 5 }],
];
function price(model) {
  const hit = PRICES.find(([p]) => model?.startsWith(p));
  const p = hit ? hit[1] : { in: 4, out: 20 };
  return { in: p.in, out: p.out, read: p.read ?? p.in * 0.1, w5: p.in * 1.25, w1: p.in * 2 };
}
const M = 1e6;
// Rough token count of text: Claude's tokenizer averages ~4 characters per token.
const tok = (s) => Math.round((typeof s === "string" ? s.length : JSON.stringify(s ?? "").length) / 4);
const norm = (s) => String(s).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
// mcp__claude_ai_Gmail__send_message -> claude_ai_Gmail
const mcpServer = (name) => (name?.startsWith("mcp__") ? norm(name.slice(5).split("__")[0]) : null);

function promptText(content) {
  let s = typeof content === "string" ? content : Array.isArray(content) ? content.filter((b) => b?.type === "text").map((b) => b.text).join("\n") : "";
  const cmd = s.match(/<command-name>\/?([^<]+)<\/command-name>/);
  if (cmd) {
    const args = s.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1]?.trim();
    return { text: "/" + cmd[1].trim() + (args ? " " + args : ""), command: cmd[1].trim() };
  }
  if (/^\s*<task-notification>/.test(s)) return { text: "", notice: true };
  s = s.replace(/<([a-z-]+)>[\s\S]*?<\/\1>/g, "").trim();
  return { text: s };
}
const isPrompt = (r) => {
  if (r.type !== "user" || r.isMeta || r.isCompactSummary || r.isSidechain) return false;
  const c = r.message?.content;
  if (typeof c === "string") return !c.startsWith("<local-command-stdout>") && !c.startsWith("Caveat:");
  return Array.isArray(c) && c.some((b) => b?.type === "text") && !c.some((b) => b?.type === "tool_result");
};

function newTurn(ts, text, cwd) {
  return { ts, text: String(text || "").slice(0, 160), cwd, cost: 0, parts: { in: 0, out: 0, read: 0, write: 0 }, models: {}, tokens: { in: 0, out: 0, read: 0, write: 0 }, req: 0, maxCtx: 0, tools: {}, skills: [], sub: {}, fixed: {} };
}
const addTool = (turn, name, calls, resTok = 0, resCost = 0) => {
  const t = (turn.tools[name] ||= [0, 0, 0]);
  t[0] += calls;
  t[1] += resTok;
  t[2] += resCost;
};

// One transcript file -> its turns (a turn = one question and all the work it set off).
async function parseFile(file, { sub = false } = {}) {
  const turns = [];
  const session = { compactions: 0, entrypoint: "", fixed: {}, mcpConnected: [], skillsListed: 0, cwd: "" };
  let turn = null;
  const msgs = new Map(); // message.id -> { turn, cost, ... } (records repeat while streaming)
  const toolUse = new Map(); // tool_use id -> { turn, name }
  const pending = []; // tool results living in the context: { turn, name, tokens, at, model }
  const deferred = new Map(); // deferred tool name -> tokens of its listing line
  const mcpInstr = new Map(); // server -> tokens of its instructions
  let skills = 0, agents = 0, base = 0;
  let reqs = 0, model = "";
  const fixedNow = () => {
    const out = {};
    for (const [n, t] of deferred) {
      const k = mcpServer(n) ? "mcp:" + mcpServer(n) : "tools";
      out[k] = (out[k] || 0) + t;
    }
    for (const [s, t] of mcpInstr) out["mcp:" + s] = (out["mcp:" + s] || 0) + t;
    if (skills) out.skills = skills;
    if (agents) out.agents = agents;
    if (base) out.base = base;
    return out;
  };
  let fixed = {};
  const settle = () => {
    for (const p of pending.splice(0)) {
      const pr = price(p.model || model);
      const cost = (p.tokens * (pr.w5 + pr.read * Math.max(0, reqs - p.at))) / M;
      addTool(p.turn, p.name, 0, p.tokens, cost);
    }
  };
  const ensureTurn = (r) => (turn ||= (turns.push(newTurn(r.timestamp, "", r.cwd)), turns.at(-1)));

  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    // Cheap skip of heavy records that say nothing about cost.
    if (line.startsWith('{"type":"api-request-blob"') || line.startsWith('{"type":"file-history-snapshot"') || line.startsWith('{"type":"data-flow')) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (r.cwd && !session.cwd) session.cwd = r.cwd;
    if (r.entrypoint && !session.entrypoint) session.entrypoint = r.entrypoint;
    switch (r.type) {
      case "api-request-shape": {
        const sh = r.shape || {};
        base = tok(sh.system) + tok(sh.tools);
        fixed = fixedNow();
        break;
      }
      case "attachment": {
        const a = r.attachment || {};
        if (a.type === "deferred_tools_delta") {
          (a.addedNames || []).forEach((n, i) => deferred.set(n, tok(a.addedLines?.[i] ?? n)));
          (a.removedNames || []).forEach((n) => deferred.delete(n));
        } else if (a.type === "mcp_instructions_delta") {
          (a.addedNames || []).forEach((n, i) => mcpInstr.set(norm(n), tok(a.addedBlocks?.[i] ?? "")));
          (a.removedNames || []).forEach((n) => mcpInstr.delete(norm(n)));
        } else if (a.type === "skill_listing") {
          skills = tok(a.content);
          session.skillsListed = a.skillCount || a.names?.length || session.skillsListed;
        } else if (a.type === "agent_listing_delta") {
          agents += tok(a.addedLines);
        } else if (a.type === "queued_command" && a.prompt && turn) {
          turn.text ||= String(a.prompt).slice(0, 160);
        } else break;
        fixed = fixedNow();
        break;
      }
      case "system":
        if (r.subtype === "compact_boundary") {
          settle();
          session.compactions++;
        }
        break;
      case "user": {
        if (isPrompt(r)) {
          const p = promptText(r.message.content);
          if (!p.text && !p.command && !p.notice) break;
          turn = newTurn(r.timestamp, p.text, r.cwd);
          if (p.notice) turn.notice = true;
          if (p.command) turn.skills.push(p.command);
          turns.push(turn);
          break;
        }
        const c = r.message?.content;
        if (!Array.isArray(c)) break;
        for (const b of c) {
          if (b?.type !== "tool_result") continue;
          const u = toolUse.get(b.tool_use_id);
          if (!u) continue;
          pending.push({ turn: u.turn, name: u.name, tokens: tok(b.content), at: reqs, model });
        }
        break;
      }
      case "assistant": {
        const m = r.message;
        if (!m?.usage) break;
        const t = ensureTurn(r);
        model = m.model && m.model !== "<synthetic>" ? m.model : model;
        if (m.model === "<synthetic>") break;
        const u = m.usage;
        const pr = price(model);
        const fast = u.speed === "fast" ? 2 : 1;
        const cw = u.cache_creation || {};
        const w1 = cw.ephemeral_1h_input_tokens || 0;
        const w5 = (cw.ephemeral_5m_input_tokens ?? (u.cache_creation_input_tokens || 0) - w1) || 0;
        const parts = { in: (fast * (u.input_tokens || 0) * pr.in) / M, out: (fast * (u.output_tokens || 0) * pr.out) / M, read: (fast * (u.cache_read_input_tokens || 0) * pr.read) / M, write: (fast * (w5 * pr.w5 + w1 * pr.w1)) / M };
        const cost = parts.in + parts.out + parts.read + parts.write;
        const id = m.id || r.uuid;
        const prev = msgs.get(id);
        if (prev) {
          // Same message again with more output: count only the growth.
          if (cost > prev.cost) {
            const d = cost - prev.cost;
            prev.turn.cost += d;
            prev.turn.parts.out += d;
            prev.turn.models[model] = (prev.turn.models[model] || 0) + d;
            prev.turn.tokens.out += Math.max(0, (u.output_tokens || 0) - prev.out);
            prev.cost = cost;
            prev.out = u.output_tokens || 0;
          }
        } else {
          reqs++;
          msgs.set(id, { turn: t, cost, out: u.output_tokens || 0 });
          t.cost += cost;
          for (const k in parts) t.parts[k] += parts[k];
          t.models[model] = (t.models[model] || 0) + cost;
          t.req++;
          t.tokens.in += u.input_tokens || 0;
          t.tokens.out += u.output_tokens || 0;
          t.tokens.read += u.cache_read_input_tokens || 0;
          t.tokens.write += u.cache_creation_input_tokens || 0;
          const ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
          if (ctx > t.maxCtx) t.maxCtx = ctx;
          // What the fixed part of the context (tools, MCP, skills…) cost in this request.
          for (const [k, n] of Object.entries(fixed)) t.fixed[k] = (t.fixed[k] || 0) + (fast * n * pr.read) / M;
        }
        for (const b of m.content || []) {
          if (b?.type !== "tool_use" || toolUse.has(b.id)) continue;
          toolUse.set(b.id, { turn: t, name: b.name });
          addTool(t, b.name, 1);
          if (b.name === "Skill" && b.input?.skill) t.skills.push(String(b.input.skill));
        }
        break;
      }
    }
  }
  settle();
  session.fixed = fixedNow();
  session.mcpConnected = Object.keys(session.fixed).filter((k) => k.startsWith("mcp:")).map((k) => k.slice(4));
  session.toolUse = sub ? null : Object.fromEntries([...toolUse].map(([id, u]) => [id, turns.indexOf(u.turn)]));
  return { turns, session };
}

function sumTurns(turns) {
  const t = newTurn(turns[0]?.ts, "", "");
  for (const x of turns) mergeInto(t, x);
  return t;
}
function mergeInto(t, x) {
  t.cost += x.cost;
  t.req += x.req;
  t.maxCtx = Math.max(t.maxCtx, x.maxCtx);
  for (const k in x.tokens) t.tokens[k] += x.tokens[k];
  for (const k in x.parts) t.parts[k] += x.parts[k];
  for (const [k, v] of Object.entries(x.models)) t.models[k] = (t.models[k] || 0) + v;
  for (const [k, v] of Object.entries(x.fixed)) t.fixed[k] = (t.fixed[k] || 0) + v;
  for (const [k, v] of Object.entries(x.tools)) addTool(t, k, v[0], v[1], v[2]);
  for (const [k, v] of Object.entries(x.sub)) t.sub[k] = (t.sub[k] || 0) + v;
  t.skills.push(...x.skills);
}

// A session = its main file plus the files of the agents it launched.
async function parseSession(file) {
  const main = await parseFile(file);
  const dir = file.slice(0, -6) + "/subagents";
  let subs = [];
  try {
    subs = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  } catch {}
  for (const f of subs) {
    let meta = {};
    try {
      meta = JSON.parse(fs.readFileSync(path.join(dir, f.replace(/\.jsonl$/, ".meta.json")), "utf8"));
    } catch {}
    const s = await parseFile(path.join(dir, f), { sub: true });
    if (!s.turns.length) continue;
    const total = sumTurns(s.turns);
    const idx = main.session.toolUse?.[meta.toolUseId];
    const parent = main.turns[idx] || main.turns.at(-1);
    if (!parent) continue;
    total.skills = [...new Set(total.skills)];
    mergeInto(parent, { ...total, sub: { [meta.agentType || "agent"]: total.cost } });
  }
  delete main.session.toolUse;
  return main;
}

function stamp(file) {
  try {
    const st = fs.statSync(file);
    let k = `${st.mtimeMs}:${st.size}`;
    const dir = file.slice(0, -6) + "/subagents";
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) k += ":" + fs.statSync(path.join(dir, f)).mtimeMs;
    return { key: k, mtime: st.mtimeMs };
  } catch {
    return null;
  }
}

export function createUsage({ projectsDir, cacheFile, dev }) {
  let cache = {};
  try {
    cache = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (cache.v !== 2) cache = {};
  } catch {}
  cache.v = 2;
  cache.files ||= {};
  let running = null;

  async function scan() {
    let files = [];
    try {
      for (const d of fs.readdirSync(projectsDir)) {
        const dir = path.join(projectsDir, d);
        try {
          for (const f of fs.readdirSync(dir)) if (f.endsWith(".jsonl")) files.push(path.join(dir, f));
        } catch {}
      }
    } catch {}
    const out = [];
    let changed = false;
    for (const f of files) {
      const s = stamp(f);
      if (!s) continue;
      let hit = cache.files[f];
      if (!hit || hit.key !== s.key) {
        try {
          hit = { key: s.key, ...(await parseSession(f)) };
        } catch (e) {
          console.error("usage:", f, e.message);
          continue;
        }
        cache.files[f] = hit;
        changed = true;
      }
      out.push(hit);
    }
    for (const f of Object.keys(cache.files)) if (!files.includes(f)) (delete cache.files[f], (changed = true));
    if (changed) {
      try {
        fs.writeFileSync(cacheFile + ".tmp", JSON.stringify(cache));
        fs.renameSync(cacheFile + ".tmp", cacheFile);
      } catch {}
    }
    return out;
  }

  const projectOf = (cwd) => {
    if (!cwd) return "?";
    const root = typeof dev === "function" ? dev() : dev; // the projects folder can change while running
    const rel = path.relative(root, cwd);
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) return rel.split(path.sep)[0] || path.basename(root);
    return path.basename(cwd) || cwd;
  };

  // days = 1 is "the last 24 hours": a rolling window, with the cost also split by hour.
  async function report(days = 30) {
    const since = Date.now() - days * 864e5;
    const sessions = await (running ||= scan().finally(() => (running = null)));
    const totals = { cost: 0, turns: 0, sessions: 0, req: 0, tokens: { in: 0, out: 0, read: 0, write: 0 }, parts: { in: 0, out: 0, read: 0, write: 0 }, sub: 0, fixed: 0, compactions: 0 };
    const byDay = {}, byHour = {}, byProject = {}, byModel = {}, tools = {}, mcp = {}, skills = {}, subagents = {}, fixed = {};
    const turns = [];
    const ctx = [];
    const listedSkills = [];
    for (const { turns: ts, session } of sessions) {
      const mine = ts.filter((t) => Date.parse(t.ts) >= since);
      if (!mine.length) continue;
      totals.sessions++;
      totals.compactions += session.compactions;
      listedSkills.push(session.skillsListed);
      for (const s of session.mcpConnected) (mcp[s] ||= { calls: 0, resTok: 0, resCost: 0, fixedCost: 0, sessions: 0 }).sessions++;
      for (const t of mine) {
        const proj = projectOf(t.cwd || session.cwd);
        totals.cost += t.cost;
        totals.turns++;
        totals.req += t.req;
        for (const k in t.tokens) totals.tokens[k] += t.tokens[k];
        for (const k in t.parts) totals.parts[k] += t.parts[k];
        const day = t.ts.slice(0, 10);
        byDay[day] = (byDay[day] || 0) + t.cost;
        const hour = new Date(Date.parse(t.ts)).toISOString().slice(0, 13); // UTC, like byDay
        byHour[hour] = (byHour[hour] || 0) + t.cost;
        const p = (byProject[proj] ||= { cost: 0, turns: 0, sessions: new Set() });
        p.cost += t.cost;
        p.turns++;
        p.sessions.add(session);
        for (const [m, c] of Object.entries(t.models)) byModel[m] = (byModel[m] || 0) + c;
        for (const [name, [calls, rt, rc]] of Object.entries(t.tools)) {
          const s = mcpServer(name);
          if (s) {
            const x = (mcp[s] ||= { calls: 0, resTok: 0, resCost: 0, fixedCost: 0, sessions: 0 });
            x.calls += calls;
            x.resTok += rt;
            x.resCost += rc;
          } else {
            const x = (tools[name] ||= { calls: 0, resTok: 0, resCost: 0 });
            x.calls += calls;
            x.resTok += rt;
            x.resCost += rc;
          }
        }
        for (const [k, c] of Object.entries(t.fixed)) {
          totals.fixed += c;
          if (k.startsWith("mcp:")) (mcp[k.slice(4)] ||= { calls: 0, resTok: 0, resCost: 0, fixedCost: 0, sessions: 0 }).fixedCost += c;
          else fixed[k] = (fixed[k] || 0) + c;
        }
        const share = t.skills.length ? t.cost / t.skills.length : 0;
        for (const s of t.skills) {
          const x = (skills[s] ||= { uses: 0, cost: 0 });
          x.uses++;
          x.cost += share;
        }
        for (const [k, c] of Object.entries(t.sub)) {
          const x = (subagents[k] ||= { runs: 0, cost: 0 });
          x.runs++;
          x.cost += c;
          totals.sub += c;
        }
        if (t.maxCtx) ctx.push(t.maxCtx);
        turns.push({ ts: t.ts, text: t.text, notice: !!t.notice, project: proj, cost: t.cost, req: t.req, maxCtx: t.maxCtx, sub: Object.values(t.sub).reduce((a, b) => a + b, 0), tools: Object.entries(t.tools).sort((a, b) => b[1][2] + b[1][0] - (a[1][2] + a[1][0])).slice(0, 4).map(([n, v]) => [n, v[0]]) });
      }
    }
    ctx.sort((a, b) => a - b);
    const q = (p) => ctx[Math.min(ctx.length - 1, Math.floor(p * ctx.length))] || 0;
    turns.sort((a, b) => b.cost - a.cost);
    const top = (o, by, n) => Object.entries(o).map(([name, v]) => ({ name, ...v })).sort((a, b) => b[by] - a[by]).slice(0, n);
    const turnCosts = turns.map((t) => t.cost);
    const top10 = turnCosts.slice(0, Math.max(1, Math.round(turns.length / 10))).reduce((a, b) => a + b, 0);
    return {
      days,
      since: new Date(since).toISOString(),
      totals: { ...totals, top10share: totals.cost ? top10 / totals.cost : 0 },
      byDay,
      byHour,
      byProject: Object.entries(byProject).map(([name, v]) => ({ name, cost: v.cost, turns: v.turns, sessions: v.sessions.size })).sort((a, b) => b.cost - a.cost),
      byModel: top(Object.fromEntries(Object.entries(byModel).map(([k, v]) => [k, { cost: v }])), "cost", 10),
      mcp: Object.entries(mcp).map(([name, v]) => ({ name, ...v, cost: v.resCost + v.fixedCost })).sort((a, b) => b.cost - a.cost),
      tools: top(tools, "resCost", 12),
      skills: top(skills, "cost", 30),
      skillsListed: listedSkills.length ? Math.max(...listedSkills) : 0,
      subagents: top(subagents, "cost", 10),
      fixed,
      context: { avg: ctx.length ? ctx.reduce((a, b) => a + b, 0) / ctx.length : 0, p50: q(0.5), p90: q(0.9), max: ctx.at(-1) || 0, over200k: ctx.filter((c) => c > 200000).length, turns: ctx.length },
      turns: turns.slice(0, 25),
    };
  }
  // Each MCP server in one project: calls and what being connected cost there, plus its calls in every project.
  async function mcpUse(project, days = 30) {
    const since = Date.now() - days * 864e5;
    const sessions = await (running ||= scan().finally(() => (running = null)));
    const mcp = {};
    const of = (s) => (mcp[s] ||= { calls: 0, fixedCost: 0, allCalls: 0 });
    for (const { turns, session } of sessions) {
      for (const t of turns) {
        if (!(Date.parse(t.ts) >= since)) continue;
        const here = projectOf(t.cwd || session.cwd) === project;
        for (const [name, [calls]] of Object.entries(t.tools)) {
          const s = mcpServer(name);
          if (!s) continue;
          of(s).allCalls += calls;
          if (here) of(s).calls += calls;
        }
        if (here) for (const [k, c] of Object.entries(t.fixed)) if (k.startsWith("mcp:")) of(k.slice(4)).fixedCost += c;
      }
    }
    return { days, mcp };
  }
  return { report, mcpUse };
}
