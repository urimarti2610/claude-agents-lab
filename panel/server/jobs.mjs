// What runs by itself: saving before closing, self-update, syncing documents, watching GitHub and the Claude account.
// Importing a module never starts anything; server.mjs calls these.
import { readJSON, short } from "./util.mjs";
import { flushSaves, purgeOldArchived } from "./chats.mjs";
import { panelConfig } from "./config.mjs";
import { busyChats, loadVersion, restartSelf, runUpdate, update } from "./update.mjs";
import { CONTEXT_EVERY, contextSweep, loadMe, refreshProjectTeams } from "./teams.mjs";
import { ACCOUNT_FILE, account, forgetAccount } from "./usage-plan.mjs";
import { signalsSweep } from "./signals.mjs";
import { reviewSweep, securitySweep } from "./sweeps.mjs";
import { autoMergeSweep } from "./auto-merge.mjs";
import { purgeWorktrees } from "./copies.mjs";
import { crewSweep } from "./crew.mjs";
import { mergedCopiesSweep } from "./project-delete.mjs";
import { purgeUploads } from "./files.mjs";
import { endLeftovers, limitTeams, sweepTeamTmp } from "./team-pc.mjs";

// Before the server listens.
export function startJobs() {
  // A stopped Claude process must never take the panel down with it.
  process.on("unhandledRejection", (e) => console.error("unhandled:", e?.message || e));
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { flushSaves(); process.exit(0); });

  // The downloaded version starts as soon as nothing is working.
  setInterval(() => {
    if (!update.pending || update.restarting || busyChats().length) return;
    update.restarting = true;
    console.log("Tareas terminadas: reiniciando con la versión nueva");
    restartSelf();
  }, 5000).unref();
  loadVersion();

  // What the last run left on disk is enough to start with; the account's name follows.
  setTimeout(() => { try { refreshProjectTeams(); } catch (e) { console.error("equipo", e); } loadMe().catch(() => {}); }, 0);
  setTimeout(() => contextSweep().catch(() => {}), 15_000).unref();
  setInterval(() => contextSweep().catch(() => {}), CONTEXT_EVERY).unref();

  if (readJSON(ACCOUNT_FILE, {}).key !== account.key()) forgetAccount(); // switched while the panel was closed
  setInterval(() => account.check(), 3000).unref();

  const oldArchived = () => { const n = purgeOldArchived(panelConfig.archiveDays ?? 30); if (n) console.log(`Archivadas viejas: ${n} borradas`); };
  setTimeout(oldArchived, 10_000);
  setInterval(oldArchived, 6 * 3600_000).unref();

  setTimeout(() => autoMergeSweep().catch(() => {}), 60_000);
  setInterval(() => autoMergeSweep().catch(() => {}), 2 * 60_000);
  setTimeout(() => reviewSweep().catch(() => {}), 45_000);
  setInterval(() => reviewSweep().catch(() => {}), 5 * 60_000);
  setTimeout(() => securitySweep().catch(() => {}), 30_000);
  setInterval(() => securitySweep().catch(() => {}), 30 * 60_000);
  setTimeout(() => signalsSweep().catch(() => {}), 20_000);
  setInterval(() => signalsSweep().catch(() => {}), 5 * 60_000);

  // No team starts before its ceiling is there.
  limitTeams().then(endLeftovers).catch((e) => console.error("Límites de los equipos:", short(e.message, 200))).finally(() => setInterval(() => crewSweep(), 10_000).unref());
  setTimeout(sweepTeamTmp, 60_000).unref();
  setInterval(sweepTeamTmp, 30 * 60_000).unref();

  const copies = () => mergedCopiesSweep().then((r) => { if (r.length) console.log("Copias fusionadas borradas:", r.join(", ")); }).catch(() => {});
  setTimeout(copies, 90_000).unref();
  setInterval(copies, 30 * 60_000).unref();
}

// Once the server listens.
export function afterListening() {
  // On start (at login, nothing is working yet): bring main up to date before anyone opens the page.
  setTimeout(async () => {
    if (update.busy) return;
    update.busy = true;
    try { const r = await runUpdate(); if (r.status === "updated" || r.status === "pending") console.log(`Actualización al arrancar (${r.fromVersion} → ${r.toVersion}):`, r.status); }
    catch (e) { console.log("No se pudo actualizar al arrancar:", short(e.message, 200)); }
    finally { update.busy = false; }
  }, 1500);
  // Files left by tasks archived before archiving deleted them (or while a copy had changes).
  setTimeout(async () => {
    try {
      const r = await purgeWorktrees(), n = purgeUploads();
      if (r.removed.length || r.kept.length || n) console.log(`Archivadas: ${r.removed.length} copias borradas, ${r.kept.length} se quedan, ${n} adjuntos borrados`);
    } catch (e) { console.log("No se pudieron borrar los archivos de las archivadas:", short(e.message, 200)); }
  }, 5000);
}
