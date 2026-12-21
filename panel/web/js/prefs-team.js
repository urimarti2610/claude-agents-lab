// ---------- Preferences → Equipo: the team's document and the skills it gives this person ----------
const TEAM_ROLE_LABEL = { all: "team.everyone", dev: "DEV", qa: "common.qa", em: "EM", pm: "PM", solo: "pages.just_me" };
let teamEdit = false;
// One line with what a team's "Configuración" gives: board, language, your role and what could not be read.
function teamConfigLine(c) {
  const bits = [
    c.board ? L("team.board_b", { b: c.board }) : L("team.no_board"),
    c.lang ? L("team.publishes_l", { l: langLabel(c.lang) }) : L("team.no_language"),
    c.me ? L("team.role_r", { r: L(TEAM_ROLE_LABEL[c.me]) }) : c.people ? L("team.not_list_roles_n_people", { n: c.people }) : L("team.no_list_roles"),
  ];
  const line = el("small", null, L("team.settings") + ": " + bits.join(" · "));
  // The team's rules the panel checks, as its document has them: nothing is checked without them.
  const rules = [c.dod && L("team.dod_n", { n: c.dod }), c.dor && L("team.dor_n", { n: c.dor }), c.record && L("team.record"), c.bugLabels && L("team.bug_labels"),
    c.qaPhrases && L("team.qa_phrases_n", { n: c.qaPhrases }), c.prTitle && L("team.pr_title_key"), c.targets && L("team.targets_n", { n: c.targets })].filter(Boolean);
  const rl = el("small", null, L("team.rules") + ": " + (rules.length ? rules.join(" · ") : L("team.no_rules")));
  if (!c.unknown?.length) return [line, rl];
  return [line, rl, el("small", "err", L("team.not_understood_x", { x: c.unknown.join(" · ") }))];
}
// The teams that come with the projects: each project whose shared document links its team.
function renderProjectTeams() {
  const box = $("#pProjTeams"), all = Object.entries(state.projectTeams || {});
  box.hidden = !all.length;
  const byDoc = new Map();
  for (const [p, t] of all) byDoc.set(t.url + t.skills, { t, projects: [...(byDoc.get(t.url + t.skills)?.projects || []), p] });
  box.replaceChildren(...[...byDoc.values()].map(({ t, projects }) => {
    const row = el("div", "pteam"), hd = el("div", "pteamhd"), a = el("a", null, t.title || t.url); a.href = t.url; a.target = "_blank"; a.rel = "noopener noreferrer";
    hd.append(el("b", null, L("team.p_s_team", { p: projects.join(", ") })), a);
    row.append(hd, el("small", null, L("team.comes_team_section_shared_document")));
    if (t.config) row.append(...teamConfigLine(t.config));
    else row.append(el("small", null, L("team.no_page_team_section_configuracion")));
    const det = el("details"), list = el("div");
    det.append(el("summary", null, L(t.skills === 1 ? "team.1_skill" : "team.n_skills", { n: t.skills })), list);
    det.ontoggle = async () => {
      if (!det.open || det.dataset.loaded) return;
      det.dataset.loaded = "1"; list.replaceChildren(el("div", "jnote", L("common.loading")));
      try { const r = await api("/api/team", { action: "project", project: projects[0] }); list.replaceChildren(teamSkillsView(r.skills, projects[0])); }
      catch (e) { delete det.dataset.loaded; list.replaceChildren(el("div", "err", e.message)); }
    };
    row.append(det);
    return row;
  }));
}
// A team's skills, two views: yours (what Claude uses in your tasks) or all of them, the other roles' greyed. The choice is remembered.
let teamSkillsAll = localStorage.getItem("panelTeamSkills") === "all";
function teamSkillsView(skills, project = "") {
  const mine = skills.filter((x) => x.mine), r = L(TEAM_ROLE_LABEL[state.role || "dev"]);
  const wrap = el("div", "tskillsview"), seg = el("span", "tseg"), list = el("div");
  seg.setAttribute("role", "group"); seg.setAttribute("aria-label", L("team.which_skills"));
  const show = () => {
    seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.v === "all") === teamSkillsAll)));
    const items = teamSkillsAll ? [...mine, ...skills.filter((x) => !x.mine)] : mine;
    list.replaceChildren(items.length ? teamSkillList(items, project) : el("small", null, L("team.document_nothing_everyone_role")));
  };
  for (const [v, label] of [["mine", L("team.yours_r_n", { r, n: mine.length })], ["all", L("team.all_n", { n: skills.length })]]) {
    const b = el("button", "jscope", label); b.type = "button"; b.dataset.v = v;
    b.onclick = () => { teamSkillsAll = v === "all"; localStorage.setItem("panelTeamSkills", v); show(); };
    seg.append(b);
  }
  wrap.append(seg, list); show();
  return wrap;
}
function teamSkillList(items, project = "") {
  const ul = el("ul", "tskills");
  for (const sk of items) {
    const li = el("li"), det = el("details"), sum = el("summary");
    if (!sk.mine) { li.className = "other"; sum.title = L("team.other_role_claude_doesnt_use"); }
    sum.append(el("span", "tname", sk.title), el("small", null, `${L(TEAM_ROLE_LABEL[sk.role])} · ${sk.description || sk.name}`));
    const body = el("div", "tbody", el("div", "jnote", L("common.loading")));
    det.append(sum, body);
    det.ontoggle = async () => {
      if (!det.open || det.dataset.loaded) return;
      try { const r = await api("/api/team", { action: "skill", name: sk.name, project }); body.replaceChildren(renderMarkdown(r.body)); det.dataset.loaded = "1"; }
      catch (e) { body.replaceChildren(el("div", "err", e.message)); }
    };
    li.append(det); ul.append(li);
  }
  return ul;
}
function renderTeam() {
  renderProjectTeams();
  const box = $("#pTeam"), t = state.team;
  const row = el("div", "pteam");
  if (!t || teamEdit) {
    row.append(el("div", "pteamhd", el("b", null, L("team.team_document"))));
    // The same field as a project's document, but it links the team's.
    const ed = docEditor("", t ? { url: t.url } : null, async (ok) => { teamEdit = false; if (ok) await refreshState().catch(() => {}); renderTeam(); }, async (url) => {
      try {
        const r = await api("/api/team", { action: "link", url });
        if (r.warning) toast(r.warning, 10000, "warning");
        else toast(url ? L("team.team_document_linked_n_skills", { n: r.team?.skills.length || 0 }) : L("team.no_team_document_any_more"), 4000, "success");
        return true;
      } catch (e) { toast(L("team.couldnt_link_team_document_e", { e: e.message }), 10000, "error"); return false; }
    });
    const inp = ed.querySelector("input");
    inp.setAttribute("aria-label", L("team.team_document")); inp.placeholder = L("team.teams_confluence_page_github_md"); delete inp.dataset.doc;
    if (!t) ed.querySelector(".btn:not(.primary)").hidden = true;
    row.append(ed);
    if (!t) row.append(el("small", null, Object.keys(state.projectTeams || {}).length ? L("team.only_needed_projects_whose_document") : L("team.dont_team_document_yet_theres")));
    box.replaceChildren(row); return;
  }
  const hd = el("div", "pteamhd"), a = el("a", null, t.title || t.url); a.href = t.url; a.target = "_blank"; a.rel = "noopener noreferrer";
  const lb = (label, fn) => { const b = el("button", "linkbtn", label); b.type = "button"; b.onclick = () => fn(b); return b; };
  hd.append(el("b", null, L("team.team_document")), a, el("span", null, t.checkedAt ? L("common.checked_t", { t: ago(t.checkedAt) }) : L("common.downloading")),
    lb(L("common.refresh"), async (b) => { b.disabled = true; try { await api("/api/team", { action: "sync" }); toast(L("team.team_document_checked"), 3000, "success"); } catch (e) { toast(e.message, 8000, "error"); } await refreshState().catch(() => {}); renderTeam(); }),
    lb(L("common.change"), () => { teamEdit = true; renderTeam(); }));
  row.append(hd);
  if (t.error) row.append(el("div", "err", L("common.couldnt_check_e", { e: t.error })));
  if (t.config) row.append(...teamConfigLine(t.config));
  row.append(el("h4", null, L("common.jira_workflow")));
  if (t.flow) row.append(el("small", null, L("team.s_panel_moves_tickets_only", { s: t.flow.title })), flowList(t.flow.states));
  else row.append(el("small", null, L("team.document_no_flujo_de_jira")));
  row.append(el("h4", null, "Skills"), teamSkillsView(t.skills));
  box.replaceChildren(row);
}
$("#pTeamCopy").onclick = async () => {
  try { await navigator.clipboard.writeText($("#pTeamTpl").textContent); toast(L("team.template_copied"), 2500, "success"); }
  catch { toast(L("team.couldnt_copy_select_text_copy"), 5000, "warning"); }
};
$("#pTeamTpl").textContent = `# Nombre del equipo

## Configuración
- Tablero de Jira: https://tu-equipo.atlassian.net/jira/software/projects/ABC/boards/1
- Idioma de comunicaciones: inglés
- Aviso de listo para QA: «listo para QA», «ready for QA»
- Título de las PR: empieza por la clave de Jira

### Roles
Con el nombre o el email de su cuenta de Atlassian.

| Persona | Rol |
| --- | --- |
| Nombre Apellido | DEV |
| otra.persona@empresa.com | QA |

### Objetivos
Los números del equipo. Sin una fila, el panel no marca nada por ella.

| Clave | Valor | Fuente |
| --- | --- | --- |
| stuck_days | 3 | Un ticket en curso sin cambios estos días está parado |
| pr_old_days | 3 | Una PR abierta más días que esto es antigua |
| epic_risk_days | 14 | Una épica que vence en estos días con menos de la mitad hecha está en riesgo |
| ready_sprint | Nombre del sprint del Ready | Dónde espera lo que está listo para un sprint |

## Para todos

### Cómo creamos tickets en Jira
Qué tipo usar, cómo se escribe el título, qué lleva la descripción, criterios de aceptación, etiquetas, épica.

### Definition of Ready
Lo que tiene que tener un ticket para entrar en un sprint. Un punto por línea.

- Criterios de aceptación
- Estimado
- Enlazado a una épica
- Diseño enlazado si es de interfaz

### Definition of Done
Lo que tiene que cumplir un ticket para darlo por terminado. Un punto por línea.

- PR mergeada
- Revisada y aprobada por otra persona
- Verificado en PRE (un comentario en el ticket)
- Tests donde hay lógica
- Sin bugs abiertos

### Change Quality Record
Para los cambios de alto riesgo. Un apartado por línea.

- Resumen del cambio
- Por qué es de alto riesgo
- Validación realizada
- Plan de vuelta atrás

### Etiquetas de bugs
Las etiquetas que lleva cada bug. Una regla por línea.

- Una de quality-impact-*
- Una de quality-root-cause-* antes de cerrarlo
- quality-escape: el bug llegó a producción
- quality-recurrence: ya había pasado antes

### Revisión por departamentos
Quién revisa el PR de una tarea de Jira antes de darlo por bueno. Un departamento por línea: su nombre, su rol entre paréntesis (a quién menciona su pregunta) y qué mira. La primera línea dice cuándo: al abrir el PR, a mano o nunca.

Cuándo: al abrir el PR

- Producto (PM): ¿es lo que pide el ticket, ni más ni menos? ¿Cada valor o texto que cambia tiene un requisito detrás?
- Ingeniería (DEV): ¿el diseño y el refactor son correctos y del tamaño justo? ¿Se rompe algo que usaba el código antiguo?
- QA: ¿se cumple cada criterio de aceptación? ¿Qué casos faltan por probar?

### Flujo de Jira
Los estados, en orden. «Lo mueve» dice quién pasa el ticket a ese estado: Jira (automático), Panel o una persona.

| Estado | Qué significa | Lo mueve | Qué comprobar |
| --- | --- | --- | --- |
| To Do | Está por hacer | EM | Tiene criterios de aceptación |
| In Progress | Se ha empezado | Panel | Tiene persona asignada |
| In Code Review | PR abierto | Jira | CI en verde y PR enlazado |
| Ready for QA | PR mergeado y entorno creado | Jira | El enlace al entorno está en el ticket |
| In QA | QA lo está mirando | QA | |
| Ready for Deployment | QA lo ha comprobado y funciona | QA | |
| Post Deploy Verification | Desplegado, falta comprobarlo en producción | Jira | |
| Done | Verificado en producción | QA | Cumple la Definition of Done |

### Cómo hacemos el triaje
Qué miramos en un ticket nuevo, quién decide la prioridad, qué pasa si le falta información.

## DEV

### Cómo abrimos y revisamos PRs
Ramas, título, descripción, quién revisa, cuándo se hace merge.

## QA

### Cómo probamos un ticket
Qué se prueba, en qué entorno, cómo se reportan los fallos.

- Probar cada criterio de aceptación en el entorno del PR
- Dejar las pruebas (capturas, vídeo) en el ticket
- OK → Ready for Deployment
- Error → To Do

## EM

### Cómo preparamos la daily
Qué se repasa y en qué orden.

## PM

### Cómo escribimos una épica
Objetivo, alcance, métricas, diseño enlazado.
`;
