// Running a task's quality standards, with the design review.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { contentId } from "../changes.mjs";
import * as quality from "../quality.mjs";
import { touch } from "./chats.mjs";
import { EVIDENCE } from "./config.mjs";
import { figmaConfig } from "./figma.mjs";
import { L, langName, uiLang } from "./i18n.mjs";
import { autoQualityToPr } from "./quality-pr.mjs";
import { approvedSince, commandLanes, qualityName, qualityRuns, qualityScopes, qualityState } from "./quality-state.mjs";
import { addSpend } from "./spend.mjs";
import { CLAUDE } from "./system.mjs";
import { teamTmp, teamWrap } from "./team-pc.mjs";
import { short } from "./util.mjs";

// Checks the standards that apply to what the task changed. Manual ones go back to "to confirm" when there are new changes.
// What already passed on this very code is not run again: a commit, a push or a PR changes no file.
// Returns the failed blocking commands, or null when there was nothing to check.
export async function runQuality(chat, { force = false, signal } = {}) {
  if (qualityRuns.has(chat.id)) return null;
  if (!force && !chat.qualityDirty && !chat.quality?.items?.some((i) => i.state === "untrusted")) return null;
  const applies = qualityScopes(chat).flatMap((s) => qualityState(s).applies);
  if (!force && !chat.qualityDirty && !approvedSince(chat, applies)) return null;
  const prev = new Map((chat.quality?.items || []).map((i) => [i.key, i]));
  const off = new Set(chat.qualityOff || []);
  // Changed since the last check, repo by repo: the others keep their result.
  const dirty = chat.dirtyRepos && new Set(chat.dirtyRepos);
  const freshIn = (s) => !!chat.qualityDirty && (!dirty || dirty.has(s.repo || ""));
  const settled = (s) => same(s) || !force && !freshIn(s) && !off.has(s.key) && /^(pass|fail|todo|setup)$/.test(prev.get(s.key)?.state || "");
  const clean = () => { chat.qualityDirty = false; chat.dirtyRepos = []; };
  if (!applies.length) {
    clean();
    if (chat.quality) { chat.quality.items = []; chat.quality.at = Date.now(); }
    return null;
  }
  const ac = new AbortController();
  signal?.addEventListener("abort", () => ac.abort());
  qualityRuns.set(chat.id, ac);
  // Each standard as it is checked now: its own definition and the content of its folder.
  const ids = new Map();
  for (const s of applies) if (!ids.has(s.cwd)) ids.set(s.cwd, await contentId(s.cwd, qualityScopes(chat).find((x) => x.cwd === s.cwd)?.touched));
  const sigOf = new Map(applies.map((s) => [s.key, ids.get(s.cwd) && createHash("sha256").update(ids.get(s.cwd) + JSON.stringify(s)).digest("hex").slice(0, 32)]));
  const same = (s) => !force && !off.has(s.key) && prev.get(s.key)?.state === "pass" && !!sigOf.get(s.key) && prev.get(s.key).sig === sigOf.get(s.key);
  const items = applies.map((s) => settled(s) ? prev.get(s.key) : ({
    key: s.key, sig: sigOf.get(s.key), ...(s.repo && { repo: s.repo }), scope: s.scope, name: s.name, kind: s.kind, run: s.kind === "screens" ? `${s.url}${s.pages.length === 1 ? s.pages[0] : ""}` : s.kind === "design" ? s.url : s.run, note: s.note, blocking: s.blocking !== false,
    ...((s.kind === "screens" || s.kind === "design") && prev.get(s.key)?.shots && { prev: { dir: prev.get(s.key).dir, shots: prev.get(s.key).shots } }),
    ...(s.kind === "design" && { maxDiff: s.maxDiff }),
    state: off.has(s.key) ? "skip"
      : s.kind === "manual" ? (!freshIn(s) && prev.get(s.key)?.state === "pass" ? "pass" : "todo")
      : s.scope === "repo" && !s.trusted ? "untrusted" : "queued",
    ...(s.kind === "manual" && !freshIn(s) && prev.get(s.key)?.by && { by: prev.get(s.key).by }),
  }));
  const reused = applies.some((s) => freshIn(s) && same(s)) && !items.some((i) => i.state === "queued");
  chat.quality = { ...(chat.quality || {}), items, at: Date.now(), running: true, reused };
  const failed = [];
  const activity = chat.activity, icon = chat.activityIcon;
  // Everything runs at once, and the first blocking failure stops the rest: Claude is going back anyway, so it
  // hears about it as soon as possible instead of after the slowest check. "stop" also follows the person's stop (ac).
  const stop = new AbortController();
  ac.signal.addEventListener("abort", () => stop.abort());
  let firstFail = null;
  const running = new Set();
  const how = chat.crew ? { wrap: teamWrap, env: { TMPDIR: teamTmp(chat) } } : {}; // within the teams' part of the computer
  const showActivity = () => {
    if (!running.size) return;
    chat.activity = L("quality.checking_quality_x", { x: [...running].join(", ") }); chat.activityIcon = "checklist";
  };
  const runOne = async (it) => {
    if (stop.signal.aborted) return;
    const std = applies.find((s) => s.key === it.key), name = qualityName(it);
    it.state = "running"; running.add(name); showActivity(); touch(chat);
    let res;
    try {
      if (std.kind === "screens" || std.kind === "design") {
        const dir = `${Date.now().toString(36)}-${std.id}`, out = path.join(EVIDENCE, chat.id, dir);
        res = std.kind === "screens" ? await quality.runScreens(std, std.cwd, out, stop.signal, L, how)
          : await quality.runDesign(std, std.cwd, out, stop.signal, { figmaToken: figmaConfig()?.token, review: designReview, L, ...how });
        res.dir = out;
        Object.assign(it, { dir, shots: res.shots.map(({ page, vp, scheme, file, ref, diff, pct, size, review, source, status, errors, overflow, failed }) =>
          std.kind === "screens" ? { page, vp, scheme, file: failed ? null : file, status, errors: errors.slice(0, 5), overflow, failed }
            : { page, vp, scheme, file, ref, diff, pct, size, review, source, status, errors: errors.slice(0, 5), failed }) });
      } else res = await quality.runCommand(std, std.cwd, stop.signal, L, how);
    } catch (e) { res = { ok: false, code: null, out: short(String(e?.message || e), 2000), ms: 0 }; }
    finally { running.delete(name); showActivity(); }
    // Cut short: by the person (it stays to check) or by another standard's blocking failure.
    if (stop.signal.aborted) { Object.assign(it, ac.signal.aborted ? { state: "queued" } : { state: "stopped", stoppedBy: firstFail }); touch(chat); return; }
    if (res.setup) { Object.assign(it, { state: "setup", out: res.out, figma: !!res.figma, ms: res.ms }); touch(chat); return; }
    Object.assign(it, { state: res.ok ? "pass" : "fail", out: res.out, code: res.code, ms: res.ms });
    if (!res.ok && it.blocking) { failed.push({ std, res }); firstFail ||= name; stop.abort(); }
    touch(chat);
  };
  // Blocking ones first, the quickest last time first. Screenshots and design comparisons go one after another
  // (they may start the same app on the same port); commands run side by side, as many as commandLanes allows.
  const todo = items.filter((it) => it.state === "queued")
    .sort((a, b) => (b.blocking - a.blocking) || ((prev.get(a.key)?.ms ?? 1e9) - (prev.get(b.key)?.ms ?? 1e9)));
  const browser = todo.filter((it) => it.kind === "screens" || it.kind === "design"), commands = todo.filter((it) => it.kind === "command");
  const lane = async (list) => { while (list.length && !stop.signal.aborted) await runOne(list.shift()); };
  try {
    await Promise.all([lane(browser), ...Array.from({ length: commandLanes(commands.length) }, () => lane(commands))]);
    // Never started because a blocking one had already failed.
    if (firstFail && !ac.signal.aborted) for (const it of todo) if (it.state === "queued") Object.assign(it, { state: "stopped", stoppedBy: firstFail });
  } finally {
    qualityRuns.delete(chat.id);
    chat.quality.running = false;
    if (chat.activity?.startsWith(L("quality.checking_quality_x", { x: "" }))) { chat.activity = activity; chat.activityIcon = icon; }
  }
  if (!ac.signal.aborted) clean();
  // On its PR: attached once the checks pass, then the comment follows each later check (same comment, new images).
  if (!ac.signal.aborted) autoQualityToPr(chat, { reused });
  pruneEvidence(chat);
  return failed;
}

// The person approved the repo's commands after the task was checked without them: check those now. While Claude works
// its own Stop does it (and can send it back); this waits in case that check had already started.
export function checkApproved(chat) {
  if (chat.archived || !approvedSince(chat, qualityScopes(chat).flatMap((s) => qualityState(s).applies))) return;
  if (chat.status !== "idle" || qualityRuns.has(chat.id)) { setTimeout(() => checkApproved(chat), 2000).unref(); return; }
  runQuality(chat).then(() => touch(chat)).catch((e) => touch(chat, { t: "error", text: L("quality.couldnt_check_quality") + short(e.message, 300) }));
}

// Keep only the screenshots the task still shows: each standard's last check and the one before (to compare).
function pruneEvidence(chat) {
  const keep = new Set((chat.quality?.items || []).flatMap((i) => [i.dir, i.prev?.dir]).filter(Boolean));
  let names = [];
  try { names = fs.readdirSync(path.join(EVIDENCE, chat.id)); } catch { return; }
  for (const n of names) if (!keep.has(n)) { try { fs.rmSync(path.join(EVIDENCE, chat.id, n), { recursive: true, force: true }); } catch {} }
}
// No model written here: CLAUDE_PANEL_REVIEW_MODEL, or Claude Code's default.
const REVIEW_MODEL = process.env.CLAUDE_PANEL_REVIEW_MODEL || undefined;

// An AI reviewer that only looks: the design and the page, side by side, and lists what a person would notice.
async function designReview(refPath, shotPath, frame) {
  const img = (f) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: quality.reviewImage(f) } });
  const text = `Imagen 1: el diseño (frame de ${frame.vp} px de ancho${frame.scheme === "dark" ? ", modo oscuro" : ""}). Imagen 2: la página real, ${frame.page}, al mismo ancho.
Compáralas como lo haría una diseñadora exigente con el "pixel perfect": espaciados, márgenes, tamaños, alineación, colores, tipografía (familia, tamaño, peso), bordes y radios, iconos, textos que faltan o sobran, orden de los elementos.
Ignora diferencias de suavizado de fuentes y el contenido que es claramente de ejemplo (nombres, cifras) si la forma coincide.
Responde SOLO con JSON: {"ok": true|false, "issues": [{"what": "qué difiere, concreto y con valores si los ves (p. ej. 'el botón tiene ~6 px de padding vertical; en el diseño ~16 px')", "where": "elemento", "severity": "alta|media|baja"}]}. "alta" = se nota a simple vista. Máximo 8 issues, en ${langName(uiLang)}.`;
  const msg = { type: "user", message: { role: "user", content: [img(refPath), img(shotPath), { type: "text", text }] }, parent_tool_use_id: null };
  let out = "";
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 120_000);
  try {
    const q = query({
      prompt: (async function* () { yield msg; })(),
      options: { cwd: os.tmpdir(), model: REVIEW_MODEL, tools: [], maxTurns: 1, settingSources: [], persistSession: false, pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
        systemPrompt: "Revisas implementaciones de interfaz contra su diseño. Solo miras las dos imágenes y respondes con JSON válido." },
    });
    for await (const m of q) if (m.type === "result") { if (m.subtype === "success") out = String(m.result || ""); const cost = Number(m.total_cost_usd) || 0; if (cost) addSpend(cost); }
  } finally { clearTimeout(timer); }
  const j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
  return { ok: !!j.ok, issues: (Array.isArray(j.issues) ? j.issues : []).slice(0, 8).map((x) => ({ what: short(String(x.what || ""), 300), where: short(String(x.where || ""), 80), severity: ["alta", "media", "baja"].includes(x.severity) ? x.severity : "media" })) };
}
