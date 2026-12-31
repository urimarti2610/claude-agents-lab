---
name: Claude Panel
description: A GitHub-like local panel where one person runs several Claude Code tasks and teams at once.
colors:
  canvas: "#ffffff"
  canvas-dark: "#0d1117"
  canvas-subtle: "#f6f8fa"
  canvas-subtle-dark: "#151b23"
  border: "#d0d7de"
  border-dark: "#3d444d"
  border-muted: "#d8dee4"
  border-muted-dark: "#2a313c"
  fg: "#1f2328"
  fg-dark: "#f0f6fc"
  fg-muted: "#59636e"
  fg-muted-dark: "#9198a1"
  accent: "#0969da"
  accent-dark: "#4493f8"
  accent-subtle: "#ddf4ff"
  accent-subtle-dark: "rgb(56 139 253 / .15)"
  success: "#1a7f37"
  success-dark: "#3fb950"
  attention: "#9a6700"
  attention-dark: "#d29922"
  attention-subtle: "#fff8c5"
  attention-subtle-dark: "rgb(187 128 9 / .15)"
  danger: "#d1242f"
  danger-dark: "#f85149"
  danger-subtle: "#ffebe9"
  danger-subtle-dark: "rgb(248 81 73 / .1)"
  done: "#8250df"
  done-dark: "#ab7df8"
  btn: "#f6f8fa"
  btn-dark: "#212830"
  primary: "#1f883d"
  primary-dark: "#238636"
  track: "#e1e4e8"
  track-dark: "#2a313c"
  role-pm: "#D9609B"
  role-em: "#8E6BD8"
  role-dev: "#4C7BD9"
  role-qa: "#2A9D8F"
typography:
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"Noto Sans\", Helvetica, Arial, sans-serif"
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-.012em"
  heading:
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.3
  section:
    fontSize: "16px"
    fontWeight: 600
  body:
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  small:
    fontSize: "13px"
  label:
    fontSize: "12px"
rounded:
  control: "6px"
  box: "8px"
  card: "10px"
  pill: "2em"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "36px"
components:
  button:
    backgroundColor: "{colors.btn}"
    textColor: "{colors.fg}"
    rounded: "{rounded.control}"
    padding: "5px 12px"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    padding: "5px 12px"
  board-card:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.fg}"
    rounded: "{rounded.control}"
    padding: "10px"
---

# Design System: Claude Panel

## Overview

The panel looks like GitHub: Primer colours, Octicons, system font, flat surfaces with one-pixel borders. That direction
is binding (see `PRODUCT.md`). The only thing of its own is the little mascots.

Two sources, in this order:

1. `panel/web/css/base.css` holds the colours and the base controls. If this file and `base.css` differ, `base.css` wins.
2. [`docs/redesign/oficina.html`](docs/redesign/oficina.html) is the mockup of the board and the start page. It also
   has an office, which the panel tried and took out: don't bring it back.
   Open it in the browser. Its strip at the top changes the state, and each state has its own address. It fixes the look
   and the behaviour, not the code. The rules marked **(mockup)** come from it; some are not in the panel yet.

The person comes back hours later and looks for a few seconds. Each screen answers, in this order: which project, what is
happening, what waits for me.

## Colors

Always use the variable, never the value. In the tables, light / dark.

| Variable | Light | Dark | Use |
| --- | --- | --- | --- |
| `--canvas` | `#ffffff` | `#0d1117` | Page, cards |
| `--canvas-subtle` | `#f6f8fa` | `#151b23` | Top bar, board columns |
| `--border` | `#d0d7de` | `#3d444d` | Edge of cards and boxes |
| `--border-muted` | `#d8dee4` | `#2a313c` | Lines between rows |
| `--fg` | `#1f2328` | `#f0f6fc` | Text |
| `--fg-muted` | `#59636e` | `#9198a1` | Secondary text, neutral icons |
| `--accent` | `#0969da` | `#4493f8` | Links, focus, what is selected, in review |
| `--success` | `#1a7f37` | `#3fb950` | Working, went well |
| `--attention` | `#9a6700` | `#d29922` | Waits for you, or for the plan's limit |
| `--danger` | `#d1242f` | `#f85149` | Blocked, failed, recording |
| `--done` | `#8250df` | `#ab7df8` | Finished stories and their progress |
| `--primary` | `#1f883d` | `#238636` | The one main button |

- **State is never only colour.** It always has its icon and its word.
- **`--attention` is for the person.** Don't use it to decorate or for something nobody has to act on or wait for.
- **On a coloured background**, secondary text is `--fg` mixed with that background, not `--fg-muted`.

### Project colour

Each project has a hue (`--td-hue`). `--td-c` is `hsl(hue 62% 45%)` in light and `hsl(hue 62% 55%)` in dark. It only says
which project it is: the top edge of its card. Declare
`--td-c` on the element that sets `--td-hue`: on `:root` every project gets the same colour. Never use it for a state, and always put
the project's name with it.

### Role colour (mockup)

They come from `MASCOT_COLORS` in `panel/web/js/mascots.js` and are the same in light and dark. They paint only the
character (`--mc`), never text, borders or backgrounds.

| Role | Colour | Accessory | Tag |
| --- | --- | --- | --- |
| Product | `#D9609B` | Light bulb on an antenna | PM |
| EM | `#8E6BD8` | Orange cap, visor to the front | EM |
| Development | `#4C7BD9` | Headphones | DEV 1 to DEV 4 |
| QA | `#2A9D8F` | Round glasses | QA |

## Typography

System font everywhere. Weights: 400, 500 for buttons and card titles, 600 for headings and names. Sizes: 26 (start page
title, 22 on a phone), 20 (page state), 16 (section), 14 (body), 13 (secondary), 12 (labels, the smallest).

- `--mono` only for code and ticket keys. Numbers that change use `tabular-nums`.
- Long text: 75 characters per line at most. Titles on the board and in the detail wrap and are never cut. A project's
  name is cut only on the card of the start page, with the whole name in its `title`.

## Layout

- Page padding: 24px 32px; 16px 12px on a phone. The team's page and the start page use all the width. The team's
  questions and the presentation of a project without a team keep a width to read, 1040px at most.
- 8px inside a group, 16 to 24px between groups, 36px between sections.
- Start page grid: `repeat(auto-fill, minmax(min(100%, 340px), 1fr))`, 16px gap. A single project is at most 560px wide.
- Team page: the header and, under it, a low strip that says who does what, both at full width. Then two columns that scroll
  with the page, with nothing fixed. Left, the wide one: what waits for you, the sprint, blocked ones of other sprints and,
  folded, the backlog, past sprints and the product. Right, 340 to 480px: the order box and the diary.
- **Strip** (`.cr-roles`): a place per role of the team, and one that was turned off while it still has a job. Its face, still,
  its name and a line per job, each one a link to its conversation; 4 lines at most, then "+2 más". A line takes two rows at
  most, with the whole text in its `title`. What is half done says "A medias" and goes last. Without work, "Sin trabajo
  ahora", muted, and nothing more. The developers' place is twice as wide.
- The team's summary goes alone under the header, one block per part, 1040px at most.
- A project without a team: what it is, the four roles with their face in two columns, Play, and three things to know.
- The blocks are one set: 1px border, 8px corners, 16px inside and between them, 16px titles.
- The board follows the width of its column (container `cr-col`), not the page's.
- The keyboard goes in the order you see: the blocks change column in the page itself, never only with CSS. The order box is
  the one that doesn't move, so it keeps its text, its focus and what is being recorded.

### Breakpoints (team page)

| Width | Change |
| --- | --- |
| 1101px or more | Strip and two columns. |
| 1100px or less | One column: what waits for you, who does what, the order box, the sprint, blocked ones, the diary and the folded blocks. |
| 760px or less | Phone layout, below. Only what waits for you, the strip and the folded blocks have a box. |

The board has 4 columns when its own column is 820px or wider, and 2 when it is not.

### At 375px (mockup)

- The strip is a list: a row per role, with its face, its name and, on the right, what it does. Each job is 44px high.
- Order: project, state, buttons, and then the blocks as in one column.
- The board shows one column at a time. Four buttons with the count choose it. Opens on "En curso".
- Buttons are 44px high and text fields use 16px, so iOS doesn't zoom in.
- Nothing scrolls sideways, also at 320px.

## Elevation & Depth

Flat. Depth comes from a border and `--canvas-subtle`. `--shadow-overlay` only for what floats: menus, lists, notices.

## Shapes

6px for controls and board cards, 8px for boxes and columns, 10px for project cards, `2em` for counters.
Borders are 1px. Only project cards have a 3px top edge, in the project's colour. No box has a coloured bar on one side.

## Components

### Buttons and fields

As in `base.css`. One `.btn.primary` per decision. A switch between two views is a group of joined buttons with
`aria-pressed`; the active one uses `--accent-subtle` and `--accent`. At least 36px high, 44px on a phone.

**Keyboard focus:** `2px solid var(--accent)`, 2px outside (2px inside where it would be cut off), always visible with
`:focus-visible`. After an action redraws the page, the focus stays on the same control.

### Characters (mockup)

The SVG of `mascotTpl` (`panel/web/html/topbar.html`, viewBox `0 0 22 20`, body in `--mc`) with its role's accessory
instead of `.acc`. The accessory goes inside `.bob`. It is 26px,
always still, and next to the role's name. What the role is doing is said as text.

### Sprint board (mockup)

| Column | `state` | Icon |
| --- | --- | --- |
| Por hacer | `todo` | `circle` |
| En curso | `dev` | `sync`, in `--success` |
| En revisión | `checks`, `qa`, `merge` | `git-pull-request` |
| Hecho | `done` | `check-circle-fill`, in `--done` |

- `blocked` goes apart, above the columns, with its reason and "Reintentar". It counts in the sprint's total.
- `backlog` is folded under the board. `dropped` is not shown.
- In review, each card says which step: Checks, En QA, Entrando. With `hold`, "Fusiónala tú" in `--attention`.
- A card has its title, key, PR and the face of who is on it.

### Orders (mockup)

- An order is given in the project's Team tab. A draft stays with its project.
- Read by product; without it, the EM; without both, a developer.
- Recording follows `voice.css`: red dot, time, what is understood, discard and send.

### Start page (mockup)

Three blocks, always in this order: what you want to do, what waits for you, projects. The top bar and the strip of
projects stay above them, unchanged. Block titles are 16px, group titles 14px. 36px between blocks, 32px on a phone.

**1. Qué quieres hacer.** The quick messages box, with its microphone and its sent messages below, as today. It doesn't
depend on any data, so it works from the first moment. Without projects it isn't shown.

**2. Te espera.** One box, one row per thing. A row is 64px high and is all one button: kind icon, project, title, one
line of detail and what it does. On a phone the project's name goes in the detail line and the action is only its
chevron. Its accessible name says it all.

| Order | Row | Title and detail | Action |
| --- | --- | --- | --- |
| 1 | Task that waits (`alert-fill`), newest first | Its title. The question, or "Pide permiso: …" | "Responder" or "Ver el permiso": opens the task |
| 2 | Team with `pending` (`person`), by name | "Equipo: 2 cosas te esperan". State and progress | "Ver el equipo" |
| 3 | PR ready, only in projects without a team (`git-pull-request`), by name | "2 PR listas para mergear" | "Ver las PR": opens the project's GitHub tab |
| 4 | Security (`shield-check`), always last | "Seguridad · 23 alertas en 6 repositorios". Critical, high and "Por repositorio" | "Buscar fallos con Claude" and "Arreglar todo" |

- One row per project for teams and PRs, one per task. A PR of a project with a team is never here: the team merges it.
- The number beside the title counts rows. Security counts as one, only while there are alerts nobody is fixing.
- Up to 6 rows show whole. With more, the first 5 and "Ver N más", which opens them in place. Security stays in sight.
- "Por repositorio" unfolds each repo with its severity, its count and "Arreglar"; then what is not being watched, with
  "Activar protecciones"; then what could not be read. "Arreglar todo" and "Activar protecciones" ask for a second click.
- If something waits but there are no alerts, Security stays as the last row, muted, without "Arreglar todo".
- **Nothing waits:** no box. One 44px line, "Nada te espera · Sin alertas de seguridad abiertas", and "Seguridad", which
  unfolds looking for bugs, protections and what could not be read. Missing protections alone don't make a row.
- What waits is not said again in a subtitle or a second list. The task keeps its icon in its card, and the team its count.
- **PM:** neither Security nor PRs, and no GitHub notices in the projects.

**3. Proyectos.** Title with the number of projects, search (from 9 projects), "Añadir proyecto" and
the menu (archived, import), right above the list. On a phone: title, add and menu; then search. Search
filters this block only, never what waits for you.

- **En marcha**, in cards: any open task, or a team that is working, starting, waiting for credits or waiting for you.
- **Otros proyectos**, in 44px rows: the rest, also with a paused or ended team, which the row says. On the right, its
  tickets and GitHub's notices.
- Tickets, notices and PRs never turn a row into a card. They arrive later, and a project must not change place then.
- Both groups go by name. An empty group is not shown, nor its title.
- A card has only what there is, never a sentence for what there isn't: name, notices and Jira key; up to 3 tasks, the
  ones that wait first, and "y N más"; one line of Jira; the team's row.
- The Jira line is always one: the sprint and, on the right, "3 para ti" (EM and PM: "3 parados"). Without a sprint, "Sin
  sprint abierto". A project without Jira has no line.
- The team's row: faces, state, progress and what waits for you, 58px high. It opens the team; the rest of the card, the
  project.

**Without any team** there is no word about teams and no invitation to make one.

**Without projects** there is only the Proyectos block, with its buttons and "Elegir carpeta".

#### While it loads

| Moment | What is there |
| --- | --- |
| No data yet | Real: the quick box, titles, search, add and menu. Skeleton: the strip, rows, cards and counts |
| Projects, tasks and teams are in | All real, but the Jira line, the tickets on the right and the Security row |
| Something fails | Its own text in the same place and height. The rest stays |

- **Same size.** A skeleton is the same element with a bar instead of each text: same classes, padding and line height. It
  never has measurements of its own. Between loading and loaded, no block moves or changes height.
- **How many.** The browser keeps the shape of the last visit, only numbers and yes or no, never names or titles: rows
  waiting, whether Security had alerts, the lines of each card, how many other projects, and whether there were a strip and
  a search box. The first time: the strip is left out, the line of "nothing waits", 3 cards with one task and 6
  rows.
- If what arrives doesn't fit that shape, something changed since then: the page adjusts once, without animation.
- PR rows come with GitHub's data. While it is being read, their place is kept like Security's.
- **Form.** Text: a 10px bar with 4px corners, shorter than its line. Icons and buttons: their own size and corners.
  Colour `--track`. No project colour, no text inside and no gradient passing over it.
- **Movement.** Bars appear after 200ms, so a quick load doesn't blink; their space is there from the start. Then all
  pulse together, opacity from 1 to .6 in 1.2s, back and forth. Data replaces them
  without a transition.
- **With reduced motion** they are there from the start and stay still.
- They are `aria-hidden` and never take the focus. The block has `aria-busy` and says "Cargando tus proyectos…" once.
- **Errors.** Jira: "No se ha podido leer Jira" in its line, "Jira no responde" in the row. Security: the same row, with
  "Reintentar", and it doesn't count. If the panel doesn't answer and there is nothing to show, one box says so under the
  quick box, with "Reintentar", and nothing says that nothing waits. If there was data, it stays.

### Diary (mockup)

Grouped by day (Hoy, Ayer, then the date), newest first. Each line: the role's face, its name, the text and the time.

## Motion

Motion says something about the work, or it isn't there. It uses `transform` and `opacity`. State changes on controls
take .15s, ease-out.

The characters don't move. With `prefers-reduced-motion: reduce` there are no animations or transitions.

## Do's and Don'ts

### Do:
- **Do** reuse the panel's words: "Trabajando", "Esperando créditos", "En pausa", "Te espera".
- **Do** try each screen with 4 developers, a very long title, a team without PM, EM or QA, and 1, 3 and 8 projects.
- **Do** look at it at 375 and 1440px, in light and dark.

### Don't:
- **Don't** load fonts, images or scripts from outside, or use emoji as icons: inline Octicons only.
- **Don't** draw scenes or animate in a loop: it costs CPU all day and says nothing the text doesn't.
- **Don't** invent states: use those of `crewView` in `panel/server/crew.mjs`.
- **Don't** use gradients, glass effects or coloured glows.
