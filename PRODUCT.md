# Product

## Platform

web

## Users
One developer (the owner), on a Fedora desktop, running several Claude Code sessions in parallel across their own projects in ~/dev. They check in on and off all day, often coming back hours later to a task they no longer remember in detail.

## Product Purpose
A local web panel (127.0.0.1 only) to talk to Claude Code per project: start a task in a project, chat while Claude works, answer its permission requests and questions, and pick up any task later. Success: at a glance the owner knows which project each task belongs to, what is being done, which tasks need them right now, and how much has been spent.

## Capabilities
- Tasks = real Claude Code sessions (Claude Agent SDK driving the user's own `claude`), resumable, also openable in a terminal.
- Live status per task (working / needs you / ready), current activity, history of what the owner asked, on-demand summary.
- Permission and question cards answered with buttons; permission mode per task (Preguntar, Aceptar ediciones, Auto, Solo planificar).
- Spend per task, today and total (estimate at API prices).
- New task on any git repo in the projects folder (~/dev by default, or any folder the person picks), optionally on a new branch.
- A team per project that works by itself (product, EM, developers, QA): from the goal to merged and deployed sprints, within the plan limits the owner sets, with a summary at the end.
- From the owner's phone (Preferences → Phone, off by default): the same page over their private Tailscale network, only for devices they pair.

## Constraints
- UI copy in Spanish and English (Preferences → Language; defaults to the browser language). Texts live in `panel/i18n/<language>/`, under keys such as `left_panel.title`.
- No external assets or network requests: one self-contained page (index.html plus the pieces in `panel/web/`, put together by the local server), strict CSP.
- Light and dark, following the OS setting.
- Visual direction requested by the owner: GitHub-like (binding).
