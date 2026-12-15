// "Probar (QA)": everything a QA task needs about one Jira issue, gathered by the panel through REST and `gh`
// (never through an MCP, so no AI tokens) and written as Markdown files in the panel's data folder:
// the issue (description, acceptance criteria, links), its comments and the PRs linked to it with the files they change.
// Claude gets only a short message with the folder and the steps, and reads the files it needs (the owner's rule:
// big context never goes inline in a prompt).
//
// Read only: Jira and GitHub are only asked, never written to.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { adfToMarkdown } from "./context.mjs";

export const JIRA_ISSUE_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
// One folder per QA task: KEY-<8 hex>. The page sends it back when it creates the task, so it is checked again.
export const QA_ID_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}-[0-9a-f]{8}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const QA_MODES = new Set(["qa", "e2e-write", "e2e-run"]);
const SKILL_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
const GH_PR_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d{1,9})$/;
const MAX_COMMENTS = 300;
const MAX_PRS = 15; // PRs listed
const MAX_DETAILED = 10; // PRs whose changed files are read with `gh pr view`
const MAX_FILES = 300; // changed files listed per PR
const MAX_TEXT = 20_000; // characters of a description, comment or PR body
// Acceptance criteria: a custom field with that name, or a heading of the description.
// "Hecho cuando" / "Done when" / "Definition of done" count too: teams write their criteria under those as well.
const AC_RE = /(acceptance criteria|criterios? de aceptaci[oó]n|crit[eè]ris d'acceptaci[oó]|hecho cuando|done when|definition of done)/i;

const cut = (s, n = MAX_TEXT) => (String(s || "").length > n ? String(s).slice(0, n) + "\n\n… (recortado)" : String(s || ""));
const cell = (s) => String(s ?? "").replace(/[\\|]/g, "\\$&").replace(/[\r\n]+/g, " ");
const day = (iso) => (iso ? String(iso).slice(0, 16).replace("T", " ") : "");
// A custom field's value as Markdown: ADF (rich text), plain text, an option or a list of them.
function fieldText(v) {
  if (v == null) return "";
  if (typeof v === "string") return v.trim();
  if (Array.isArray(v)) return v.map(fieldText).filter(Boolean).map((x) => "- " + x).join("\n");
  if (v.type === "doc") return adfToMarkdown(v);
  return String(v.value ?? v.name ?? v.displayName ?? "").trim();
}
// The part of a Markdown text under a heading that matches `re`, up to the next heading of the same or higher level.
function section(md, re) {
  const lines = String(md || "").split("\n");
  const at = lines.findIndex((l) => /^#{1,6} /.test(l) && re.test(l));
  if (at < 0) {
    // Also a bold or "label:" line: "**Acceptance criteria**" with a list below (up to the next heading),
    // or "**Hecho cuando**: …" with the criteria on the same line (up to the next blank line).
    const p = lines.findIndex((l) => /^\s*[*_]*[^*_\n]{0,40}[*_]*\s*:?/.test(l) && re.test(l.slice(0, 60)));
    if (p < 0) return "";
    const rest = lines[p].replace(re, "").replace(/^[\s*_]*:?[\s*_]*:?\s*/, "").trim();
    if (rest) {
      const end = lines.findIndex((l, i) => i > p && !l.trim());
      return [rest, ...lines.slice(p + 1, end < 0 ? undefined : end)].join("\n").trim();
    }
    const end = lines.findIndex((l, i) => i > p && /^#{1,6} /.test(l));
    return lines.slice(p + 1, end < 0 ? undefined : end).join("\n").trim();
  }
  const level = lines[at].match(/^#+/)[0].length;
  const end = lines.findIndex((l, i) => i > at && /^#{1,6} /.test(l) && l.match(/^#+/)[0].length <= level);
  return lines.slice(at + 1, end < 0 ? undefined : end).join("\n").trim();
}
// The acceptance criteria written in a description, or "".
export const criteriaIn = (md) => section(md, AC_RE);

// PR state as GitHub calls it, whatever the source: OPEN, MERGED, CLOSED (Jira says DECLINED).
const prState = (s) => ({ DECLINED: "CLOSED" })[String(s || "").toUpperCase()] || String(s || "").toUpperCase() || "?";

/**
 * jira(apiPath) → JSON: a GET to the Jira site with the panel's credentials (the server passes its own `jira()`).
 * gh(args) → stdout: the `gh` CLI, run with execFile (no shell).
 */
export function createQa({ dir, jira, gh, site = "", L = (s, v) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "") : s) }) {
  // ---------- Jira ----------
  async function readIssue(key) {
    const i = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?expand=names&fields=*all`);
    const f = i.fields || {}, names = i.names || {};
    const description = adfToMarkdown(f.description) || (typeof f.description === "string" ? f.description : "");
    // Acceptance criteria: a field named so (every site gives it another customfield id), else the description's section.
    let criteria = "", criteriaFrom = "";
    for (const [id, name] of Object.entries(names)) {
      if (!AC_RE.test(name)) continue;
      const t = fieldText(f[id]);
      if (t) { criteria = t; criteriaFrom = name; break; }
    }
    if (!criteria) { criteria = criteriaIn(description); if (criteria) criteriaFrom = "description"; }
    return {
      id: String(i.id || ""), key: i.key || key, url: `https://${site}/browse/${i.key || key}`,
      summary: f.summary || "", type: f.issuetype?.name || "", status: f.status?.name || "", statusCategory: f.status?.statusCategory?.key || "",
      priority: f.priority?.name || "", assignee: f.assignee?.displayName || "", reporter: f.reporter?.displayName || "",
      labels: f.labels || [], components: (f.components || []).map((c) => c.name), fixVersions: (f.fixVersions || []).map((v) => v.name),
      parent: f.parent ? { key: f.parent.key, summary: f.parent.fields?.summary || "" } : null,
      created: f.created || "", updated: f.updated || "",
      environment: adfToMarkdown(f.environment) || (typeof f.environment === "string" ? f.environment : ""),
      description, criteria, criteriaFrom,
      links: (f.issuelinks || []).map((l) => {
        const o = l.outwardIssue || l.inwardIssue;
        return o && { rel: l.outwardIssue ? l.type?.outward : l.type?.inward, key: o.key, summary: o.fields?.summary || "", status: o.fields?.status?.name || "" };
      }).filter(Boolean),
      subtasks: (f.subtasks || []).map((s) => ({ key: s.key, summary: s.fields?.summary || "", status: s.fields?.status?.name || "" })),
      attachments: (f.attachment || []).map((a) => ({ name: a.filename, size: a.size, type: a.mimeType })),
    };
  }
  async function readComments(key) {
    const out = [];
    for (let at = 0; out.length < MAX_COMMENTS; ) {
      const r = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}/comment?startAt=${at}&maxResults=100&orderBy=created`);
      const list = r.comments || [];
      out.push(...list.map((c) => ({ author: c.author?.displayName || "?", created: c.created || "", body: adfToMarkdown(c.body) || (typeof c.body === "string" ? c.body : "") })));
      at += list.length;
      if (!list.length || at >= (r.total ?? 0)) break;
    }
    return out.slice(0, MAX_COMMENTS);
  }

  // ---------- PRs: Jira's development panel first, then GitHub's search ----------
  // The dev-status API wants the integration's own type: "GitHub" for the old app, "oAuth-com.github.integration.production"
  // for GitHub for Jira. The summary says which ones have something, so only those are asked.
  async function jiraPrs(issueId) {
    if (!/^\d+$/.test(issueId)) return { prs: [], note: "" };
    let types = ["GitHub"];
    try {
      const s = await jira(`/rest/dev-status/latest/issue/summary?issueId=${issueId}`);
      const pr = s.summary?.pullrequest;
      if (pr && !pr.overall?.count) return { prs: [], note: "" };
      const found = Object.keys(pr?.byInstanceType || {});
      if (found.length) types = [...new Set([...found, "GitHub"])];
    } catch {}
    const prs = [];
    let err = "";
    for (const t of types) {
      try {
        const r = await jira(`/rest/dev-status/latest/issue/detail?issueId=${issueId}&applicationType=${encodeURIComponent(t)}&dataType=pullrequest`);
        for (const d of r.detail || []) for (const p of d.pullRequests || []) {
          const m = GH_PR_URL_RE.exec(String(p.url || ""));
          prs.push({
            repo: p.repositoryName || m?.[1] || "", number: Number(m?.[2] || String(p.id || "").replace(/\D/g, "")) || null,
            title: p.name || "", state: prState(p.status), url: p.url || "", branch: p.source?.branch || "", base: p.destination?.branch || "",
            author: p.author?.name || "", updated: p.lastUpdate || "", from: "Jira",
          });
        }
        if (prs.length) break;
      } catch (e) { err = e.message; }
    }
    return { prs, note: !prs.length && err ? err : "" };
  }
  // GitHub search, per repo: PRs whose title, body or branch name the key (open, merged or closed).
  async function ghPrs(key, repos) {
    const prs = [], notes = [];
    for (const repo of repos.filter((r) => REPO_RE.test(r))) {
      try {
        const list = JSON.parse(await gh(["pr", "list", "--repo", repo, "--state", "all", "--limit", "20", "--search", `"${key}"`,
          "--json", "number,title,state,url,headRefName,baseRefName,author,updatedAt,body"]) || "[]");
        const re = new RegExp(`\\b${key}\\b`, "i");
        for (const p of list) {
          if (!re.test(`${p.title}\n${p.headRefName}\n${p.body || ""}`)) continue;
          prs.push({ repo, number: p.number, title: p.title, state: prState(p.state), url: p.url, branch: p.headRefName, base: p.baseRefName,
            author: p.author?.login || "", updated: p.updatedAt || "", from: "GitHub" });
        }
      } catch (e) { notes.push(`${repo}: ${e.message}`); }
    }
    return { prs, note: notes.join("; ") };
  }
  // Changed files and description of one PR (only github.com links: `gh` takes the URL).
  async function prDetail(p) {
    if (!GH_PR_URL_RE.test(p.url)) return p;
    try {
      const d = JSON.parse(await gh(["pr", "view", p.url, "--json", "number,title,state,url,headRefName,baseRefName,isDraft,mergedAt,additions,deletions,changedFiles,files,body"]));
      return { ...p, title: d.title || p.title, state: prState(d.state) || p.state, branch: d.headRefName || p.branch, base: d.baseRefName || p.base,
        draft: !!d.isDraft, mergedAt: d.mergedAt || "", additions: d.additions, deletions: d.deletions, changedFiles: d.changedFiles,
        files: (d.files || []).slice(0, MAX_FILES).map((x) => ({ path: x.path, additions: x.additions, deletions: x.deletions })), body: d.body || "" };
    } catch (e) { return { ...p, detailError: e.message }; }
  }
  async function findPrs(issue, repos) {
    const fromJira = await jiraPrs(issue.id);
    let { prs } = fromJira, notes = [fromJira.note].filter(Boolean), source = "Jira";
    if (!prs.length) {
      const g = await ghPrs(issue.key, repos);
      prs = g.prs; source = "GitHub"; if (g.note) notes.push(g.note);
    }
    const seen = new Set();
    prs = prs.filter((p) => p.url && !seen.has(p.url) && seen.add(p.url)).slice(0, MAX_PRS);
    // Open first, then the newest.
    prs.sort((a, b) => (a.state === "OPEN" ? 0 : 1) - (b.state === "OPEN" ? 0 : 1) || String(b.updated).localeCompare(String(a.updated)));
    const detailed = await Promise.all(prs.map((p, n) => (n < MAX_DETAILED ? prDetail(p) : p)));
    return { prs: detailed, source: prs.length ? source : "", notes };
  }

  // ---------- Markdown ----------
  function issueMd(i) {
    const meta = [
      ["Tipo", i.type], ["Estado", i.status], ["Prioridad", i.priority], ["Asignada a", i.assignee], ["Informador", i.reporter],
      ["Épica / padre", i.parent && `${i.parent.key} — ${i.parent.summary}`], ["Etiquetas", i.labels.join(", ")],
      ["Componentes", i.components.join(", ")], ["Versiones", i.fixVersions.join(", ")], ["Creada", day(i.created)], ["Actualizada", day(i.updated)],
    ].filter(([, v]) => v);
    return [
      `# ${i.key} — ${i.summary}`, "", `<${i.url}>`, "",
      "| Campo | Valor |", "| --- | --- |", ...meta.map(([k, v]) => `| ${k} | ${cell(v)} |`), "",
      "## Criterios de aceptación", "",
      i.criteria ? (i.criteriaFrom === "description" ? "_(Sacados de la descripción.)_\n\n" : `_(Campo «${i.criteriaFrom}».)_\n\n`) + cut(i.criteria)
        : "_No hay un campo ni una sección de criterios de aceptación: dedúcelos de la descripción, los comentarios y los cambios._",
      "", "## Descripción", "", cut(i.description) || "_Sin descripción._",
      ...(i.environment ? ["", "## Entorno", "", cut(i.environment)] : []),
      ...(i.subtasks.length ? ["", "## Subtareas", "", ...i.subtasks.map((s) => `- ${s.key} — ${s.summary} (${s.status})`)] : []),
      ...(i.links.length ? ["", "## Incidencias enlazadas", "", ...i.links.map((l) => `- ${l.rel}: ${l.key} — ${l.summary} (${l.status})`)] : []),
      ...(i.attachments.length ? ["", "## Adjuntos (en Jira)", "", ...i.attachments.map((a) => `- ${a.name} (${a.type}, ${a.size} B)`)] : []),
      "",
    ].join("\n");
  }
  function commentsMd(i, comments, error) {
    return [`# Comentarios de ${i.key}`, "", error ? `_No he podido leer los comentarios: ${error}. Míralos en ${i.url}._`
      : comments.length ? `${comments.length} comentario(s), del más antiguo al más nuevo.` : "_Sin comentarios._", "",
      ...comments.flatMap((c) => [`## ${c.author} · ${day(c.created)}`, "", cut(c.body) || "_(vacío)_", ""])].join("\n");
  }
  function prsMd(i, found, repos) {
    const { prs, source, notes } = found;
    const head = [`# PRs de ${i.key}`, ""];
    if (!prs.length) {
      return [...head, "_No he encontrado PRs enlazados._",
        `Buscado en el panel de desarrollo de Jira y con \`gh pr list --search "${i.key}"\` en: ${repos.join(", ") || "(ningún repo de GitHub)"}.`,
        ...(notes.length ? ["", "Avisos: " + notes.join("; ")] : []), ""].join("\n");
    }
    const all = new Map();
    for (const p of prs) for (const f of p.files || []) all.set(`${p.repo}:${f.path}`, f.path);
    return [...head,
      `Encontrados por ${source === "Jira" ? "el panel de desarrollo de Jira" : `\`gh pr list --search "${i.key}"\``}. ` +
      "Para ver un diff entero: `gh pr diff <url>`. Para probar el código de un PR abierto en esta copia: " +
      "`git fetch origin <rama>` y `git switch --detach FETCH_HEAD` (uno ya fusionado está en su rama base).", "",
      "| PR | Estado | Rama | Título |", "| --- | --- | --- | --- |",
      ...prs.map((p) => `| [${cell(p.repo)}#${p.number ?? "?"}](${p.url}) | ${p.draft ? "DRAFT" : p.state} | \`${cell(p.branch)}\` → \`${cell(p.base)}\` | ${cell(p.title)} |`),
      ...(notes.length ? ["", "Avisos: " + notes.join("; ")] : []),
      ...(all.size ? ["", "## Todos los ficheros cambiados", "", "Para buscar los e2e que los tocan.", "", ...[...new Set(all.values())].sort().map((f) => `- ${f}`)] : []),
      ...prs.flatMap((p) => [
        "", `## ${p.repo}#${p.number ?? "?"} — ${p.title}`, "",
        `- URL: ${p.url}`, `- Estado: ${p.draft ? "DRAFT" : p.state}${p.mergedAt ? ` (fusionado ${day(p.mergedAt)})` : ""}`,
        `- Rama: \`${p.branch}\` → \`${p.base}\``, ...(p.author ? [`- Autor: ${p.author}`] : []),
        ...(p.changedFiles != null ? [`- Cambios: ${p.changedFiles} fichero(s), +${p.additions} −${p.deletions}`] : []),
        ...(p.detailError ? [`- No he podido leer el detalle: ${p.detailError}`] : []),
        ...(p.files?.length ? ["", "| Fichero | + | − |", "| --- | --- | --- |", ...p.files.map((f) => `| ${cell(f.path)} | ${f.additions} | ${f.deletions} |`),
          ...(p.changedFiles > p.files.length ? [`| … y ${p.changedFiles - p.files.length} más | | |`] : [])] : []),
        ...(p.body?.trim() ? ["", "### Descripción del PR", "", cut(p.body, 6000)] : []),
      ]), ""].join("\n");
  }
  // Playwright: where its configs are and the testing skills the person has, for the e2e tasks (and a hint for QA ones).
  function playwrightMd(playwright, skills) {
    return [
      ...(playwright.length ? ["## Playwright", "", "Configuración encontrada (ruta dentro de cada repo):", "",
        ...playwright.map((p) => `- ${p.repo ? `${p.repo}: ` : ""}\`${p.config}\``), "",
        "Lanza solo lo necesario: `npx playwright test <spec>` (o el script del package.json), desde la carpeta de esa configuración.", ""] : []),
      ...(skills.length ? ["## Skills de pruebas", "", "Úsalas si encajan: " + skills.map((s) => `/${s}`).join(", "), ""] : []),
    ];
  }
  // How the team tests (parseQaPlan in flow.mjs), word for word. The ticket is the person's to move, with the panel's buttons.
  function teamMd(team) {
    return !team ? [] : [
      `## Cómo prueba el equipo: ${team.title}`, "",
      "Del documento del equipo. Si no coincide con los pasos de arriba, manda esto.", "",
      ...(team.body.trim() ? [cut(team.body.trim().replace(/^(#{1,4}) /gm, "##$1 "), 6000), ""] : []),
      ...(team.steps.length ? ["Pasos: " + team.steps.join(" · "), ""] : []),
      "- Di al final, en una línea, si el resultado es OK o Error. No muevas el ticket: lo mueve la persona desde el panel.",
      "- Si hay que dejar pruebas o un comentario en el ticket, prepáralo y enséñaselo a la persona antes de publicarlo.", "",
    ];
  }
  const E2E_STEPS = {
    "e2e-write": [
      "1. Lee issue.md y prs.md. Si el código de un PR abierto no está en esta copia, tráelo como dice prs.md.",
      "2. Mira los specs de Playwright que ya hay (carpeta, fixtures, helpers, cómo se arranca la app) y sigue su estilo.",
      "3. Escribe un spec para este ticket: un test por criterio de aceptación, con selectores por rol o texto, sin esperas fijas.",
      "4. Ejecútalo hasta que pase con el código del PR. Si falla por un bug de la app, no lo escondas: déjalo fallando y dilo.",
      "5. Guarda la salida (y la traza o capturas si falla) en evidence/ y haz commit del spec en esta rama. No abras PR sin preguntar.",
    ],
    "e2e-run": [
      "1. Lee prs.md. Si el código de un PR abierto no está en esta copia, tráelo como dice prs.md.",
      "2. Instala lo que falte (dependencias, navegadores de Playwright) solo si hace falta.",
      "3. Lanza primero los specs que tocan los ficheros cambiados o la funcionalidad del ticket; luego el resto, si no tarda mucho.",
      "4. Guarda la salida, las trazas y las capturas de lo que falle en evidence/.",
      "5. Termina con un informe corto, en el chat y en evidence/REPORT.md: specs que pasan, fallan o son inestables, con el motivo y la ruta de su evidencia.",
    ],
  };
  function indexMd(i, found, comments, folder, { mode = "qa", playwright = [], skills = [], team = null } = {}) {
    if (E2E_STEPS[mode]) {
      return [
        `# ${mode === "e2e-write" ? "Test e2e" : "e2e"} de ${i.key} — ${i.summary}`, "",
        `Material reunido por el panel el ${new Date().toISOString().slice(0, 16).replace("T", " ")} (solo lectura de Jira y GitHub).`, "",
        "## Ficheros", "",
        `- issue.md — la incidencia: estado, criterios de aceptación${i.criteria ? "" : " (no tiene)"}, descripción, enlaces`,
        `- comments.md — ${comments.length} comentario(s)`,
        `- prs.md — ${found.prs.length} PR(s) enlazados: estado, rama, ficheros cambiados`,
        `- evidence/ — guarda aquí la salida, trazas, capturas y el informe (REPORT.md)`, "",
        ...playwrightMd(playwright, skills),
        "## Pasos", "", ...E2E_STEPS[mode], "",
        "## Reglas", "",
        "- Pregunta a la persona antes de ejecutar nada que escriba en entornos compartidos (staging, preproducción, producción, bases de datos o APIs compartidas, colas, correos reales).",
        "- No comentes ni cambies la incidencia en Jira, ni los PRs en GitHub, salvo que te lo pidan.",
        "- No cambies el código de la app para que los tests pasen: informa del fallo.",
        "",
        `Carpeta: ${folder}`, "",
      ].join("\n");
    }
    return [
      `# QA de ${i.key} — ${i.summary}`, "",
      `Material reunido por el panel el ${new Date().toISOString().slice(0, 16).replace("T", " ")} (solo lectura de Jira y GitHub).`, "",
      "## Ficheros", "",
      `- issue.md — la incidencia: estado, criterios de aceptación${i.criteria ? "" : " (no tiene)"}, descripción, enlaces`,
      `- comments.md — ${comments.length} comentario(s)`,
      `- prs.md — ${found.prs.length} PR(s) enlazados: estado, rama, ficheros cambiados`,
      `- evidence/ — guarda aquí capturas, logs y el informe (REPORT.md)`, "",
      "## Pasos", "",
      "1. Lee issue.md, comments.md y prs.md. Si el código de un PR abierto no está en esta copia, tráelo como dice prs.md.",
      "2. Escribe los casos de prueba manuales: uno por criterio de aceptación y por cada cambio visible de los PRs, con pasos y resultado esperado.",
      "3. Si la app se puede arrancar en local, arráncala y prueba cada caso en el navegador con Claude in Chrome. Guarda capturas en evidence/.",
      "4. Si el repo tiene Playwright (playwright.config.*, @playwright/test), busca los specs que tocan los ficheros cambiados o la funcionalidad y lánzalos solo a ellos; guarda la salida en evidence/.",
      "5. Termina con un informe corto, en el chat y en evidence/REPORT.md: una tabla caso → pasa / falla / no se puede probar, con el motivo y la ruta de su evidencia.",
      "",
      ...teamMd(team),
      "## Reglas", "",
      "- Pregunta a la persona antes de ejecutar nada que escriba en entornos compartidos (staging, preproducción, producción, bases de datos o APIs compartidas, colas, correos reales).",
      "- No comentes ni cambies la incidencia en Jira, ni los PRs en GitHub, salvo que te lo pidan.",
      "- No cambies el código para que las pruebas pasen: informa del fallo.",
      "",
      ...playwrightMd(playwright, skills),
      `Carpeta: ${folder}`, "",
    ].join("\n");
  }

  return {
    // Reads the issue, its comments and its PRs, writes the files and returns the folder and Claude's first message.
    // mode: "qa" (Probar (QA)), "e2e-write" (write this ticket's Playwright test) or "e2e-run" (run the e2e).
    // playwright: [{ repo, config }] found by the server; skills: names of the person's testing skills, mentioned to Claude.
    async gather(key, { repos = [], mode = "qa", playwright = [], skills = [], team = null } = {}) {
      if (!JIRA_ISSUE_RE.test(key)) throw new Error(L("Incidencia no válida"));
      if (!QA_MODES.has(mode)) throw new Error(L("Tipo de tarea no válido"));
      skills = skills.filter((s) => SKILL_RE.test(s)).slice(0, 8);
      playwright = playwright.filter((p) => p && typeof p.config === "string" && !p.config.split(/[\\/]/).includes("..")).slice(0, 10);
      const issue = await readIssue(key);
      let commentsError = "";
      const [comments, found] = await Promise.all([readComments(key).catch((e) => { commentsError = e.message; return []; }), findPrs(issue, repos)]);
      const id = `${key}-${crypto.randomBytes(4).toString("hex")}`;
      const folder = path.join(dir, id);
      fs.mkdirSync(path.join(folder, "evidence"), { recursive: true });
      const files = { "issue.md": issueMd(issue), "comments.md": commentsMd(issue, comments, commentsError), "prs.md": prsMd(issue, found, repos), "INDEX.md": indexMd(issue, found, comments, folder, { mode, playwright, skills, team }) };
      for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), text);
      fs.writeFileSync(path.join(folder, "meta.json"), JSON.stringify({ mode }));
      return {
        id, folder, files: Object.keys(files),
        issue: { key: issue.key, summary: issue.summary, status: issue.status, url: issue.url, hasCriteria: !!issue.criteria },
        comments: comments.length, prs: found.prs.map(({ repo, number, title, state, url, branch }) => ({ repo, number, title, state, url, branch })),
        mode, text: message(issue, folder, mode, skills, team),
      };
    },
    // What kind of task a QA folder is for ("qa", "e2e-write", "e2e-run"), read from the folder the panel wrote.
    modeOf(id) {
      const f = this.folderOf(id);
      if (!f) return null;
      try { const m = JSON.parse(fs.readFileSync(path.join(f, "meta.json"), "utf8")).mode; return QA_MODES.has(m) ? m : "qa"; } catch { return "qa"; }
    },
    // The PRs Jira's development panel links to an issue (by its numeric id): also used by "Listo para probar".
    linkedPrs: (issueId) => jiraPrs(String(issueId)),
    // The folder of a QA id, if the panel wrote it.
    folderOf(id) {
      if (!QA_ID_RE.test(String(id || ""))) return null;
      const f = path.join(dir, id);
      return fs.existsSync(path.join(f, "INDEX.md")) ? f : null;
    },
  };

  // Short on purpose: paths and steps. Everything else is in the files.
  function message(issue, folder, mode = "qa", skills = [], team = null) {
    const vars = { key: issue.key, sum: String(issue.summary).slice(0, 120), dir: folder };
    const tail = skills.length ? " " + L("Skills de pruebas que puedes usar: {list}.", { list: skills.map((s) => "/" + s).join(", ") }) : "";
    if (mode === "e2e-write") return L("Escribe el test e2e de Playwright de {key}: \"{sum}\". El material está en {dir}: empieza por INDEX.md (incidencia, criterios, PRs y dónde está la configuración de Playwright). " +
      "1) Sigue el estilo de los specs que ya hay. 2) Un test por criterio de aceptación. 3) Ejecútalo hasta que pase con el código del PR; si falla por un bug de la app, dilo. " +
      "4) Guarda la salida en evidence/ y haz commit del spec en esta rama; no abras PR sin preguntarme.", vars) + tail;
    if (mode === "e2e-run") return L("Ejecuta los e2e de Playwright para {key}: \"{sum}\". El material está en {dir}: empieza por INDEX.md. " +
      "1) Trae el código del PR como dice prs.md. 2) Lanza primero los specs relacionados con el ticket y luego el resto. " +
      "3) Acaba con un informe: pasan / fallan / inestables, con las rutas de las trazas y capturas en evidence/. No cambies el código para que pasen.", vars) + tail;
    return L("Prueba {key} como QA: \"{sum}\". El material está en {dir}: empieza por INDEX.md (incidencia, criterios, comentarios y PRs). " +
      "1) Lista los casos de prueba manuales. 2) Pruébalos en el navegador con Claude in Chrome si la app arranca en local. " +
      "3) Lanza los e2e de Playwright relacionados, si los hay. 4) Acaba con un informe: pasa / falla / no se puede probar, con las rutas de las evidencias. " +
      "Pregúntame antes de ejecutar nada que escriba en entornos compartidos.", vars)
      + (team ? " " + L("INDEX.md trae también cómo prueba el equipo: eso manda sobre estos pasos.") : "") + tail;
  }
}
