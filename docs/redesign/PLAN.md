# Rediseño del panel: plan para trabajar en paralelo

Todo el rediseño va en una sola rama, `feat/redesign`. Cada agente coge **un paquete** de este documento, trabaja en su
propia copia y junta su trabajo en esa rama. Este documento y las maquetas se borran antes de llevar la rama a `main`.

| Maqueta (ábrela en el navegador) | Qué enseña |
| --- | --- |
| [`solo.html`](solo.html) | Modo «Yo solo»: todos los proyectos en una página y el proyecto abierto. Aprobada. |
| [`equipo.html`](equipo.html) | Modo equipo: el camino del ticket, con un tramo por rol (DEV, QA, EM, PM). Aprobada. |

Las maquetas mandan en el aspecto y en el comportamiento. Sus datos son inventados. Si una maqueta y este documento se
contradicen, gana este documento.

## Paquetes

Cómo va cada uno está en la línea **Estado** de su apartado. Cada agente cambia solo la suya, en el mismo push en que junta
su trabajo: `pendiente`, `en curso` o `hecho`, y lo que falte.

| Paquete | Qué es | Depende de |
| --- | --- | --- |
| 0 | Base común | — |
| A | Página «Todos los proyectos» | 0 |
| B | Proyecto abierto: tira, cabecera y conversación | 0 |
| C | Pestaña Contexto | 0 |
| D | GitHub: avisos de todos los proyectos y pestaña | 0 |
| E | Pestaña Jira | 0 |
| F | Equipo: el camino del ticket | 0 |
| G | Equipo: ticket abierto, y contexto y normas | 0 |
| H | Repaso final | A–G |

**Orden:** primero el 0, un agente solo. Después, de A a G a la vez. Al final, el H.
Con menos agentes: A y B primero (con eso ya se puede probar en el PC del trabajo), luego C, D y E, y por último F y G.

## Qué se ha decidido

- **Yo solo**: una página con todos los proyectos. Cada uno tiene sitio y color fijos, sus tareas con su estado, su rama o
  número de repos, los avisos de GitHub y una caja «Pide algo para X» que empieza una tarea sin salir de la página.
- **Proyecto abierto**: arriba, una tira con todos los proyectos y su estado. En el centro, la conversación. A la derecha,
  Contexto, GitHub y Jira. Un botón «Siguiente que me espera».
- **Equipo**: un solo camino, el de los estados de Jira que define el documento del equipo. Cada rol ve resaltado su tramo.
  Los pasos de un ticket salen de las normas de ese documento y enlazan con ellas.
- **PM no ve nada de GitHub**: ni pestaña, ni PR, ni ramas. Tampoco se lo manda el servidor.
- **No hay «encargos»** ni trabajos repetidos en varios proyectos a la vez. Una tarea es de un proyecto.
- **No se pierde ninguna acción de las que hay hoy.** La lista está en [Lo que no se puede perder](#lo-que-no-se-puede-perder).

Sin confirmar todavía por la persona. Se construye con esto y se revisa al probarlo:

| Duda | Lo que se hace de momento |
| --- | --- |
| ¿Las normas bloquean o avisan? | Avisan. Solo bloquea lo que el panel ya comprueba hoy (calidad, permisos). |
| ¿Dónde se elige «Yo solo»? | En el selector «Yo soy», junto a DEV, QA, EM y PM. |
| ¿Dónde va la pestaña «Detalles» de ahora? | Cuarta pestaña, «Tarea»: calidad, contexto usado, tokens, subagentes y MCP. No sale en la maqueta. |
| ¿Se mantiene la lista lateral de tareas? | No se ve en las páginas nuevas. El código no se borra hasta el paquete H. |
| ¿Se quitan las «Columnas» de la maqueta de equipo? | Sí, no se construyen. |

## Cómo trabaja cada agente

### 1. Prepara tu copia

Nunca trabajes en la carpeta desde la que corre el panel instalado: al actualizarse guarda los cambios en `git stash` y
cambia de rama. Si ya estás en una copia propia (`git rev-parse --git-dir` y `--git-common-dir` dan rutas distintas),
úsala y salta el `worktree add`.

```sh
git fetch origin
git worktree add --no-track -b redesign/a ../panel-redesign-a origin/feat/redesign   # con la letra de tu paquete
# si ya estás en una copia propia:  git switch --no-track -c redesign/a origin/feat/redesign
cd ../panel-redesign-a && pnpm --dir panel install --frozen-lockfile
```

Instala siempre las dependencias. No enlaces el `node_modules` de otra copia: pnpm reescribe el original.

### 2. Toca solo tus ficheros

Cada fichero tiene un único dueño (tabla de cada paquete). Los del paquete 0 quedan **cerrados** cuando termina.

- ¿Necesitas cambiar algo de otro, o un fichero que no sale en ninguna tabla (`dom.js`, `icons.js`…)? Que sea un commit pequeño, solo con eso, y júntalo enseguida. Dilo en tu resumen final.
- ¿Necesitas algo que otro paquete aún no tiene? Usa el contrato de este documento: la base ya trae esa función o esa ruta
  con datos vacíos. No construyas la parte del otro.
- Textos: solo en tu sección de `i18n/es` e `i18n/en`, insertados **justo después de su primera clave**. Así no chocan.
- Estilos: solo en tu CSS y con un prefijo propio en las clases (`.td-`, `.pj-`, `.cx-`…), indicado en cada paquete.

### 3. Junta tu trabajo

Poco y a menudo: cada vez que tengas algo que funciona y no rompe nada.

```sh
git fetch origin && git merge origin/feat/redesign
pnpm --dir panel test
git push origin HEAD:feat/redesign
```

Si el push se rechaza, otro agente ha juntado antes: repite los tres pasos. **Nunca** `--force`, ni `rebase` de algo ya
subido. No abras PR ni subas nada a `main`.

### 4. Antes de darlo por hecho

- [ ] `pnpm --dir panel test` pasa. No se quita ni se desactiva ningún test.
- [ ] `pnpm --dir panel run i18n` no lista nada que falte en tu sección.
- [ ] Lo has mirado con el panel de demostración a 375, 1180 y 1440 px, en claro y oscuro, en español e inglés.
- [ ] Sin errores de JavaScript, sin scroll horizontal y sin avisos de CSP en la consola.
- [ ] Funciona con el teclado y el foco se ve.
- [ ] Has probado sin datos, con un error del servidor y con textos largos.

### El panel de demostración

`node panel/server/testing/demo.mjs [puerto] [rol]` (4790 y `solo` si no se dice otra cosa) arranca un panel de prueba con una carpeta personal
temporal, seis proyectos, y `claude`, `gh` y Jira de mentira. **No arranques `panel/server.mjs` desde una copia de git**:
se actualiza solo y puede cambiar de rama o reiniciar el panel instalado.

Las capturas automáticas de la comprobación de calidad miran `http://127.0.0.1:4777`, que es el panel instalado y **no** tu
trabajo. Haz las tuyas contra la demostración.

## Reglas del código

Las de [`CONTRIBUTING.md`](../../CONTRIBUTING.md) y [`PRODUCT.md`](../../PRODUCT.md). Las que más afectan aquí:

- Sin framework ni compilación. Todos los `web/js/*.js` son **un solo script**: comparten nombres, así que no puede haber
  dos funciones iguales. Cada fichero, 600 líneas como mucho (`github.js` ya tiene 581).
- Los módulos del servidor no se importan en círculo y no arrancan nada al cargarse. Los temporizadores van en `jobs.mjs`.
- El servidor solo escucha en 127.0.0.1. Los programas se lanzan con `execFile` y lista de argumentos, nunca con una shell.
- Nada externo en la página. Los tokens no llegan nunca a la página ni a Claude. GitHub por `gh` y Jira por REST, no por MCP.
- Los textos que vienen de fuera (títulos de PR, tickets, `CLAUDE.md`) se pintan con `textContent` o con el `markdown.js` que
  ya hay. Nunca con `innerHTML`.
- **Solo se añade** a lo que se guarda en disco (`~/.config/claude-panel`, `~/.local/share/claude-panel`). Si se vuelve a
  `main`, el panel de siempre tiene que seguir leyendo esos ficheros.
- El repo es público: ni nombres de empresas, ni proyectos reales, ni correos en código, tests, capturas o commits.

Aspecto: estilo GitHub (colores de Primer, Octicons, fuentes del sistema), en claro y oscuro. El color dice **dónde estás**;
el verde es la acción principal o «todo bien». Listas con líneas finas, sin tarjetas dentro de tarjetas ni bordes de color a
un lado. Aire: ninguna zona debe verse tan apretada como las columnas de ahora. Con `prefers-reduced-motion`, sin animación.

## Contratos comunes

Los crea el paquete 0 y los usan todos. Cambiarlos obliga a avisar: commit propio y este documento al día.

### En la página

```js
// pages.js (paquete 0)
pageNow                      // { name: "todos" | "camino" | "proyecto" | "clasica", project, tab }; "clasica" es el panel de siempre
pagesOn()                    // si este rol ve las páginas nuevas
soloMode()                   // state.role === "solo"
goPage(name, { project, chat, tab })   // cambia de página; con chat, abre esa tarea
renderPages()                // repinta la página visible; renderSide() la llama al final, y con eso llegan los cambios en vivo
startIn(project, text, { repo, title, sources, stay })  // crea una tarea y devuelve su id; stay: sin salir de la página
signalsOf(project)           // los avisos de GitHub de un proyecto, o null si aún no se han leído
signalItems(project)         // esos avisos listos para pintar: [{ kind: "ok" | "bad" | "warn", icon, text }]; vacío con el rol PM
projectHue(name)             // número 0–359, distinto en cada proyecto mientras queden libres (12) y guardado en el navegador; identicon() ya lo usa; en CSS, var(--pj-hue)

// Una función por zona. La base las deja vacías y cada paquete rellena la suya.
renderTodos(box)             // A
renderStrip(box)             // B
renderProjectHead(box)       // B
renderCtxTab(box, project)   // C
renderCamino(box)            // F
renderTicket(box, ticket, data)   // G
renderNormas(box, project, data)  // G
```

Entre F y G (`data` es la respuesta de `/api/camino`):

```js
// F, en camino.js
goCamino({ tab, project, ticket })   // tab: "mio" | "todo" | "normas"; ticket: su clave. Cambia de vista o abre ese ticket
refreshCamino(fresh)                 // vuelve a leer /api/camino y repinta
// G, en ticket.js
renderTicket(box, ticket, data)      // F la llama en cada repintado mientras haya un ticket a la vista; null: no hay ninguno
closeTicket()                        // F la llama cuando deja de haberlo (otra vista): guarda lo escrito y quita la conversación
```

- Con un ticket que tiene tarea, G enseña `#main` al lado de `#pageCamino` (`body[data-ticket="chat"]`), dentro de la página del
  camino. `#pageCamino` se queda entonces con la mitad del ancho: sus cortes van con `@container`, no con `@media`.
- «Enfoque» pone `body[data-focus]`. Lo que F quiera esconder entonces (cabecera, camino, lista) lleva `data-nofocus`.
- G tiene sus botones de «Enfoque» y de cambiar de estado dentro del ticket: F no los repite.

- Qué página abre cada rol está en `HOME_PAGE`, en `pages.js`. Hoy solo tiene `solo`: DEV, QA, EM y PM siguen en
  `"clasica"` hasta que el paquete F añada ahí sus roles con `"camino"`, en un commit pequeño. Mientras tanto, se llega con `#camino`.
- `#pageTodos` y `#pageCamino` están en `todos.html` (A) y `camino.html` (F). El resto de huecos, en `layout.html`.
- `body[data-page]` lleva el nombre de la página y `body[data-role]` el rol. El CSS de cada página cuelga de ahí.
- Dirección: `#todos`, `#camino`, `#p/<proyecto>`, y `#<id>` para una tarea, como hoy. Los enlaces `#draft…` siguen igual.
- `openChat()`, `openProject()`, `sideChat()`, `current` y `projView` siguen existiendo y significan lo mismo.
- La conversación (`#main`) es una y no se duplica ni se mueve de sitio en el documento. Las páginas la muestran u ocultan.
- Pestañas de la derecha en `setSbTab`: `ctx`, `gh`, `jira`, `det` (ahora «Tarea») y `pro`. Jira se oculta si el
  proyecto no está enlazado; GitHub se oculta con el rol PM. Solo en las páginas nuevas: `"clasica"` no cambia.
- Repintar no puede borrar lo que alguien está escribiendo ni quitarle el foco. Vale para la caja de cada proyecto en
  «Todos», que se repinta con cada cambio en vivo.

### En el servidor

`GET /api/state` trae además `jiraLinks: { [project]: clave }`, los proyectos enlazados con Jira.

Rutas nuevas, solo de lectura. Los errores de una parte van en esa parte (`{ error }`) y las demás llegan igual.

```js
GET /api/signals                                   // D · server/signals.mjs
{ signals: { [project]: { at, repos,               // repos: cuántos se han leído
    prs: { open, ready, failing },                 // ready: se puede mergear ya; failing: con checks en rojo
    deploy: { repo, name, url } | null,            // último workflow fallido en la rama principal
    alerts,
    byRepo: { [repo]: { ready, failing, deploy, alerts } }, // solo carpetas con varios repos, y solo los que tienen algo
    error } } }                                    // si gh falla: lo último leído, con su `at` de entonces (0 si nunca)
SSE { type: "signals", project, signals }          // al cambiar los de un proyecto

GET /api/project-info?project=                     // C · server/project-info.mjs
{ project, workspace,
  last: { chatId, title, updated, ask, summary, status, archived } | null,   // la última tarea; no gasta ningún modelo
  instructions: [{ repo, exists, lines, rules, file, error }],  // rules: sus primeras normas; error: outside, big o unreadable
                                                           // el CLAUDE.md de cada repo, y el de la carpeta si hay varios
  repos: [{ name, branch, changes, ahead, behind, isRepo, pr }],   // vacío con el rol PM
  docs: [{ title, kind, url, file, error }], hasDoc, docUrl,   // con el rol PM, sin direcciones de GitHub
  docStatus: { checkedAt, syncing, error } | null,
  skills: [{ name, title, from, team }],
  quality: [{ name, kind, repo, mine }],
  jira: { configured, linked } }
GET /api/project-info/instructions?project=&repo=  // { text, file, error }
POST /api/project-info/open { project, repo }      // abre ese CLAUDE.md en VS Code; nunca recibe una ruta

GET /api/camino?project=[&fresh=1]                 // F · server/camino.mjs
{ project, configured, linked, doc: { url, title }, role,   // con PM, doc.url sale vacío si es de GitHub
  flow,                                                    // de dónde salen los estados: "document", o los de Jira porque no hay
                                                           // documento ("none"), no tiene flujo ("missing") o es de otro proyecto ("other")
  states: [{ name, kind, meaning, who, by, checks }],      // en orden
  mine: ["To Do", …],                                      // los estados del tramo de este rol
  extra: ["Parked"],                                       // estados de tickets que el camino no tiene: van al final
  sprint: { name, goal, daysLeft } | null,
  tickets: [{ key, summary, type, status, kind, category, assignee, mine, days, epic: { key, summary } | null, sprint, blocked, url,
    chatId, pr: { repo, number, title, url, draft, checks, review } | null,   // sin pr con el rol PM; checks: ok, fail, pending o ""
    criteria, design }],                                   // solo con PM: si el ticket está definido
  more, error }
```

`kind` es el de `flow.mjs`: `todo`, `progress`, `review`, `ready`, `qa`, `deploy`, `verify`, `done`. El tramo de cada rol sale
de ahí, nunca del nombre del estado: DEV `todo`–`review`, QA `ready`–`qa`, EM todos, PM `todo` y `verify`.

## Paquete 0 · Base común

**Estado:** hecho

Un agente, solo. Es corto a propósito: deja el hueco de cada uno para que nadie tenga que tocar los ficheros compartidos.
**Al terminar, el panel se usa exactamente igual que antes** con DEV, QA, EM y PM.

**Ficheros:** `index.html`, `server/router.mjs`, `server/jobs.mjs`, `server/update.mjs`, `server/teams.mjs`,
`server/routes/app.mjs`, `web/html/topbar.html`, `web/html/layout.html`, `web/css/{base,topbar}.css`,
`web/js/{live,role,task-list,task-page,shortcuts,draft-links}.js`, `web/js/pages.js`, `web/css/pages.css`,
`server/testing/demo*.mjs`. También ha tocado, lo justo para el rol `solo` y la demostración, `web/js/{setup,project-tab,prefs-team,jira-connect}.js`,
`guide.mjs` y `server/testing/fake-claude.cjs`. Al acabar, `layout.html`, `task-page.js` y `shortcuts.js` pasan al paquete B.

1. **Actualización.** El arreglo de `server/update.mjs` para volver a `main` sin llevarse los commits de esta rama va en la PR
   #192. Cuando esté en `main`, trae `main` a `feat/redesign` (`git merge origin/main`). Si aún no lo está, sigue sin ello.
2. **Ficheros vacíos**, ya registrados en `index.html` y en el router, con las funciones y rutas de los contratos devolviendo
   vacío: los marcados como *nuevos* en los paquetes A a G.
3. **`pages.js`** con todo lo de «Contratos comunes → En la página», y los huecos: `#pageTodos` en `todos.html`, `#pageCamino`
   en `camino.html`, y `#strip`, `#projHead`, `#ctxPane` y `#sbtCtx` en `layout.html`.
4. **Rol `solo`** en `ROLES` y en `#roleSel`. No es un rol del equipo: recibe las skills de «todos» y ninguna de un rol.
   Revisa todos los sitios que usan `state.role` o `myRole()`; con `solo`, `proRole()` es `null`.
5. **`live.js`** atiende los mensajes `signals`. Hoy, un tipo desconocido llega a `chat.id` y falla.
6. **Textos:** secciones `pages`, `todos`, `proyecto`, `ctx`, `signals`, `camino`, `ticket` en los dos idiomas, cada una con
   al menos tres claves, para que los añadidos de cada agente no se toquen.
7. **`demo.mjs`**, con los dos modos: seis proyectos (uno con cuatro repos, dos sin Jira, uno sin `CLAUDE.md`), tareas en los
   tres estados, PR listas y con fallos, un despliegue fallido, una alerta, y un documento de equipo con los ocho estados de
   la maqueta. Quita `INVOCATION_ID` y pone `CLAUDE_PANEL_NO_UPDATE=1`.
8. **`panel/actions.test.mjs`**: la lista de rutas que la página llama hoy (cópiala de `web/js`) y la comprobación de que todas se
   siguen llamando. Es la red que evita perder una acción por el camino.

**Hecho cuando:** los tests pasan, la demostración arranca, se puede elegir «Yo solo» y se ven las páginas vacías.

## Paquete A · Página «Todos los proyectos»

**Estado:** hecho

**Ficheros nuevos:** `web/js/todos.js`, `web/css/todos.css` (`.td-`), `web/html/todos.html`. **Maqueta:** `solo.html#todos`.

- Un panel por proyecto de `state.projects`, siempre en el mismo orden: alfabético, nunca por actividad.
- Cada tarea, con su estado y su última actividad; un clic la abre. Las que esperan respuesta se ven sin buscarlas.
- Rama, o número de repos si es una carpeta con varios. Avisos de `signalsOf()`; un clic abre el proyecto en GitHub.
- Sin tareas: lo último que se hizo, y la caja «Pide algo para X».
- La caja usa `startIn(…, { stay: true })`. Cada una guarda su borrador y muestra la tarea mientras se crea (`pendingTasks`).
- Con uno, seis y veinte proyectos tiene que verse bien. En el móvil, una columna.
- Desde aquí también se llega a las tareas archivadas, a importar una sesión y a «Nueva tarea».

**Hecho cuando:** se puede escribir en la caja de un proyecto mientras otra tarea cambia de estado sin perder una letra, y
se empiezan tres tareas en tres proyectos sin salir de la página.

## Paquete B · Proyecto abierto

**Estado:** hecho

**Ficheros nuevos:** `web/js/proyecto.js`, `web/css/proyecto.css` (`.pj-`). **También suyos:** `web/html/layout.html`,
`web/js/{layout,shortcuts,task-page,task-header,repo-bar,composer}.js`,
`web/css/{columns,task-page,transcript,composer,sidebar,repo-bar}.css`. **Maqueta:** `solo.html#caf/t2/gh`.

- Tira con todos los proyectos, su color y su estado, y «Todos» al principio. La usa también el modo equipo.
- Cabecera teñida con el color del proyecto, pestañas con sus tareas y «Nueva tarea».
- «Siguiente que me espera»: la tarea que lleva más tiempo esperando, de cualquier proyecto. Con atajo de teclado.
- Conversación con más aire y un ancho de línea cómodo. Lo que pide Claude (permisos, preguntas) es lo más visible.
- Columna derecha con las pestañas de los contratos. Por debajo de 1180 px, en un cajón, como hoy.
- Se mantienen: consola, pantalla completa, anchos arrastrables, plegado, «Qué he pedido», y todo el menú de la tarea.

**Hecho cuando:** todo lo que hoy se hace con una tarea abierta se sigue haciendo, y se cambia de proyecto con un clic.

## Paquete C · Pestaña Contexto

**Estado:** hecho

**Ficheros nuevos:** `server/project-info.mjs`, `server/routes/project-info.mjs`, `server/test/project-info.test.mjs`,
`web/js/ctx-tab.js`, `web/css/ctx-tab.css` (`.cx-`). **También suyos:** `web/js/context-view.js`, `web/css/context-view.css`.
**Maqueta:** `solo.html#por/nueva/ctx`.

- Por este orden: «Dónde lo dejamos», Instrucciones, Repos, Documentos, Skills, «Antes de dar algo por hecho» y, si no está
  enlazado, Jira.
- «Dónde lo dejamos» sale de la última tarea guardada. Pedir un resumen a Claude es un botón, nunca automático.
- Instrucciones: leer el `CLAUDE.md`, abrirlo en el editor y, si falta, «Crearlo con Claude», que empieza una tarea.
- La ruta de instrucciones solo acepta proyecto y repo conocidos. Comprueba la ruta real: un `CLAUDE.md` que sea un enlace
  hacia fuera del repo no se lee. Pon un límite de tamaño y un test para las dos cosas.
- Reutiliza `repoBar()`, `projectContext`, `teamSkillsOn()` y los estándares de calidad. No vuelvas a leerlos por tu cuenta.
- Enlaza con lo que ya existe para cambiarlos: documento del proyecto, MCP y skills, estándares de calidad.

**Hecho cuando:** un proyecto con cuatro repos, uno sin `CLAUDE.md` y uno sin documento se entienden sin explicación.

## Paquete D · GitHub

**Estado:** hecho

**Ficheros nuevos:** `server/signals.mjs`, `server/routes/signals.mjs`, `server/test/signals.test.mjs`, `web/js/signals.js`,
`web/js/gh-tab.js`, `web/css/gh-tab.css` (`.gh-`). **También suyos:** `server/github.mjs`, `server/routes/github.mjs`,
`web/js/{github,github-base,github-repos,pr-bulk,copilot,reviews}.js`, `web/css/github-jira.css`.
**Maqueta:** `solo.html#caf/t2/gh`.

- Avisos de todos los proyectos, leídos cada 5 minutos con `localRepos()` y la caché de `gh`. De uno en uno, no todos a la
  vez. Si `gh` falla o no hay sesión, se conserva lo último leído y se dice.
- El temporizador ya está en `jobs.mjs` y llama a `signalsSweep()`, que hay que rellenar. Con el rol PM no se lee ni se envía nada.
- Pestaña: lo que pide atención primero. Cada fila, **una** acción principal, y el resto en «···».
- Las acciones para Claude («Que lo arregle Claude», «Atender comentarios»…) empiezan una tarea en ese proyecto.
- Las peligrosas (mergear saltándose reglas, cerrar, borrar ramas) siguen pidiendo confirmación.
- `github.js` está casi en el límite de líneas: lo nuevo va en `gh-tab.js`.

**Hecho cuando:** toda la lista de GitHub de [Lo que no se puede perder](#lo-que-no-se-puede-perder) se puede hacer.

## Paquete E · Pestaña Jira

**Estado:** hecho

**Ficheros nuevos:** `web/js/jira-tab.js`, `web/css/jira-tab.css` (`.jr-`). **También suyos:**
`web/js/{jira,jira-flow,jira-prs,jira-connect,qa,triage}.js`, `web/css/{jira-flow,qa,triage}.css`,
`web/html/{dlg-jira,dlg-triage}.html`, `server/jira-panel.mjs`, `server/routes/jira.mjs`. **Maqueta:** `solo.html#caf/t2/jira`.

- Mismo patrón que GitHub: una acción principal por fila según su estado («Dar a Claude», «Probar»…) y el resto en «···».
- Buscar, y filtrar por sprint, abiertas, hechas, épica y «mías». Crear una incidencia sin salir de la pestaña.
- Cambiar de estado sigue avisando si se salta pasos del flujo del equipo.
- Lo compartido con el paquete D está en `github-jira.css`, que es suyo. Lo tuyo, en `jira-tab.css`.

**Hecho cuando:** toda la lista de Jira de [Lo que no se puede perder](#lo-que-no-se-puede-perder) se puede hacer, y un
proyecto sin enlazar no muestra la pestaña pero sí cómo enlazarlo, en Contexto.

## Paquete F · Equipo: el camino del ticket

**Estado:** pendiente

**Ficheros nuevos:** `server/camino.mjs`, `server/routes/camino.mjs`, `server/test/camino.test.mjs`, `web/js/camino.js`,
`web/css/camino.css` (`.cm-`), `web/html/camino.html`. **También suyos:** `server/status-panel.mjs`, `status.mjs`,
`web/js/{project-tab,project-status}.js`, `web/css/project-tab.css`. **Maqueta:** `equipo.html#dev/mesa/mio`, y con `qa`, `em` y `pm`.

- El camino con los estados de `flow.mjs`, en su orden, y el tramo del rol resaltado. Nunca estados escritos en el código.
- Vistas «Mi tramo» y «Todo el camino», y el hueco de «Contexto y normas», que pinta el paquete G.
- Cada rol, con lo suyo primero. EM: bloqueos y estado del sprint. PM: lo que falta por definir y lo que hay que validar.
- Lo que hoy da la pestaña «Proyecto» (sprint, bloqueos, épicas, QA, informes, crear ticket, triaje) tiene su sitio aquí.
- Sin documento de equipo o sin flujo: se explica cómo tenerlo y se muestran los tickets igualmente.
- Un test comprueba que la respuesta para el rol PM no contiene ningún dato de GitHub.

**Hecho cuando:** cada rol ve su tramo con datos de Jira, y otro documento con otros estados cambia el camino sin tocar código.

## Paquete G · Equipo: ticket abierto, y contexto y normas

**Estado:** pendiente

**Ficheros nuevos:** `web/js/ticket.js`, `web/js/normas.js`, `web/css/ticket.css` (`.tk-`).
**Maqueta:** `equipo.html`, con un ticket abierto, y `equipo.html#dev/mesa/normas`.

- Ticket abierto: sus pasos salen de `states[].checks` y enlazan con la norma de la que vienen. La conversación con Claude
  aparece en el paso actual. Es `#main`, la misma del paquete B, no una copia.
- Un paso se marca cumplido solo si el panel lo puede comprobar. Si no, se dice que lo comprueba una persona.
- Botón «Enfoque»: solo el ticket y la conversación.
- Mover de estado con las funciones de `jira-flow.js`, sin saltarse pasos sin avisar.
- «Contexto y normas»: de qué documento sale cada norma, cuándo se leyó y qué skills recibe Claude con este rol.
- Aún sin el paquete F, trabaja con la respuesta de `/api/camino` de la demostración.

**Hecho cuando:** desde cualquier paso se llega a su norma y vuelta, y se ve qué sabe Claude del equipo en esa tarea.

## Paquete H · Repaso final

**Estado:** pendiente

Un agente, cuando A–G están juntos. Puede tocar cualquier fichero.

- Recorre las dos maquetas con el panel de demostración y anota las diferencias. Arregla las que no sean a propósito.
- Comprueba a mano, una a una, las acciones de «Lo que no se puede perder».
- Unifica lo que se haya hecho de dos maneras: botones, estados vacíos, textos, espacios.
- Quita el código que ya no se usa y actualiza `docs/panel.md`, `docs/github.md`, `docs/jira.md` y las capturas del README.
- Mide con veinte proyectos y sesenta tareas: repintar con cada cambio en vivo no debe notarse al escribir.
- No borra `docs/redesign/` ni lleva nada a `main` hasta que la persona lo haya probado y lo pida.

## Lo que no se puede perder

**GitHub**

- PR: mergear (con el tipo de merge, borrando la rama, saltándose reglas si se es admin), en cadena y varias a la vez; pasar a
  listo para revisar; actualizar la rama; cerrar (en la selección múltiple); buscar y filtrar por persona; ver archivos, checks y comentarios.
- PR con Claude: arreglar checks o conflictos, atender comentarios, revisar, unir varias de Dependabot en una.
- Copilot: pedir revisión, ver cómo va y pasarle los comentarios a Claude.
- Issues: crear, cerrar, dar a Claude. Actions: ver ejecuciones, relanzar todo o solo lo fallido, «Que lo mire Claude».
- Seguridad: alertas de Dependabot, parches automáticos, CodeQL, secret scanning, instalar Dependabot, arreglar con Claude.
- Ramas para limpiar (una o todas), release, elegir repo en una carpeta con varios, y las revisiones que te piden.

**Jira**

- Conectar, desconectar y enlazar un proyecto. Vistas sprint, abiertas y hechas; buscar; filtrar por épica y «mías».
- Crear incidencia con tipo y épica. Empezar (la marca en curso y te la asigna). Dar a Claude. Cambiar de estado.
- QA: «Probar (QA)», comprobaciones del DEV, tests e2e (abrir, escribir, ejecutar), resultado OK o error.
- Triaje: elegir tablero, filtros, asignarse, prioridad, pedir lo que falta, que lo haga Claude.
- El flujo del equipo y, por proyecto, sprint, bloqueos, épicas e informes con Claude.

**Tareas**

- Todo lo del menú de la tarea, adjuntos, cola de mensajes, deshacer, bifurcar, subagentes, consola, calidad, modelo, esfuerzo y modo.
- Archivadas, importar sesiones, copias propias, buzón de avisos, puertos, gasto, atajos y preferencias.

## Mensaje para cada agente

Pega esto en una tarea nueva y cambia la letra. Autoriza a subir a `feat/redesign`, y a nada más.

```text
Trabaja en el paquete A del rediseño del panel.

1. Haz `git fetch origin` y lee el plan: `git show origin/feat/redesign:docs/redesign/PLAN.md`. Léelo entero.
2. Prepara tu copia como dice «Cómo trabaja cada agente» y abre la maqueta de tu paquete antes de escribir código.
3. Haz solo tu paquete y toca solo tus ficheros.
4. Puedes hacer commits y subirlos a la rama feat/redesign. No subas nada a main, no abras PR y no uses --force.
5. Al acabar, pasa la lista «Antes de darlo por hecho», cambia la línea Estado de tu paquete y dime qué has hecho,
   qué no y qué has tocado de otro paquete.
```

## Instalarlo en el PC del trabajo

Cuando estén al menos el paquete 0, el A y el B. Antes no hay nada nuevo que ver.

El panel se actualiza solo y vuelve a `main` cada vez que se abre. Para que siga la rama del rediseño hay que decírselo con
`CLAUDE_PANEL_UPDATE_BRANCH`. Con ella puesta, cada vez que se abra traerá lo último de `feat/redesign`. La
actualización está probada en copias de usar y tirar. Los pasos de abajo, en un PC de verdad, todavía no.

**1. Cambia de rama**, en la carpeta donde está instalado (si no lo está, clónalo antes). Con el panel cerrado y
sin tareas trabajando:

```sh
git fetch origin && git switch feat/redesign
pnpm --dir panel install --frozen-lockfile
```

**2. Deja puesta la variable.**

Linux, instalado con `make start-linux`:

```sh
mkdir -p ~/.config/systemd/user/claude-panel.service.d
printf '[Service]\nEnvironment=CLAUDE_PANEL_UPDATE_BRANCH=feat/redesign\n' \
  > ~/.config/systemd/user/claude-panel.service.d/redesign.conf
systemctl --user daemon-reload && systemctl --user restart claude-panel.service
```

Mac, o arrancado con `panel/start.sh`: añade esta línea a `~/.zprofile` (o a `~/.bash_profile`, si usas bash), para el
servidor desde Preferencias y vuelve a abrir el panel desde una terminal nueva.

```sh
export CLAUDE_PANEL_UPDATE_BRANCH=feat/redesign
```

**3. Elige «Yo solo» o tu rol** arriba, en «Yo soy».

**Para volver al panel de siempre**, en este orden. Si se quita la variable sin cambiar antes de rama, y el arreglo de
la PR #192 no está, el `main` local se queda con el rediseño dentro.

```sh
git switch main && git pull --ff-only
pnpm --dir panel install --frozen-lockfile
rm ~/.config/systemd/user/claude-panel.service.d/redesign.conf   # en Mac: borra la línea de ~/.zprofile
systemctl --user daemon-reload && systemctl --user restart claude-panel.service
```

Las tareas, la configuración y la conexión con Jira son las mismas en los dos: no hay que copiar nada.
