// Suggested standards for a repo, by rules and by Claude.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import * as quality from "../quality.mjs";
import { git } from "./git.mjs";
import { L, langName, uiLang } from "./i18n.mjs";
import { qualityState } from "./quality-state.mjs";
import { addSpend } from "./spend.mjs";
import { CLAUDE } from "./system.mjs";
import { readJSON } from "./util.mjs";

// Ready-made proposals for this folder, read from its build files: each with why it is proposed.
export function qualitySuggestions(cwd) {
  const out = [];
  const has = (f) => fs.existsSync(path.join(cwd, f));
  const add = (name, run, why, extra = {}) => { if (!out.some((x) => x.run && x.run === run)) out.push({ name, kind: run ? "command" : "manual", ...(run && { run }), why, ...extra }); };
  const pkg = readJSON(path.join(cwd, "package.json"), null);
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  if (pkg?.scripts) {
    const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lockb") || has("bun.lock") ? "bun" : "npm";
    const cmd = (k) => k === "test" ? `${pm} test` : pm === "npm" ? `npm run ${k}` : `${pm} run ${k}`;
    const NAMES = { test: "quality.tests_pass", lint: "quality.lint_passes", typecheck: "quality.types_check", "type-check": "quality.types_check", check: "quality.project_checks", build: "quality.builds", "format:check": "quality.formatting_correct", e2e: "quality.end_end_tests", "test:e2e": "quality.end_end_tests" };
    for (const [k, name] of Object.entries(NAMES)) if (pkg.scripts[k]) add(L(name), cmd(k), L("quality.k_script_package_json", { k }), k === "build" || k.includes("e2e") ? { blocking: false } : {});
    if (!pkg.scripts.typecheck && !pkg.scripts["type-check"] && deps.typescript && has("tsconfig.json")) add(L("quality.types_check"), `${pm === "npm" ? "npx" : pm + " exec"} tsc --noEmit`, L("quality.uses_typescript_no_type_check"));
    if (deps["@playwright/test"] && !pkg.scripts.e2e && !pkg.scripts["test:e2e"]) add(L("quality.end_end_tests"), `${pm === "npm" ? "npx" : pm + " exec"} playwright test`, L("quality.playwright_installed"), { blocking: false });
  }
  if (has("Cargo.toml")) { add(L("quality.tests_pass"), "cargo test", L("quality.rust_project")); add(L("quality.lint_passes"), "cargo clippy -- -D warnings", L("quality.rust_project")); }
  if (has("go.mod")) { add(L("quality.tests_pass"), "go test ./...", L("quality.go_project")); add(L("quality.no_go_vet_warnings"), "go vet ./...", L("quality.go_project")); }
  if (has("pyproject.toml") || has("pytest.ini") || has("setup.py")) add(L("quality.tests_pass"), "pytest -q", L("quality.python_project"));
  try {
    const mk = fs.readFileSync(path.join(cwd, "Makefile"), "utf8");
    for (const k of ["test", "lint", "check"]) if (new RegExp(`^${k}:`, "m").test(mk)) add(`make ${k}`, `make ${k}`, L("quality.makefile_target_k", { k }));
  } catch {}
  // Something a person sees: a visual check nobody can run as a command (yet).
  const ui = ["react", "vue", "svelte", "@angular/core", "next", "nuxt", "solid-js", "astro"].some((d) => deps[d]) || fs.existsSync(path.join(cwd, "index.html"));
  // Screenshots of the app: when there is a UI and a script that serves it, guess its address from the framework.
  const devScript = pkg?.scripts && ["dev", "start", "serve"].find((k) => pkg.scripts[k]);
  if (ui && devScript && !out.some((x) => x.kind === "screens")) {
    const sc = pkg.scripts[devScript];
    const port = /--port[ =](\d{2,5})|-p[ =](\d{2,5})/.exec(sc)?.slice(1).find(Boolean) || /(?:^|[\s:=])(\d{4,5})(?=\s|$)/.exec(sc)?.[1]
      || (deps.next || deps.nuxt || deps["react-scripts"] || deps["@remix-run/dev"] ? 3000 : deps.astro ? 4321 : deps["@angular/core"] ? 4200 : deps.vite || deps["@sveltejs/kit"] ? 5173 : 3000);
    const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lockb") || has("bun.lock") ? "bun" : "npm";
    out.push({ name: L("quality.app_screenshots_mobile_desktop"), kind: "screens", url: `http://localhost:${port}`, pages: ["/"], viewports: [375, 1440], dark: false,
      start: `${pm} run ${devScript}`, files: ["**/*.{tsx,jsx,vue,svelte,astro,html,css,scss}"],
      why: L("quality.ui_k_script_panel_opens", { k: devScript }) });
  }
  if (ui) add(L("quality.visual_check_browser"), "", L("quality.ui_someone_looks_change_screen"),
    { note: L("quality.if_change_ui_say_which") });
  if (has(".github/workflows")) add(L("quality.pr_checks_pass"), "", L("quality.repo_has_workflows"), { kind: "checks" });
  if (has(".github/CODEOWNERS") || has("CODEOWNERS")) add(L("quality.approved_code_owner"), "", L("quality.repo_codeowners_areas_owners"));
  return out.slice(0, 12);
}

// Proposals tailored by Claude: it reads what the repo says about itself (no tools, nothing runs) plus what the
// person tells about their team, and answers with standards for them to review. Nothing is saved here.
export async function qualityPropose(scope, about) {
  const cwd = scope.cwd;
  const read = (f, n = 3000) => { try { return fs.readFileSync(path.join(cwd, f), "utf8").slice(0, n); } catch { return ""; } };
  const pkg = readJSON(path.join(cwd, "package.json"), null);
  let root = [];
  try { root = fs.readdirSync(cwd).filter((f) => !/^(node_modules|\.git)$/.test(f)).slice(0, 80); } catch {}
  let workflows = [];
  try { workflows = fs.readdirSync(path.join(cwd, ".github/workflows")).filter((f) => /\.ya?ml$/.test(f)).slice(0, 3); } catch {}
  // Team size only (names stay here): how many people committed in the last year.
  const authors = await git(cwd, "shortlog", "-sne", "--no-merges", "--since=1.year", "HEAD");
  const people = authors.ok ? authors.out.split("\n").filter(Boolean).length : 0;
  const parts = [
    ["Archivos en la raíz", root.join("  ")],
    ["package.json", pkg ? JSON.stringify({ name: pkg.name, scripts: pkg.scripts, dependencies: Object.keys(pkg.dependencies || {}), devDependencies: Object.keys(pkg.devDependencies || {}) }).slice(0, 3000) : ""],
    ...["README.md", "PRODUCT.md", "CLAUDE.md", "CONTRIBUTING.md", "AGENTS.md"].map((f) => [f, read(f)]),
    ...workflows.map((f) => [".github/workflows/" + f, read(".github/workflows/" + f, 2000)]),
    ["CODEOWNERS", read(".github/CODEOWNERS", 800) || read("CODEOWNERS", 800)],
    ["Equipo", people ? `${people} personas han hecho commits en el último año` : ""],
    ["Estándares que ya tiene", JSON.stringify(qualityState(scope).all.map(({ name, kind, run }) => ({ name, kind, run })))],
    ["Lo que cuenta la persona de su app, equipo o empresa", String(about || "").slice(0, 2000)],
  ].filter(([, v]) => v);
  const prompt = parts.map(([k, v]) => `## ${k}\n${v}`).join("\n\n") + `

Propón entre 3 y 8 estándares de calidad para las tareas que Claude Code hace en este repo: lo que este equipo debería exigir antes de dar un cambio por terminado.
- "command": lo comprueba un comando que ya existe en el repo (un script, un objetivo de make, lo que corre en CI). Sin tuberías, redirecciones ni &&. Código de salida 0 = cumple. No inventes scripts que no existen.
- "screens": el panel abre la app en Chrome y guarda capturas como prueba (para personas y para Claude); falla si una página no carga, con errores de JavaScript o con scroll horizontal. Campos: "url" (dirección local donde se sirve, p. ej. http://localhost:5173), "pages" (rutas, p. ej. ["/", "/checkout"]), "viewports" (anchos en px, p. ej. [375, 1440]), "dark" (true para capturar también en modo oscuro), "start" (comando que sirve la app si no está arrancada, p. ej. "pnpm run dev"). Proponlo solo si el repo tiene interfaz web.
- "design": como "screens", pero compara cada frame con su diseño (un frame de Figma o un PNG del repo) y falla si difiere más de "maxDiff" % de píxeles o si un revisor con IA ve diferencias claras. Campos: "url", "start", "frames" ([] si aún no se conocen los enlaces: la persona los añadirá), "maxDiff" (p. ej. 3). Proponlo si la persona habla de Figma, diseño o "pixel perfect".
- "checks": pasan todos los checks de la PR en GitHub; el panel los sigue al abrirla y no mueve el ticket hasta que pasan. Proponlo si el repo tiene workflows.
- "manual": lo confirma una persona (revisión visual, QA, aprobación de alguien concreto…).
- "files": patrones glob cuando solo aplica a una parte (p. ej. ["src/ui/**"]); vacío = cualquier cambio.
- "blocking": false para lo lento o lo que solo debe avisar.
- "note": instrucción breve para Claude (cómo cumplirlo, qué mirar).
- "why": por qué se lo propones a este equipo, en una frase.
Escribe en el idioma de la persona (${langName(uiLang)}). Responde SOLO con JSON: {"standards":[{"name","kind","run","url","pages","viewports","dark","start","frames","maxDiff","files","blocking","note","why"}]}`;
  let out = "";
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 120_000);
  try {
    const q = query({
      prompt,
      options: {
        cwd: os.tmpdir(), model: PROPOSE_MODEL, tools: [], maxTurns: 1, settingSources: [], persistSession: false,
        systemPrompt: "Ayudas a equipos de software a definir estándares de calidad concretos y comprobables. Respondes solo con JSON válido.",
        pathToClaudeCodeExecutable: CLAUDE, abortController: ac,
      },
    });
    for await (const m of q) {
      if (m.type === "result") {
        if (m.subtype === "success") out = String(m.result || "");
        const cost = Number(m.total_cost_usd) || 0;
        if (cost) addSpend(cost);
      }
    }
  } finally { clearTimeout(timer); }
  let list = [];
  try { list = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)).standards || []; } catch {}
  const ok = list.slice(0, 10).flatMap((x) => { try { return [{ ...quality.clean(x, L), why: String(x.why || "").slice(0, 300) }]; } catch { return []; } });
  if (!ok.length) throw new Error(L("quality.claude_returned_no_valid_proposals"));
  return ok;
}
const PROPOSE_MODEL = process.env.CLAUDE_PANEL_PROPOSE_MODEL || "sonnet";
