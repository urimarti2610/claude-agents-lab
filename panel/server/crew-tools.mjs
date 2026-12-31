// What the project's other chats can do with the team that works by itself: see how it is going and tell it something.
// An in-process MCP server, so nothing listens anywhere. Looking never asks; the rest follows the task's permission mode.
// Starting it, and what it may do (merge, deploy, spend), stay with the person: there is no tool for that.
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { chromeOf, toTry } from "../crew-chrome.mjs";
import { CREW_SERVER, board } from "../crew-prompts.mjs";
import { crewView, needDone, note, pause, retry } from "./crew.mjs";
import { hooks } from "./hooks.mjs";
import { L } from "./i18n.mjs";
import { clip, short } from "./util.mjs";

const NONE = "This project has no team yet. The person starts it: Tablero → Equipo → Play.";
const WAIT = { five: "the plan's 5-hour limit", week: "the plan's weekly limit", pace: "this week's share of the plan", unknown: "the plan's limits can't be read", pc: "the teams already use all their part of the computer; it goes on when another job ends" };
const CHROME = { off: "nothing", look: "only look", create: "create and change", all: "everything but paying, passwords and the like" };
const at = (t) => (t ? new Date(t).toLocaleString("sv-SE").slice(0, 16) : "");
const list = (title, items) => (items.length ? `\n${title}:\n${items.map((x) => "- " + x).join("\n")}` : "");

export function crewStatus(c) {
  if (!c) return NONE;
  const sprint = c.sprints.findLast((s) => !s.ended), run = c.runs.at(-1), ended = !c.on && run?.ended, by = (s) => c.jobs.find((j) => j.story === s.id);
  const story = (s) => [`${s.id} · ${s.title}`, s.state + (s.hold ? " (waits for the person to merge it)" : ""), by(s) && `${by(s).role.toUpperCase()} on it`, s.repo && `repo ${s.repo}`, s.jira, s.pr?.url, s.state === "blocked" && s.note && `why: ${short(s.note, 300)}`].filter(Boolean).join(" · ");
  const now = !c.on ? (ended ? `finished ${at(run.ended)} (${c.reason})` : `paused${c.reason ? ` (${c.reason})` : ""}`) : c.wait ? `on, waiting: ${WAIT[c.wait.why]}${c.wait.until ? `, until ${at(c.wait.until)}` : ""}` : "working";
  const mine = sprint ? c.stories.filter((s) => s.sprint === sprint.n && s.state !== "dropped") : [], backlog = c.stories.filter((s) => s.state === "backlog");
  return [
    `State: ${now}`, `Goal: ${short(c.goal, 600)}`,
    `It may merge: ${c.merge ? "yes" : "no"} · deploy: ${c.deploy ? "yes" : "no"} · in the person's Chrome: ${CHROME[chromeOf(c)]} · ${c.devs} developers at once`,
    sprint ? `Sprint ${sprint.n}: ${sprint.goal}` : `No sprint open (${c.sprints.length} done)`,
    list("Stories of the sprint", mine.map(story)),
    board({ suite: {}, due: {}, ...c }),
    list("Other work now", c.jobs.filter((j) => !j.story).map((j) => `${j.role.toUpperCase()}: ${j.kind}`)),
    list("Blocked, out of the sprint", c.stories.filter((s) => s.state === "blocked" && !mine.includes(s)).slice(0, 15).map(story)),
    list(`Backlog (${backlog.length})`, backlog.slice(0, 15).map((s) => `${s.id} · ${s.title}`)),
    list("It needs from the person", c.needs.map((n) => `${n.id} · ${n.text}${toTry(c).includes(n) ? " · the team tries it in Chrome first" : n.why ? ` · tried in Chrome: ${short(n.why, 300)}` : ""}`)),
    list("Critical decisions, the last ones", (c.decided || []).map((d) => `${d.role.toUpperCase()}: ${d.what} — ${d.why}`)),
    list("Diary, the last lines", c.diary.slice(-8).map((d) => `${at(d.t)} ${d.role.toUpperCase()}: ${short(d.text, 300)}`)),
    c.notes ? `\nMessages it has not read yet: ${c.notes}` : "",
  ].filter(Boolean).join("\n");
}

// Each one's answer, apart from the SDK so it can be tested. They throw when it can't be done.
export function crewActs(chat) {
  const p = chat.project, crew = () => { const c = crewView(p); if (!c) throw new Error(NONE); return c; };
  return {
    status: () => crewStatus(crewView(p)),
    tell({ message }) {
      const { on } = crew();
      note(p, L("crew.from_task", { t: short(chat.title, 80) || "—", x: clip(message, 3800) }));
      return on ? "Told. Its product role reads it next and turns it into stories." : "Saved. The team isn't working now: it reads it when the person presses Play.";
    },
    async pause() { if (!crew().on) return "It wasn't working."; await pause(p); return "Paused. What was running is cut and goes on from there when the person presses Play."; },
    retry_story({ story }) {
      const s = crew().stories.find((x) => x.id === story);
      if (s?.state !== "blocked") throw new Error(s ? `${story} isn't blocked (${s.state}).` : `There is no story ${story}: look at status.`);
      retry(p, story); return `${story} goes back to work${crewView(p).on ? "" : " when the person presses Play"}.`;
    },
    need_done({ need }) {
      if (!crew().needs.some((n) => n.id === need)) throw new Error(`It asks for nothing called ${need}: look at status.`);
      needDone(p, need); return "Told.";
    },
  };
}

const said = (text, isError = false) => ({ content: [{ type: "text", text }], ...(isError && { isError }) });
export function crewServer(chat) {
  const acts = crewActs(chat);
  const make = (name, description, shape, annotations) => tool(name, description, shape, async (args) => { try { return said(await acts[name](args)); } catch (e) { return said(short(e.message, 400), true); } }, { annotations: { openWorldHint: false, ...annotations }, searchHint: "equipo autónomo, autoplay, sprint, backlog, historias, PM, EM, QA" });
  return createSdkMcpServer({ name: CREW_SERVER, version: "1.0.0", tools: [
    make("status", "How this project's autonomous team (Equipo) is going now: state, sprint, stories with their PRs, what is blocked and why, what it needs from the person, latest decisions.", {}, { readOnlyHint: true }),
    make("tell", "Tells this project's autonomous team something; it counts as the person's word and changes what the team builds. Only what the person has asked you to pass on. Self-contained: the team doesn't see this chat.", { message: z.string().min(1).max(3800) }, { destructiveHint: false }),
    make("pause", "Pauses this project's autonomous team and cuts what is running. Only if the person asks. Only they can start it again.", {}, { destructiveHint: false }),
    make("retry_story", "Puts a blocked story of the autonomous team back to work, once the person wants that or what blocked it is solved.", { story: z.string().describe("Its id in status, e.g. H3") }, { destructiveHint: false }),
    make("need_done", "Tells the autonomous team that something it needed from the person is done. Only if the person says so or you have checked it.", { need: z.string().describe("Its id in status, e.g. N8") }, { destructiveHint: false }),
  ] });
}
hooks.crewTools = (chat) => ({ server: crewServer(chat), started: !!crewView(chat.project) });
