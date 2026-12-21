// node --test: the team's rules (Definition of Done, of Ready, Change Quality Record) read from its document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDeptReview, parseRules, recordFieldKind } from "./rules.mjs";
import { parseTeamConfig } from "./team.mjs";

test("a section of the team document: its list, in the team's words, and what the panel can check of each item", () => {
  const md = `# Carbon

## Configuración
- Idioma: inglés

## Definición de hecho
Lo que tiene que cumplir un ticket para cerrarlo.
- PR **mergeada**
- [x] Revisada y aprobada por otra persona
- Verificado en el entorno de PRE
- Tests unitarios donde haya lógica
- Sin bugs abiertos
- Acordado con producto

## Otra cosa
- No es parte de la lista
`;
  const r = parseRules([{ title: "Carbon", markdown: md }]);
  assert.equal(r.dod.title, "Definición de hecho");
  assert.deepEqual(r.dod.items.map((x) => [x.text, x.check]), [
    ["PR mergeada", "pr_merged"], ["Revisada y aprobada por otra persona", "reviewed"], ["Verificado en el entorno de PRE", "verified_env"],
    ["Tests unitarios donde haya lógica", "tests"], ["Sin bugs abiertos", "no_defect"], ["Acordado con producto", ""],
  ]);
  assert.equal(r.dod.items[2].env, "pre");
  assert.deepEqual([r.dor, r.record], [null, null], "no list, no rule");
});

test("a page of the team's with that title is the whole list; a table's first column counts too", () => {
  const pages = [
    { title: "Team", markdown: "## Configuración\n- Idioma: español" },
    { title: "Definition of Ready", markdown: "# Definition of Ready\nFuente: https://x\n\n| Item | Why |\n| --- | --- |\n| Acceptance criteria | so QA knows |\n| Estimated | for planning |\n| Linked to an epic | roadmap |\n| Owner assigned | |" },
    { title: "Registro de calidad del cambio", markdown: "Solo para cambios de alto riesgo.\n\n1. Resumen del cambio\n2. Plan de vuelta atrás\n3. Validación realizada\n4. PRs" },
  ];
  const r = parseRules(pages);
  assert.deepEqual(r.dor.items.map((x) => x.check), ["criteria", "estimate", "epic", "assignee"]);
  assert.deepEqual(r.record, { title: "Registro de calidad del cambio", when: "Solo para cambios de alto riesgo.", fields: ["Resumen del cambio", "Plan de vuelta atrás", "Validación realizada", "PRs"] });
  assert.deepEqual(r.record.fields.map(recordFieldKind), ["summary", "", "validation", "prs"], "a rollback plan is never the panel's");
  assert.deepEqual(parseRules([]), { dod: null, dor: null, record: null, bugLabels: null, deptReview: null });
});

test("Configuración: the words of a ready-for-QA comment and the rule for PR titles, only when the team writes them", () => {
  const c = parseTeamConfig(`## Configuración
- Aviso de listo para QA: «listo para QA», "ready for QA" o pasar a test
- Título de las PR: empieza por la clave del ticket de Jira
`);
  assert.deepEqual(c.qaPhrases, ["listo para qa", "ready for qa", "pasar a test"]);
  assert.equal(c.prTitle, "key");
  const none = parseTeamConfig("## Configuración\n- Idioma: inglés");
  assert.deepEqual([none.qaPhrases, none.prTitle], [[], ""]);
  assert.deepEqual(parseTeamConfig("## Settings\n- PR titles: short and clear").unknown, ["PR titles: short and clear"], "a rule the panel can't check is said, not guessed");
});

test("the template to start a team document from has every rule, so a team sees how to write them", async () => {
  const { TEMPLATE } = await import("./team.mjs");
  const { parseTargets } = await import("./health.mjs");
  const r = parseRules([{ title: "Nombre del equipo", markdown: TEMPLATE }]);
  assert.deepEqual([r.dod.items.length, r.dor.items.length, r.record.fields.length], [5, 4, 4]);
  assert.deepEqual([r.bugLabels.groups.map((g) => g.prefix), r.bugLabels.escape, r.bugLabels.recurrence], [["quality-impact-", "quality-root-cause-"], "quality-escape", "quality-recurrence"]);
  assert.ok(r.dod.items.every((x) => x.check), "the panel can check every item of the example");
  assert.deepEqual(Object.keys(parseTargets(TEMPLATE)), ["stuck_days", "pr_old_days", "epic_risk_days", "ready_sprint"]);
  const c = parseTeamConfig(TEMPLATE);
  assert.deepEqual([c.qaPhrases, c.prTitle, c.unknown], [["listo para qa", "ready for qa"], "key", []]);
});

test("the departments' review: one department per line, its role, what it looks at, and when", () => {
  const md = "# Equipo\n\n## Revisión por departamentos\n\nCuándo: a mano\n\n- **Producto (PM)**: ¿es lo que pide el ticket?\n- Ingeniería — diseño y refactor\n- QA: criterios de aceptación\n- Seguridad\n\n## Otra cosa\n\n- no es un departamento\n";
  const r = parseDeptReview([{ title: "Equipo", markdown: md }]);
  assert.equal(r.title, "Revisión por departamentos");
  assert.equal(r.mode, "manual");
  assert.deepEqual(r.depts, [
    { id: "d1", name: "Producto", role: "pm", look: "¿es lo que pide el ticket?" },
    { id: "d2", name: "Ingeniería", role: "dev", look: "diseño y refactor" },
    { id: "d3", name: "QA", role: "qa", look: "criterios de aceptación" },
    { id: "d4", name: "Seguridad", role: "", look: "" },
  ]);
  assert.equal(parseDeptReview([{ title: "T", markdown: "## Department review\n\nNever, for now.\n\n- Product: scope" }]).mode, "off");
  assert.equal(parseDeptReview([{ title: "T", markdown: "## Department review\n\n- Product: scope" }]).mode, "auto");
  assert.equal(parseDeptReview([{ title: "T", markdown: "## Department review\n\nNothing yet." }]), null); // no departments, no review
  assert.equal(parseDeptReview([{ title: "T", markdown: "## Definition of Done\n\n- PR merged" }]), null);
});

test("the example the page offers to copy is a department review the panel reads, in both languages", async () => {
  const fs = await import("node:fs");
  for (const lang of ["es", "en"]) {
    const ex = JSON.parse(fs.readFileSync(new URL(`./i18n/${lang}/page.json`, import.meta.url), "utf8")).norms.dept_example;
    const r = parseDeptReview([{ title: "", markdown: ex }]);
    assert.equal(r.mode, "auto", lang);
    assert.deepEqual(r.depts.map((d) => d.role), ["pm", "dev", "qa"], lang);
    assert.ok(r.depts.every((d) => d.look), lang);
  }
});
