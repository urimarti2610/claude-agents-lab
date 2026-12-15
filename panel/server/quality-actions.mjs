// What the quality dialog shows and does.
import path from "node:path";
import * as quality from "../quality.mjs";
import { touch } from "./chats.mjs";
import { EVIDENCE } from "./config.mjs";
import { releaseTicket } from "./delivery-flow.mjs";
import { figmaConfig } from "./figma.mjs";
import { L } from "./i18n.mjs";
import { send } from "./messages.mjs";
import { lookAtChecks } from "./pr-checks.mjs";
import { projectTarget } from "./projects.mjs";
import { qualityToPr, setQualityPr } from "./quality-pr.mjs";
import { qualityPropose, qualitySuggestions } from "./quality-propose.mjs";
import { published, qualityPublish, rootOf } from "./quality-publish.mjs";
import { checkApproved, runQuality } from "./quality-run.mjs";
import { acceptOpen, openStandards, qualityChanged, qualityName, qualityPrefs, qualityRuns, qualityScope, qualityState, saveQualityPrefs } from "./quality-state.mjs";
import { short } from "./util.mjs";

export function qualityPayload(chat, name = "") {
  const scope = qualityScope(chat, name), st = qualityState(scope);
  return {
    name: scope.repo,
    repo: { file: quality.REPO_FILE, exists: st.repo.exists, hash: st.repo.hash, error: st.repo.error || null, standards: st.repo.standards, trusted: st.trusted, hasCommands: st.hasCommands },
    mine: qualityPrefs.standards,
    applies: st.applies.map((s) => s.key),
    touched: scope.touched.length,
    off: chat.qualityOff || [],
    quality: chat.quality || null,
    running: qualityRuns.has(chat.id),
    figma: figmaConfig() ? { configured: true, handle: figmaConfig().handle || "" } : { configured: false },
    busy: chat.status !== "idle",
    suggestions: qualitySuggestions(scope.cwd),
    publish: published.get(rootOf.get(scope.cwd)) || null,
  };
}

// A folder open with no task: the dialog works on its standards through a stand-in with nothing touched yet.
// Only what the dialog does (read, save, publish, propose, trust); checks belong to a task.
export function projectQualityChat(project, repo) {
  const { proj, target } = projectTarget(String(project || ""), String(repo || ""));
  return { id: "project:" + proj.name, pseudo: true, project: proj.name, ...(proj.workspace && target && { repo: target.name }), cwd: (target || proj).path, status: "idle", touched: [] };
}

// POST /api/chats/:id/quality/<what>
export async function qualityAction(chat, what, body) {
  if (chat.pseudo && !["save", "publish", "propose", "trust"].includes(what)) throw new Error("not found");
  const name = String(body.repo || ""), scope = qualityScope(chat, name);
  if (what === "save") {
    const list = quality.cleanList(body.standards, L);
    if (body.scope === "repo") {
      // Saved from the panel by the person: those commands are theirs, so trusted.
      const hash = quality.writeRepo(scope.cwd, list);
      qualityPrefs.trusted = [...new Set([...qualityPrefs.trusted, hash])].slice(-200);
      await qualityPublish(chat, scope.cwd).catch(() => {});
    } else if (body.scope === "me") qualityPrefs.standards = list;
    else throw new Error(L("common.invalid_type"));
    saveQualityPrefs();
    if (!chat.pseudo) checkApproved(chat);
  } else if (what === "publish") {
    if (!quality.readRepo(scope.cwd).exists) throw new Error(L("common.repo_no_standards_yet"));
    await qualityPublish(chat, scope.cwd);
  } else if (what === "propose") {
    return { proposals: await qualityPropose(scope, body.about) };
  } else if (what === "trust") {
    const { repo } = qualityState(scope);
    if (!repo.exists || repo.hash !== body.hash) throw new Error(L("quality.file_changed_look_again"));
    qualityPrefs.trusted = [...new Set([...qualityPrefs.trusted, repo.hash])].slice(-200);
    saveQualityPrefs();
    if (!chat.pseudo) checkApproved(chat);
  } else if (what === "check") {
    if (chat.status !== "idle") throw new Error(L("quality.working_checked_when_finishes"));
    if (qualityRuns.has(chat.id)) throw new Error(L("common.already_checking"));
    runQuality(chat, { force: true }).then(() => { touch(chat); return lookAtChecks(chat); }).catch((e) => touch(chat, { t: "error", text: L("quality.couldnt_check_quality") + short(e.message, 300) }));
  } else if (what === "stop") {
    qualityRuns.get(chat.id)?.abort();
  } else if (what === "pr") {
    if (body.action === "forget") { if (chat.quality) setQualityPr(chat, name, null); touch(chat); }
    else await qualityToPr(chat, name);
  } else if (what === "item") {
    const key = String(body.key || "");
    if (!/^(repo|me):[a-z0-9-]{1,40}(@[^/\\\x00-\x1f]{1,120})?$/.test(key)) throw new Error(L("common.invalid_name"));
    const it = chat.quality?.items?.find((i) => i.key === key);
    if (body.action === "skip" || body.action === "unskip") {
      const off = new Set(chat.qualityOff || []);
      body.action === "skip" ? off.add(key) : off.delete(key);
      chat.qualityOff = [...off];
      if (it) it.state = body.action === "skip" ? "skip" : it.kind === "manual" ? "todo" : it.kind === "checks" ? "waiting" : "queued";
    } else if ((body.action === "done" || body.action === "undo") && it?.kind === "manual") {
      it.state = body.action === "done" ? "pass" : "todo";
      it.by = body.action === "done" ? Date.now() : undefined;
    } else throw new Error(L("common.invalid_type"));
    touch(chat);
    releaseTicket(chat);
  } else if (what === "accept") {
    // Not everything is met and the person moves the ticket anyway.
    if (chat.status !== "idle") throw new Error(L("quality.working_checked_when_finishes"));
    const open = openStandards(chat);
    acceptOpen(chat, open);
    if (open.length) touch(chat, { t: "system", icon: "alert", text: L("quality.accepted_x", { x: open.map((s) => s.name).join(", ") }) });
    await releaseTicket(chat);
  } else if (what === "fix") {
    const failed = (chat.quality?.items || []).filter((i) => i.state === "fail");
    if (!failed.length) throw new Error(L("quality.nothing_fix"));
    const dir = (i) => path.join(EVIDENCE, chat.id, i.dir);
    send(chat, L("quality.fix_what_fails_projects_quality") + "\n\n" +
      failed.map((i) => (i.kind === "design"
        ? `✗ ${qualityName(i)} (${L("common.compared_design")}):\n\`\`\`\n${i.out || ""}\n\`\`\`` + (i.shots?.length ? "\n" + L("common.images_look_read_differences_one") + "\n" + i.shots.filter((x) => x.file && x.ref).map((x) => `- ${x.page} ${x.vp} px: ` + L("common.design_d_page_p_differences", { d: path.join(dir(i), x.ref), p: path.join(dir(i), x.file), x: path.join(dir(i), x.diff) })).join("\n") : "")
        : i.kind === "screens"
        ? `✗ ${qualityName(i)} (${L("common.screenshots_u", { u: i.run })}):\n\`\`\`\n${i.out || ""}\n\`\`\`` + (i.shots?.length ? "\n" + L("common.screenshots_look_read") + " " + i.shots.filter((x) => x.file).map((x) => path.join(dir(i), x.file)).join(", ") : "")
        : i.kind === "checks" ? `✗ ${qualityName(i)}:\n${i.out || ""}\n${L("quality.checks_fix")}`
        : `✗ ${qualityName(i)} (\`${i.run}\`, ${L("common.exit_code_c", { c: i.code ?? "?" })}):\n\`\`\`\n${i.out || ""}\n\`\`\``) + (i.note ? `\n${L("common.note")} ${i.note}` : "")).join("\n\n"));
    for (const i of failed) qualityChanged(chat, i.repo || "");
  } else throw new Error("not found");
  return qualityPayload(chat, name);
}
