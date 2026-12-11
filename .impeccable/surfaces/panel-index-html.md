---
version: 1
slug: "panel-index-html"
primary_target: "panel/index.html"
related_targets: []
---

# Surface: Claude panel (panel/index.html)

Mode: Operate. One owner, desktop, all-day check-ins across several projects.
Job: know which project each task is, what is happening, answer Claude fast, see spend.
Must keep: every existing function and element id, Spanish copy, no external assets, strict CSP, light + dark from OS.

## Direction contract

THESIS: A task is read like a GitHub issue: the conversation is a timeline of comments and events, not a chat bubble stream. Refuses the messenger layout (bubbles left/right, floating composer).

OWN-WORLD: Primer-style neutrals (white / #f6f8fa canvas, #d0d7de hairlines; dark #0d1117 / #151b23 / #3d444d), one blue accent for links and selection, green primary button, state colours only for state (green ready, amber needs you, blue working, red denied). System sans 14px, mono only for branches, commands and paths. 6px radius, 1px borders, no shadows except overlays. Authored 16px line icons, one stroke weight. Projects get a coloured identicon square.

STORY: Scan the left list (status icon, project, task, time, cost) and see who needs you; open a task and read its header as "project / task" with branch and mode; skim the timeline; answer the merge-box style card; write in the comment box.

FIRST VIEWPORT: Top bar (app name, today's spend, green "Nueva tarea"). Left 320px list with state filter tabs and counters. Centre: breadcrumb header "project / task", branch pill, action buttons; underline tab nav; timeline of comment boxes and event rows; pending card and comment box at the bottom. Right 260px sidebar: Estado, Modo, Rama, Gasto, Lo que le has pedido.

FORM: seed: none (pinned) — "vamos a mejorar el diseño. que sea más tipo github". Signature move: the PR-style timeline with a vertical rail, event badges and comment boxes.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
