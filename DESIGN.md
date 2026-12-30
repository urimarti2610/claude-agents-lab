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
is binding (see `PRODUCT.md`). The only thing of its own is the little mascots, and the office they work in.

Two sources, in this order:

1. `panel/web/css/base.css` holds the colours and the base controls. If this file and `base.css` differ, `base.css` wins.
2. [`docs/redesign/oficina.html`](docs/redesign/oficina.html) is the mockup of the offices, the board and the start page.
   Open it in the browser. Its strip at the top changes the state, and each state has its own address. It fixes the look
   and the behaviour, not the code. The rules marked **(office)** come from it and are not in the panel yet.

The person comes back hours later and looks for a few seconds. Each screen answers, in this order: which project, what is
happening, what waits for me.

## Colors

Always use the variable, never the value. In the tables, light / dark.

| Variable | Light | Dark | Use |
| --- | --- | --- | --- |
| `--canvas` | `#ffffff` | `#0d1117` | Page, cards |
| `--canvas-subtle` | `#f6f8fa` | `#151b23` | Top bar, board columns, around the room |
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
which project it is: the top edge of its card and, in its room, the band on the walls, the rug and a slight tint. Declare
`--td-c` on the element that sets `--td-hue`: on `:root` every project gets the same colour. Never use it for a state, and always put
the project's name with it.

### Role colour (office)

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
- No text inside the drawing of the room: names go on top, as HTML, at 12px.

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
- A project without a team: what it is, the four roles with their face in two columns, Play, and three things to know. No room.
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

### At 375px (office)

- The strip is a list: a row per role, with its face, its name and, on the right, what it does. Each job is 44px high.
- Order: project, state, buttons, and then the blocks as in one column.
- The board shows one column at a time. Four buttons with the count choose it. Opens on "En curso".
- Buttons are 44px high and text fields use 16px, so iOS doesn't zoom in.
- Nothing scrolls sideways, also at 320px.

## Elevation & Depth

Flat. Depth comes from a border and `--canvas-subtle`. `--shadow-overlay` only for what floats: menus, lists, notices.
In the room, each piece of furniture has three tones: top, left side (14% darker) and right side (26% darker).

## Shapes

6px for controls and board cards, 8px for boxes and columns, 10px for project cards and the room, `2em` for counters.
Borders are 1px. Only project cards have a 3px top edge, in the project's colour. No box has a coloured bar on one side.

## Components

### Buttons and fields

As in `base.css`. One `.btn.primary` per decision. A switch between two views is a group of joined buttons with
`aria-pressed`; the active one uses `--accent-subtle` and `--accent`. At least 36px high, 44px on a phone.

**Keyboard focus:** `2px solid var(--accent)`, 2px outside (2px inside where it would be cut off), always visible with
`:focus-visible`. After an action redraws the page, the focus stays on the same control. In a room, Tab goes through the
characters with work (PM, EM, developers, QA), each with a name that says what it is doing.

### Characters (office)

The SVG of `mascotTpl` (`panel/web/html/topbar.html`, viewBox `0 0 22 20`, body in `--mc`) with its role's accessory
instead of `.acc`. The accessory goes inside `.bob`, so it moves with the head. In lists it is 26px (20px on cards),
always still, and next to the role's name.

| Pose | When (`crewView`) | What is seen |
| --- | --- | --- |
| Working | `on`, and has a job that is not `halted` | Types; screen on |
| No work now | `on`, no job | Standing, blinks; screen off |
| Resting | `wait` is set | Holds a mug; the clock on the wall in `--attention` |
| Asleep | `on: false`, not ended | Eyes shut, "z", room darkened by 24% |
| Finished | the run has `ended` | Arms up, tick, bunting on the wall |

### Room (office)

Only on the start page, in Oficinas: the team page has no room.

Our own isometric drawing in inline SVG, 2:1. No graphics, names or looks from Habbo or any other game.

- Tile 32 × 16 (half width × half height). Point: `x' = (x − y) · 32`, `y' = (x + y) · 16 − z`.
- Floor of 12 × 12 tiles, walls 150 high, viewBox `-400 -160 800 560`. The character is drawn at 2.4×.
- **Places never change**, and are 4 tiles apart. That distance is what keeps tags and characters from overlapping.

| Place | Tile (x, y) |
| --- | --- |
| PM · EM · QA | 2,6 · 6,2 · 10,2 |
| DEV 1 · 2 · 3 · 4 | 6,6 · 10,6 · 6,10 · 10,10 |
| Tray "Te espera" | 2,10 |
| Plant | 1.4,1.4 |

- Draw from back to front, by `x + y`. The desk is behind the character, to its right.
- **Whiteboard** (right wall, x from 3 to 9): one note per story, four groups like the board's columns, blocked ones in
  `--danger`.
- **Tray:** one paper per thing that waits for the person (`pending`, as on the start page; 6 drawn at most), with a "!"
  over it. With nothing, it is empty.
- A role that is not in the team has a plant in its place, not an empty desk. Developers: as many desks as `devs`.
- It has no tags: the name of who works shows when you point at its desk or get there with the keyboard. State, progress and
  what waits for you are written under it.
- The drawing is `aria-hidden`: everything it says is also in text.

### Sprint board (office)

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

### Orders (office)

- The project is named at every step: "Orden para" with its icon and name over the box (also while recording), "Orden
  recibida en …" and the answer, "Producto, de …". The buttons' accessible names carry it too.
- On the start page only one order box is open at a time, inside its project's card. A draft stays with its project.
- Steps: writing or recording, received, answer. Received also says when it will be read: now, when you press Play, when
  there are credits, or in the next run. Read by product; without it, the EM; without both, a developer.
- Recording follows `voice.css`: red dot, time, what is understood, discard and send.

### Start page (office)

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

**3. Proyectos.** Title with the number of projects, Proyectos / Oficinas, search (from 9 projects), "Añadir proyecto" and
the menu (archived, import), right above the list. On a phone: title, add and menu; then the switch; then search. Search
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

**Oficinas** switches the same list; it opens in Proyectos until you choose. A card per project with a team: the small
room, name, state, what waits for you and the sprint's progress. First the ones that need you, then the ones at work, then
the ones that stopped; nothing changes place while a room is in use. Projects without a team have no room: they are rows
below, under "Sin equipo", with "Crear equipo".

**Without any team** there is no switch, no rooms, no word about teams and no invitation to make one, even if Oficinas was
the last choice. That choice is kept, and counts again once a project has a team. The card of a project without a team
doesn't mention it either.

**Without projects** there is only the Proyectos block, with its buttons and "Elegir carpeta".

#### While it loads

| Moment | What is there |
| --- | --- |
| No data yet | Real: the quick box, titles, switch, search, add and menu. Skeleton: the strip, rows, cards and counts |
| Projects, tasks and teams are in | All real, but the Jira line, the tickets on the right and the Security row |
| Something fails | Its own text in the same place and height. The rest stays |

- **Same size.** A skeleton is the same element with a bar instead of each text: same classes, padding and line height. It
  never has measurements of its own. Between loading and loaded, no block moves or changes height.
- **How many.** The browser keeps the shape of the last visit, only numbers and yes or no, never names or titles: rows
  waiting, whether Security had alerts, the lines of each card, how many other projects, and whether there were a strip, a
  switch and a search box. The first time: the strip is left out, the line of "nothing waits", 3 cards with one task and 6
  rows.
- If what arrives doesn't fit that shape, something changed since then: the page adjusts once, without animation.
- PR rows come with GitHub's data. While it is being read, their place is kept like Security's.
- **Form.** Text: a 10px bar with 4px corners, shorter than its line. Icons and buttons: their own size and corners.
  Colour `--track`. No project colour, no text inside and no gradient passing over it.
- **Movement.** Bars appear after 200ms, so a quick load doesn't blink; their space is there from the start. Then all
  pulse together, opacity from 1 to .6 in 1.2s, back and forth. The drawing of a room stays still. Data replaces them
  without a transition.
- **With reduced motion** they are there from the start and stay still.
- They are `aria-hidden` and never take the focus. The block has `aria-busy` and says "Cargando tus proyectos…" once.
- **Errors.** Jira: "No se ha podido leer Jira" in its line, "Jira no responde" in the row. Security: the same row, with
  "Reintentar", and it doesn't count. If the panel doesn't answer and there is nothing to show, one box says so under the
  quick box, with "Reintentar", and nothing says that nothing waits. If there was data, it stays.

### Diary (office)

Grouped by day (Hoy, Ayer, then the date), newest first. Each line: the role's face, its name, the text and the time.

## Motion

Motion says something about the work, or it isn't there. It uses `transform` and `opacity`. State changes on controls
take .15s, ease-out.

| Motion (office) | Timing | With reduced motion |
| --- | --- | --- |
| Working: arms, body, one line on the screen | .28s, .56s and 1.6s, loop | Still, screen on |
| No work: blinks | 4.8s, loop | Eyes open |
| Resting: steam | 2.4s, loop | Mug with still steam |
| Asleep: "z" rises | 2.4s, loop | Asleep, still "z" |
| A story is done: the ones who are not asleep do somersaults | .9s, twice; arms up and tick for 2.4s | Arms up and tick |
| Something in the tray: "!" hops | .7s, loop | Still "!" |
| Enters the room | .75s, once | Already in its place |
| An order flies to who reads it | .9s, once, `cubic-bezier(.16, 1, .3, 1)` | No flight: "Orden recibida" |

- With `prefers-reduced-motion: reduce` there are no animations or transitions, and the room is still shown: the pose
  says the same. (The mascots of the top bar are hidden instead.)
- Loops run only in rooms on screen (`.moving` on `.of-room`), and in none while the browser's tab is hidden. The mockup
  doesn't do it.
- What is done once is done for a change seen while the room is open, never for what it finds when it opens. A room that is
  not on screen keeps its celebration until you see it.
- A character is the same node whatever it does: change its pose, don't draw it again. Each one starts its loop at a
  different moment, so they don't move all at once.

## Do's and Don'ts

### Do:
- **Do** reuse the panel's words: "Trabajando", "Esperando créditos", "En pausa", "Te espera".
- **Do** try each screen with 4 developers, a very long title, a team without PM, EM or QA, and 1, 3 and 8 projects.
- **Do** look at it at 375 and 1440px, in light and dark.

### Don't:
- **Don't** load fonts, images or scripts from outside, or use emoji as icons: inline Octicons only.
- **Don't** make the room the only way to know or do something: the team page has it all.
- **Don't** invent states: use those of `crewView` in `panel/server/crew.mjs`.
- **Don't** use gradients, glass effects or coloured glows.
