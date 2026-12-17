import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pageSkill, parseTeamConfig, parseTeamDoc, roleInTeam, skillChanges, skillsFor, writePlugin, roleOf, slug, TEMPLATE } from "./team.mjs";

const DOC = `# Carbon Squad

Fuente: https://x.atlassian.net/wiki/spaces/CS/pages/1 · versión 3

Intro that is not a skill.

## Para todos

### Cómo creamos tickets en Jira
Título en imperativo. Siempre con criterios de aceptación.

- Tipo: Historia, Bug o Tarea.

### Definition of Done
1. Revisado por otra persona.
2. Probado por QA.

## DEV

### Cómo abrimos PRs
Una PR por ticket, con la clave en el título.

## QA (Quality)

### Cómo probamos un ticket
En staging, con los criterios de aceptación delante.

\`\`\`
## not a heading inside code
\`\`\`

## EM

### Triaje
Cada lunes repasamos el backlog del tablero.

## PM

### Cómo escribimos una épica
Objetivo, alcance y métricas.
`;

test("role headings are recognised in Spanish and English", () => {
  assert.equal(roleOf("Para todos"), "all");
  assert.equal(roleOf("Everyone"), "all");
  assert.equal(roleOf("**DEV**"), "dev");
  assert.equal(roleOf("QA (Quality)"), "qa");
  assert.equal(roleOf("Engineering Manager"), "em");
  assert.equal(roleOf("Producto"), "pm");
  assert.equal(roleOf("Definition of Done"), "");
  assert.equal(slug("Cómo creamos tickets en Jira"), "como-creamos-tickets-en-jira");
});

test("each heading inside a role section becomes a skill with its body and a one-line description", () => {
  const skills = parseTeamDoc(DOC, "Carbon Squad");
  assert.deepEqual(skills.map((s) => [s.role, s.name]), [
    ["all", "como-creamos-tickets-en-jira"], ["all", "definition-of-done"], ["dev", "como-abrimos-prs"],
    ["qa", "como-probamos-un-ticket"], ["em", "triaje"], ["pm", "como-escribimos-una-epica"],
  ]);
  const t = skills[0];
  assert.match(t.body, /Siempre con criterios de aceptación/);
  assert.match(t.body, /Tipo: Historia/);
  assert.equal(t.description, "Título en imperativo.");
  assert.match(skills[3].body, /## not a heading inside code/);
  assert.ok(!skills.some((s) => /Intro/.test(s.body)));
});

test("a person gets everyone's skills plus their role's", () => {
  const skills = parseTeamDoc(DOC, "Carbon Squad");
  assert.deepEqual(skillsFor(skills, "qa").map((s) => s.name), ["como-creamos-tickets-en-jira", "definition-of-done", "como-probamos-un-ticket"]);
  assert.deepEqual(skillsFor(skills, "em").map((s) => s.name), ["como-creamos-tickets-en-jira", "definition-of-done", "triaje"]);
});

test("without role headings every top heading is a skill for everyone; empty sections are skipped", () => {
  const skills = parseTeamDoc("# Equipo\n\n## Definition of Done\nTodo probado.\n\n## Vacía\n\n## Procesos\nDaily a las 10.", "Equipo");
  assert.deepEqual(skills.map((s) => [s.role, s.name]), [["all", "definition-of-done"], ["all", "procesos"]]);
  assert.deepEqual(parseTeamDoc("", "x"), []);
});

test("a page that repeats its name as its only top heading is read one level down", () => {
  const skills = parseTeamDoc("# Página\n\nFuente: x\n\n# Carbon Squad\n\nIntro:\n\n## Definition of Done\nTodo probado\n\n## Procesos\nDaily a las 10:", "Página");
  assert.deepEqual(skills.map((s) => s.name), ["definition-of-done", "procesos"]);
  assert.equal(skills[0].description, "Todo probado.");
  assert.equal(skills[1].description, "Daily a las 10.");
});

test("the template parses into skills for every role", () => {
  const roles = new Set(parseTeamDoc(TEMPLATE).map((s) => s.role));
  assert.deepEqual([...roles].sort(), ["all", "dev", "em", "pm", "qa"]);
});

test("the plugin has a manifest and one SKILL.md per skill, rebuilt without leftovers", () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "team-")), "plugin");
  const skills = skillsFor(parseTeamDoc(DOC, "Carbon Squad"), "dev");
  const name = writePlugin(dir, { team: "Carbon Squad", url: "https://x/1", skills });
  assert.equal(name, "carbon-squad");
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, ".claude-plugin", "plugin.json"), "utf8")).name, "carbon-squad");
  const md = fs.readFileSync(path.join(dir, "skills", "definition-of-done", "SKILL.md"), "utf8");
  assert.match(md, /^---\nname: definition-of-done\ndescription: "Carbon Squad: Definition of Done\. .*"\n---\n/);
  assert.match(md, /Probado por QA/);
  assert.deepEqual(fs.readdirSync(path.join(dir, "skills")).sort(), ["como-abrimos-prs", "como-creamos-tickets-en-jira", "definition-of-done"]);
  writePlugin(dir, { team: "Carbon Squad", url: "https://x/1", skills: skills.slice(0, 1) });
  assert.deepEqual(fs.readdirSync(path.join(dir, "skills")), ["como-creamos-tickets-en-jira"]);
  assert.ok(!fs.readdirSync(path.dirname(dir)).some((f) => f.includes(".tmp-")));
});

test("the team's configuration: board, language and roles, as a list or a table", () => {
  const list = `# Carbon\n\n## Configuración\n- **Tablero de Jira:** [Carbon](https://Acme.atlassian.net/jira/software/c/projects/UM/boards/42?x=1)\n- Idioma de comunicaciones: Inglés\n\n### Roles\n- @Ana Pérez: QA\n- Luis Gil (luis@acme.com) — Engineering manager\n- DEV: Eva, Iu Mas y Noa\n- Idioma raro\n\n## Para todos\n\n### Definition of Done\nProbado.\n`;
  const c = parseTeamConfig(list);
  assert.deepEqual(c.board, { id: "42", host: "acme.atlassian.net" });
  assert.equal(c.lang, "en");
  assert.deepEqual(c.people.map((p) => [p.name, p.email, p.role]), [["Ana Pérez", "", "qa"], ["Luis Gil", "luis@acme.com", "em"], ["Eva", "", "dev"], ["Iu Mas", "", "dev"], ["Noa", "", "dev"]]);
  // The configuration is not a skill, with or without role headings.
  assert.deepEqual(parseTeamDoc(list, "Carbon").map((s) => s.name), ["definition-of-done"]);
  assert.deepEqual(parseTeamDoc("# T\n\n## Settings\nLanguage: English\n\n## How we ship\nOften.\n\n## DoD\nTested.", "T").map((s) => s.name), ["how-we-ship", "dod"]);

  // Names that are links: a mail link gives the email too, and the ":" inside an address doesn't split the line.
  const links = "## Config\n- [Eva Mas](mailto:Eva@acme.com): PM\n- **[Iu](https://acme.atlassian.net/wiki/people/557058:ab-1)**: DEV\n- QA: [Ana](mailto:ana@acme.com?subject=Hi), [luis@acme.com](mailto:luis@acme.com)\n- Noa <mailto:noa@acme.com>: EM\n\n| [Pau](mailto:pau@acme.com) | DEV |\n";
  assert.deepEqual(parseTeamConfig(links).people.map((p) => [p.name, p.email, p.role]), [["Eva Mas", "eva@acme.com", "pm"], ["Iu", "", "dev"], ["Ana", "ana@acme.com", "qa"], ["", "luis@acme.com", "qa"], ["Noa", "noa@acme.com", "em"], ["Pau", "pau@acme.com", "dev"]]);

  const table = "## Settings\n\n| Language | Spanish |\n| --- | --- |\n\n| Person | Email | Role |\n| --- | --- | --- |\n| Ana | ana@acme.com | PM, QA |\n";
  const t = parseTeamConfig(table);
  assert.equal(t.lang, "es");
  assert.deepEqual(t.people, [{ name: "Ana", email: "ana@acme.com", role: "pm" }]);

  assert.equal(parseTeamConfig("## Para todos\n### Config de CI\nNo."), null);
  assert.deepEqual(parseTeamConfig("## Config\n- Idioma: klingon\n- Tablero: el de siempre").unknown, ["Idioma: klingon", "Tablero: el de siempre"]);
  // The template can be copied as it is.
  assert.ok(parseTeamConfig(TEMPLATE).board && parseTeamConfig(TEMPLATE).lang === "en");
});

test("your role, from your Atlassian account", () => {
  const people = [{ name: "Ana Pérez", email: "", role: "qa" }, { name: "Ana", email: "", role: "pm" }, { name: "", email: "luis@acme.com", role: "em" }, { name: "Eva", email: "", role: "dev" }];
  assert.equal(roleInTeam(people, { name: "ana perez", email: "x@y.z" }), "qa");
  assert.equal(roleInTeam(people, { name: "Luis", email: "Luis@acme.com" }), "em");
  assert.equal(roleInTeam(people, { name: "Eva Mas Roca" }), "dev");
  assert.equal(roleInTeam(people, { name: "Ana Pérez Gil" }), "", "two fit: nobody guesses");
  assert.equal(roleInTeam(people, {}), "");
});

test("a whole page as one skill", () => {
  const k = pageSkill({ title: "Definition of Done", section: "Team", markdown: "# Definition of Done\n\nFuente: https://x · versión 2\n\n## Resumen\n\nUn ticket está hecho cuando está en producción. Y más.\n" });
  assert.deepEqual([k.role, k.name, k.description], ["all", "definition-of-done", "Un ticket está hecho cuando está en producción."]);
  assert.ok(k.body.startsWith("## Resumen"));
  assert.equal(pageSkill({ title: "How to test", section: "Team › QA", markdown: "x" }).role, "qa");
  // A page the team document links: the innermost role on its way counts.
  assert.equal(pageSkill({ title: "Code review", section: "Equipo › DEV › Code review", markdown: "x" }).role, "dev");
  assert.equal(pageSkill({ title: "Commits", section: "Equipo › Skills", markdown: "x" }).role, "all");
});

test("what an update did to the skills: new, gone and changed ones, by title", () => {
  const was = parseTeamDoc("## A\nfirst body\n\n## B\nsecond body\n\n## C\nthird body"), now = parseTeamDoc("## B\nsecond body\n\n## C\nanother body\n\n## D\nnew body");
  assert.deepEqual(skillChanges(was, now), { added: ["D"], removed: ["A"], changed: ["C"] });
  assert.deepEqual(skillChanges(now, now), { added: [], removed: [], changed: [] });
  assert.deepEqual(skillChanges(now, []).removed, ["B", "C", "D"]);
});
