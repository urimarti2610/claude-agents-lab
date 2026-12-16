// What the demo panel (demo.mjs) shows: invented projects, tasks, PRs, tickets and a team document. Nobody's real data.
const DAY = 86_400_000;
const at = (days) => new Date(Date.now() - days * DAY).toISOString();
const ci = (...names) => names.map((n) => ({ name: n.replace(/^!/, ""), status: "COMPLETED", conclusion: n[0] === "!" ? "FAILURE" : "SUCCESS", detailsUrl: "https://github.com/acme" }));
const pr = (number, title, headRefName, over = {}) => ({
  number, title, headRefName, baseRefName: "main", author: { login: "marta" }, isDraft: false, url: "", reviewDecision: "", mergeStateStatus: "CLEAN", statusCheckRollup: ci("test", "build"),
  additions: 38, deletions: 6, changedFiles: 4, updatedAt: at(0.2), createdAt: at(2), latestReviews: [], ...over,
});
const run = (databaseId, workflowName, conclusion, over = {}) => ({ databaseId, workflowName, displayTitle: "Merge pull request", status: "completed", conclusion, headBranch: "main", event: "push", url: "https://github.com/acme", createdAt: at(0.05), ...over });
const alert = (number, name, severity, summary, fixed) => ({ number, html_url: "https://github.com/acme", security_advisory: { severity, summary, ghsa_id: "GHSA-demo" }, dependency: { package: { name, ecosystem: "npm" }, manifest_path: "package.json" }, security_vulnerability: { first_patched_version: { identifier: fixed } }, created_at: at(3) });

// folder -> its repos (one called "" is the folder itself). claudeMd: whether the repo has instructions.
export const PROJECTS = [
  { name: "academia", repos: [{ name: "", claudeMd: true, prs: [pr(77, "Corregir la pregunta 8 del test", "ENG-9-pregunta-8", { statusCheckRollup: [{ name: "test", status: "IN_PROGRESS" }], mergeStateStatus: "BLOCKED" })] }] },
  { name: "blog-de-viajes", repos: [{ name: "", claudeMd: true, changes: 2, prs: [pr(52, "Mapa en la portada", "mapa-portada")] }] },
  { name: "cafe", repos: [
    { name: "cafe-admin", claudeMd: true, runs: [run(9001, "Deploy", "failure"), run(9000, "CI", "success")] },
    { name: "cafe-api", claudeMd: true, alerts: [alert(4, "pay-kit", "high", "Importes sin validar al devolver un pago", "4.2.1")] },
    { name: "cafe-emails", claudeMd: false, prs: [pr(18, "Dos direcciones en el correo del pedido", "CAF-28-dos-direcciones", { reviewDecision: "APPROVED" })] },
    { name: "cafe-web", claudeMd: true, e2e: true, skill: "nueva-pagina", checks: [{ id: "tests", name: "Tests y build", kind: "command", run: "npm test" }, { id: "movil", name: "Se ve bien en el móvil", kind: "manual" }], changes: 1, prs: [pr(41, "Filtro de cafés por tueste", "CAF-30-filtro-tueste", { statusCheckRollup: ci("!test", "build"), mergeStateStatus: "UNSTABLE" })],
      issues: [{ number: 12, title: "El menú tapa el título en pantallas pequeñas", url: "https://github.com/acme/cafe-web/issues/12", author: { login: "leo" }, assignees: [], labels: [{ name: "bug", color: "d73a4a" }], updatedAt: at(1) }] },
  ] },
  { name: "portfolio", repos: [{ name: "", claudeMd: false, alerts: [alert(1, "marked-lite", "low", "Una expresión regular lenta", "2.0.3")] }] },
  { name: "recetas", repos: [{ name: "", claudeMd: true }] },
  { name: "yoga", repos: [{ name: "", claudeMd: true }] },
];

// Tasks already there. `act`: what the stand-in for Claude does with the message (fake-claude.cjs); none: it was finished before.
export const TASKS = [
  { project: "blog-de-viajes", title: "Añadir el mapa a la portada", hours: 0.3, ask: "Pon en la portada un mapa con los sitios de los que he escrito.", reply: "El mapa ya está en la portada, con los **34 sitios**. En el móvil se ve como lista, porque el mapa quedaba muy pequeño." },
  { project: "cafe", title: "CAF-28 · Pedidos con dos direcciones", jiraKey: "CAF-28", hours: 0.1, ask: "Permite una dirección de envío y otra de facturación.", act: "question", say: "Ya está en la API y en el correo. Me falta un detalle de la web.",
    questions: [{ header: "Dirección", question: "¿La dirección de facturación se pide siempre o solo si es distinta?", multiSelect: false, options: [{ label: "Solo si es distinta", description: "Una casilla la muestra. Menos campos para casi todos." }, { label: "Siempre", description: "Las dos a la vista en el mismo paso." }] }] },
  { project: "cafe", title: "Filtro de cafés por tueste", jiraKey: "CAF-30", hours: 0.05, ask: "Añade un filtro por tueste a la lista de cafés.", act: "slow", say: "Estoy arreglando el test que falla en el filtro." },
  { project: "academia", title: "ENG-9 · Recordar la última lección", jiraKey: "ENG-9", hours: 0.02, ask: "Al volver, abre la última lección que se estaba viendo.", act: "slow", say: "Guardo la lección en el perfil y escribo los tests." },
  { project: "recetas", title: "Receta de lentejas con verduras", hours: 26, ask: "Escribe la receta de lentejas con verduras para cuatro.", reply: "La receta está publicada, con los pasos y la lista de la compra." },
  { project: "recetas", title: "Arreglar las fotos que tardan en cargar", hours: 80, ask: "Las fotos tardan mucho en el móvil.", reply: "Ahora pesan un 70 % menos." },
  { project: "yoga", title: "Horario de enero", hours: 50, archived: true, ask: "Actualiza el horario de enero.", reply: "El horario de enero ya está en la web." },
];

export const STATES = ["To Do", "In progress", "In code review", "Ready for QA", "In QA", "Ready for deployment", "Post Deploy verification", "Done"];
// Every ticket hangs from its project's epic: with epics in the document, the panel only shows those.
const t = (key, summary, status, who = "", over = {}) => ({ key, summary, status, who, type: "Task", epic: over.type === "Epic" ? "" : key.replace(/\d+$/, "1"), days: 1, ...over });
export const JIRA = {
  CAF: { name: "Café", project: "cafe", sprint: { id: 7, name: "Sprint 12", goal: "Pagos y envíos sin sorpresas" }, tickets: [
    t("CAF-1", "Pagos y envíos", "In progress", "Marta", { type: "Epic" }),
    t("CAF-31", "Cupones de regalo", "To Do", "", { type: "Story" }),
    t("CAF-33", "Aviso de poco stock", "To Do", "Leo"),
    t("CAF-28", "Pedidos con dos direcciones", "In progress", "Marta", { type: "Story", days: 2 }),
    t("CAF-29", "Pagar con el móvil", "In progress", "Nadia", { type: "Story", days: 5, flagged: true }),
    t("CAF-30", "Filtro de cafés por tueste", "In code review", "Marta", { days: 4 }),
    t("CAF-24", "Error al cambiar la dirección de envío", "Ready for QA", "Iván", { type: "Bug" }),
    t("CAF-25", "Exportar pedidos a CSV", "In QA", "Marta"),
    t("CAF-22", "La web se cierra al girar el móvil", "Ready for deployment", "Leo", { type: "Bug" }),
    t("CAF-20", "Nuevo carrito vacío", "Post Deploy verification", "Marta", { type: "Story" }),
    t("CAF-18", "Guardar la tarjeta para otra compra", "Done", "Nadia", { days: 3 }),
  ] },
  ENG: { name: "Academia", project: "academia", sprint: null, tickets: [
    t("ENG-1", "Cursos con certificado", "In progress", "Marta", { type: "Epic" }),
    t("ENG-12", "Certificado al terminar un curso", "To Do", "", { type: "Story" }),
    t("ENG-9", "Recordar la última lección", "In progress", "Marta"),
  ] },
};

const TEAM = `# Cómo trabajamos

## Configuración
- Idioma: español

## Para todos

### Flujo de Jira
| Estado | Qué significa | Quién lo mueve | Qué comprobar |
| --- | --- | --- | --- |
| To Do | Cumple la Definition of Ready y nadie lo ha empezado | PM | Tiene criterios de aceptación y estimación |
| In progress | Alguien lo está haciendo | el panel | Hay un plan aprobado antes de escribir código |
| In code review | Tiene una PR abierta | el panel | Tests, build y capturas en verde |
| Ready for QA | La PR está fusionada y en el entorno de pruebas | Jira, al fusionar | La PR dice cómo probarlo |
| In QA | QA lo está probando | QA | Un caso por cada criterio de aceptación |
| Ready for deployment | QA ha dado el OK | QA | Las evidencias están en el ticket |
| Post Deploy verification | Está en producción | Jira, al desplegar | Se ha mirado en producción |
| Done | Producto ha dado el visto bueno | PM | Nada pendiente |

### Pull requests pequeñas
Una PR resuelve un solo ticket y se revisa en menos de un día.

## DEV

### Tests antes de la PR
Ningún cambio se da por hecho sin tests, build y capturas.

## QA

### Cómo probamos un ticket
Los casos salen de los criterios de aceptación. Se prueba en el navegador y con casos límite.
- Un caso por criterio de aceptación
- Repetirlo en el móvil
- OK → Ready for deployment
- Error → In progress

## EM

### Cuándo un ticket está atascado
Más de un día en revisión o en QA.

## PM

### Cómo escribimos un ticket
Qué problema resuelve, para quién, y criterios de aceptación que se puedan comprobar.
`;
const projectDoc = (title, epic, repos) => `# ${title}

## Repos
${repos.map((r) => "- acme/" + r).join("\n")}

## Equipo
- [Cómo trabajamos](https://github.com/acme/docs/blob/main/equipo.md)

## Épicas
- [${epic}](https://demo-panel.atlassian.net/browse/${epic})

## Enlaces
- [Guía de marca](https://github.com/acme/docs/blob/main/marca.md)
`;
export const DOCS = {
  "equipo.md": TEAM,
  "marca.md": "# Guía de marca\n\nTono cercano. Frases cortas.\n",
  "cafe.md": projectDoc("Café", "CAF-1", ["cafe-web", "cafe-api", "cafe-admin", "cafe-emails"]),
  "academia.md": projectDoc("Academia", "ENG-1", ["academia"]),
};
