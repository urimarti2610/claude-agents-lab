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
    { name: "cafe-web", claudeMd: true, e2e: true, skill: "nueva-pagina", checks: [{ id: "tests", name: "Tests y build", kind: "command", run: "npm test" }, { id: "movil", name: "Se ve bien en el móvil", kind: "manual" }], changes: 1, prs: [pr(41, "Filtro de cafés por tueste", "CAF-30-filtro-tueste", { statusCheckRollup: ci("!test", "build"), mergeStateStatus: "UNSTABLE", canUpdate: true })],
      issues: [{ number: 12, title: "El menú tapa el título en pantallas pequeñas", url: "https://github.com/acme/cafe-web/issues/12", author: { login: "leo" }, assignees: [], labels: [{ name: "bug", color: "d73a4a" }], updatedAt: at(1) }] },
  ] },
  { name: "portfolio", repos: [{ name: "", claudeMd: false, alerts: [alert(1, "marked-lite", "low", "Una expresión regular lenta", "2.0.3")] }] },
  { name: "recetas", repos: [{ name: "", claudeMd: true }] },
  { name: "yoga", repos: [{ name: "", claudeMd: true }] },
];

// Only with DEMO_FULL=1: a folder whose repos have every case of the GitHub tab, owned by the signed-in account ("demo").
const bot = { login: "dependabot" }, ana = { login: "ana" };
const thread = (path, line, login, body) => ({ isResolved: false, isOutdated: false, path, line, comments: { nodes: [{ author: { login }, body, url: "https://github.com/demo" }] } });
export const FULL = { name: "taller", repos: [
  { name: "notas", claudeMd: true, off: { alerts: true, code: true, secrets: true }, issues: null },
  { name: "tienda", claudeMd: true, pnpm: true,
    prs: [
      pr(101, "Bump pay-kit from 4.1.0 to 4.2.1", "dependabot/npm/pay-kit", { author: bot, mergeStateStatus: "BEHIND" }),
      pr(102, "Bump marked-lite from 2.0.1 to 2.0.3", "dependabot/npm/marked-lite", { author: bot }),
      pr(103, "Borrador del nuevo buscador", "buscador", { isDraft: true, mergeStateStatus: "DRAFT" }),
      pr(104, "Cambiar la cabecera", "cabecera", { mergeStateStatus: "DIRTY", author: ana }),
      pr(105, "Textos de la página de envíos", "envios", { mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" }),
      pr(106, "Guardar el carrito al salir", "carrito", { author: ana, threads: [thread("src/carrito.js", 12, "ana", "¿Y si está vacío?"), thread("src/carrito.js", 30, "copilot-pull-request-reviewer", "Falta el caso sin conexión.")] }),
      pr(107, "Un título muy largo que explica con todo detalle qué cambia en el formulario de contacto cuando se envía desde el móvil sin conexión", "una-rama-con-un-nombre-larguisimo-que-no-cabe-en-una-sola-linea-del-panel", { reviewDecision: "CHANGES_REQUESTED", author: ana }),
      pr(108, "Accesibilidad del menú", "menu", { reviewDecision: "APPROVED", canUpdate: true }),
      pr(109, "Subir el límite de fotos", "fotos", { statusCheckRollup: ci("!lint", "test"), mergeStateStatus: "UNSTABLE" }),
    ],
    issues: [{ number: 21, title: "El total no suma el envío", url: "https://github.com/demo/tienda/issues/21", author: ana, assignees: [], labels: [{ name: "bug", color: "d73a4a" }], updatedAt: at(2) },
      { number: 22, title: "Añadir una página de preguntas", url: "https://github.com/demo/tienda/issues/22", author: ana, assignees: [{ login: "ana" }], labels: [], updatedAt: at(6) }],
    runs: [run(7001, "CI", "failure", { createdAt: at(0.02) }), run(7002, "Deploy", "failure", { createdAt: at(0.03) }), run(7003, "CI", "", { status: "in_progress", headBranch: "menu", event: "pull_request", createdAt: at(0.01) }),
      run(7004, "CI", "failure", { headBranch: "fotos", event: "pull_request", createdAt: at(0.1) }), run(7005, "CI", "success", { createdAt: at(1) })],
    alerts: [alert(1, "pay-kit", "critical", "Importes sin validar al devolver un pago", "4.2.1"), alert(2, "marked-lite", "low", "Una expresión regular lenta", "2.0.3"),
      alert(4, "pay-kit", "medium", "Reintentos sin límite", "4.3.0")],
    code: [{ number: 6, html_url: "https://github.com/demo/tienda", rule: { id: "js/sql-injection", security_severity_level: "high", description: "Consulta hecha con texto del usuario" }, tool: { name: "CodeQL" }, most_recent_instance: { location: { path: "src/clientes.js", start_line: 12 }, message: { text: "Usa parámetros." } } },
      { number: 5, html_url: "https://github.com/demo/tienda", rule: { id: "js/sql-injection", security_severity_level: "high", description: "Consulta hecha con texto del usuario" }, tool: { name: "CodeQL" }, most_recent_instance: { location: { path: "src/pedidos.js", start_line: 44 }, message: { text: "Usa parámetros." } } }],
    secrets: [{ number: 3, html_url: "https://github.com/demo/tienda", secret_type_display_name: "Token de prueba", created_at: at(4), validity: "active" }],
    release: { tagName: "v1.2.0", name: "v1.2.0", publishedAt: at(20), commits: ["Guardar el carrito", "Nuevo menú"] },
    branches: [["filtros", "MERGED", 90, 8], ["cupones", "MERGED", 91, 12], ["prueba-video", "CLOSED", 92, 20], ["experimento", "", 0, 60]].map(([name, state, number, days]) => ({ name, branchProtectionRule: null, target: { committedDate: at(days) }, associatedPullRequests: { nodes: state ? [{ number, state, url: "https://github.com/demo/tienda/pull/" + number }] : [] } })) },
] };

// Tasks already there. `act`: what the stand-in for Claude does with the message (fake-claude.cjs); none: it was finished before.
export const TASKS = [
  { project: "blog-de-viajes", title: "Añadir el mapa a la portada", hours: 0.3, ask: "Pon en la portada un mapa con los sitios de los que he escrito.", reply: "El mapa ya está en la portada, con los **34 sitios**. En el móvil se ve como lista, porque el mapa quedaba muy pequeño." },
  { project: "cafe", title: "CAF-28 · Pedidos con dos direcciones", jiraKey: "CAF-28", hours: 0.1, ask: "Permite una dirección de envío y otra de facturación.", act: "question", say: "Ya está en la API y en el correo. Me falta un detalle de la web.",
    questions: [{ header: "Dirección", question: "¿La dirección de facturación se pide siempre o solo si es distinta?", multiSelect: false, options: [{ label: "Solo si es distinta", description: "Una casilla la muestra. Menos campos para casi todos." }, { label: "Siempre", description: "Las dos a la vista en el mismo paso." }] }] },
  { project: "cafe", title: "Filtro de cafés por tueste", jiraKey: "CAF-30", hours: 0.05, ask: "Añade un filtro por tueste a la lista de cafés.", act: "slow", say: "Estoy arreglando el test que falla en el filtro." },
  { project: "academia", title: "ENG-9 · Recordar la última lección", jiraKey: "ENG-9", hours: 0.02, ask: "Al volver, abre la última lección que se estaba viendo.", act: "slow", say: "Guardo la lección en el perfil y escribo los tests." },
  // Finished, with its PR open and the departments' review: Product has a question (the old code's 4 stayed).
  { project: "cafe", title: "CAF-34 · La galería del café muestra siempre 5 fotos", jiraKey: "CAF-34", hours: 0.5, ask: "Trabaja en CAF-34.", reply: "PR abierto: https://github.com/acme/cafe-web/pull/44",
    delivery: { prs: [{ url: "https://github.com/acme/cafe-web/pull/44", repo: "acme/cafe-web", number: 44, title: "CAF-34: galería de fotos", state: "open" }],
      ticket: { key: "CAF-34", status: "In code review", acted: ["https://github.com/acme/cafe-web/pull/44"] },
      review: { state: "done", for: "https://github.com/acme/cafe-web/pull/44", at: Date.now(), summary: "El refactor está bien, pero el ticket pide 5 fotos y el cambio sigue mostrando 4: falta que Producto decida.",
        depts: [
          { id: "d1", name: "Producto", role: "pm", verdict: "doubt", short: "¿5 fotos o 4?", why: "El ticket dice «5 imágenes siempre»; Gallery.tsx mantiene MAX_IMAGES = 4 del código antiguo. No hay requisito en los documentos del proyecto que diga 4.", ask: "En CAF-34 se pide que la galería muestre siempre 5 fotos, pero el código anterior limitaba a 4 y el cambio lo mantiene (MAX_IMAGES = 4). ¿Son 5 o 4? Si son 5, ¿qué se muestra cuando un café tiene menos?", people: ["Lucía Gómez"] },
          { id: "d2", name: "Ingeniería", role: "dev", verdict: "ok", short: "refactor correcto", why: "El refactor de Gallery a un hook es correcto y no cambia a quién lo usa.", ask: "", people: [] },
          { id: "d3", name: "QA", role: "qa", verdict: "doubt", short: "falta el caso con menos fotos", why: "No hay test para un café con menos de 5 fotos.", ask: "¿Qué debe verse con un café que tiene 2 fotos? Falta ese caso en los tests.", people: [] },
        ] } } },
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
    t("CAF-34", "La galería del café muestra siempre 5 fotos", "In code review", "Marta", { days: 1 }),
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
- Aviso de listo para QA: «listo para QA», «para probar»
- Título de las PR: empieza por la clave de Jira
- Lucía Gómez: PM

### Objetivos
| Clave | Valor | Fuente |
| --- | --- | --- |
| stuck_days | 2 | Más de dos días sin cambios es un ticket parado |
| pr_old_days | 3 | Una PR no debería pasar de tres días abierta |
| epic_risk_days | 14 | Dos semanas antes de la fecha |

## Para todos

### Definition of Done
Lo que tiene que cumplir un ticket para darlo por terminado.
- PR mergeada
- Revisada y aprobada por otra persona
- Verificado en el entorno de pruebas (un comentario en el ticket)
- Tests donde hay lógica
- Sin bugs abiertos
- Producto ha visto la demo

### Definition of Ready
- Criterios de aceptación
- Estimado
- Enlazado a una épica

### Change Quality Record
Para los cambios que tocan pagos o datos de clientes.
- Resumen del cambio
- Por qué es de alto riesgo
- Validación realizada
- Plan de vuelta atrás

### Etiquetas de bugs
- Una de bug-impact-*
- bug-escape: llegó a producción

### Revisión por departamentos
Cuándo: al abrir el PR

- Producto (PM): ¿es lo que pide el ticket, ni más ni menos?
- Ingeniería (DEV): ¿el diseño es correcto y del tamaño justo?
- QA: ¿se cumple cada criterio de aceptación?

### Flujo de Jira
| Estado | Qué significa | Quién lo mueve | Qué comprobar |
| --- | --- | --- | --- |
| To Do | Cumple la Definition of Ready y nadie lo ha empezado | PM | Tiene criterios de aceptación y estimación |
| In progress | Alguien lo está haciendo | el panel | Hay un plan aprobado antes de escribir código |
| In code review | Tiene una PR abierta | el panel | Tests, build y capturas en verde |
| Ready for QA | La PR está mergeada y en el entorno de pruebas | Jira, al mergear | La PR dice cómo probarlo |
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

// The team that works by itself (Equipo): one paused halfway through a sprint and one that has finished.
const ago = (min) => Date.now() - min * 60_000;
const answers = { deployHow: "", context: "", merge: true, deploy: true, devs: 2, weekMax: 80, fiveMax: 80, until: "goal", sprintsMax: 1, team: { pm: true, em: true, qa: true }, jira: true, docs: true, space: "" };
const story = (id, title, state, more) => ({ id, title, detail: "", criteria: ["Se ve bien en el móvil", "Funciona sin conexión"], repo: "", after: [], jira: "", state, tries: 0, ...more });
const pull = (n, repo) => ({ repo, number: n, url: `https://github.com/${repo}/pull/${n}` });
export const CREWS = {
  recetas: { ...answers, project: "recetas", fast: true, chrome: "look", tests: "pnpm test", suite: { "": { ok: true, sha: "3f2a91c0", at: ago(60), ms: 240_000 } }, due: { "": [] }, on: false, reason: "", goal: "Una web para guardar recetas y cocinar con el móvil en la mano.", product: "# Recetas\n\nPara quien cocina en casa y tiene las recetas repartidas entre capturas y papeles.\n\n- Guardar una receta en un minuto\n- Modo cocina: pasos grandes, sin que se apague la pantalla", n: 9, fails: 0, dry: 0, model: {}, jobs: [], notes: [], pages: [],
    runs: [{ n: 1, started: ago(190), cost: 6.4 }], sprints: [{ n: 1, goal: "Guardar una receta y cocinarla", started: ago(170), run: 1 }],
    needs: [{ id: "N8", text: "Una clave de Cloudinary para guardar las fotos (CLOUDINARY_URL en los secretos del repo)", tried: true, why: "Tienes la cuenta abierta en Cloudinary, pero las claves las copias tú: Settings → API Keys." }, { id: "N9", text: "Mira en Search Console si recetas.example.com ya está verificado" }], decisions: [],
    stories: [story("H1", "Guardar una receta con foto", "done", { untested: true, sprint: 1, run: 1, pr: pull(3, "acme/recetas"), mergedAt: ago(90) }), story("H2", "Modo cocina con la pantalla siempre encendida", "merge", { sprint: 1, run: 1, hold: "yours", pr: pull(4, "acme/recetas") }), story("H7", "La foto sale girada en el iPhone", "todo", { sprint: 1, bug: true }), story("H3", "Buscar por ingrediente", "blocked", { sprint: 1, note: "QA lo ha probado y no lo da por bueno:\n- Con tildes no encuentra nada: «limón» da 0 resultados" }), story("H4", "Lista de la compra desde una receta", "todo", { sprint: 1, after: ["H2"] }), story("H5", "Compartir una receta por enlace", "backlog"), story("H6", "Ajustar las cantidades por comensales", "backlog")],
    diary: [{ t: ago(185), role: "pm", text: "Producto definido: guardar recetas y cocinar con ellas. He dejado fuera la parte social." }, { t: ago(170), role: "em", text: "Sprint 1: guardar una receta y poder cocinarla." }, { t: ago(90), role: "em", text: "«Guardar una receta con foto» ya está dentro (PR #3)." }, { t: ago(40), role: "qa", text: "La búsqueda falla con tildes: la devuelvo." }] },
  cafe: { ...answers, project: "cafe", on: false, reason: "finished", goal: "Que se pueda pedir y pagar desde el móvil en menos de un minuto.", product: "# Café\n\nPedir desde el móvil sin hacer cola.", n: 9, fails: 0, dry: 0, model: {}, jobs: [], notes: [], needs: [],
    runs: [{ n: 1, started: ago(560), ended: ago(25), reason: "finished", cost: 23.87 }], sprints: [{ n: 1, goal: "Pagar en un paso", started: ago(540), ended: ago(30), run: 1, done: 3, total: 3, release: { ok: true, url: "https://cafe.example.com", summary: "Versión 2.4 en producción. He hecho un pedido de prueba de principio a fin y se ha cobrado y devuelto bien.", t: ago(30) } }],
    pages: [{ key: "team", id: "1", title: "cafe · Equipo", url: "https://demo.atlassian.net/wiki/spaces/CAF/pages/1", version: 3, t: ago(26), made: false }, { key: "run-1", id: "2", title: "cafe · Resumen 1", url: "https://demo.atlassian.net/wiki/spaces/CAF/pages/2", version: 1, t: ago(25), made: true }],
    decisions: [{ t: ago(500), run: 1, role: "pm", story: "", what: "El pedido se paga siempre antes de prepararlo", why: "Uno de cada diez pedidos sin pagar no se recogía. He descartado el pago en caja porque obliga a hacer cola." }, { t: ago(400), run: 1, role: "dev", story: "H1", what: "Guardar solo los cuatro últimos números de la tarjeta", why: "Con eso basta para que el cliente la reconozca, y no hay que cumplir la norma completa de datos de tarjetas." }],
    stories: [["H1", "Pagar con la tarjeta guardada", "CAF-21", 31], ["H2", "Avisar cuando el pedido está listo", "CAF-24", 32], ["H3", "Repetir el último pedido", "CAF-28", 34]].map(([id, title, jira, n], i) => story(id, title, "done", { jira, sprint: 1, run: 1, pr: pull(n, "acme/cafe-web"), mergedAt: ago(300 - i * 60), summary: "Un botón en el carrito que cobra con la última tarjeta. Si el banco pide confirmación, se abre su ventana.", tested: "Con una tarjeta buena, una caducada y una que pide confirmación, en móvil y en escritorio." })),
    diary: [{ t: ago(25), role: "pm", text: "Está todo lo que pedías. No añado más." }] },
};
