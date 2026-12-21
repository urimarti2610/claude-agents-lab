// The team's document as skills, roles, language, board and Jira workflow, for everyone or per project (see ../team.mjs).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseFlow } from "../flow.mjs";
import { parseRules } from "../rules.mjs";
import { parseTargets } from "../health.mjs";
import { GUIDE_SKILL, writeGuide } from "../guide.mjs";
import { pageSkill, parseTeamConfig, parseTeamDoc, roleInTeam, skillsFor, writePlugin } from "../team.mjs";
import { BOARD_ID_RE } from "../triage.mjs";
import { catalogCache, commandsCache, toolPrefs } from "./caches.mjs";
import { chats, runtime } from "./chats.mjs";
import { DATA, panelConfig } from "./config.mjs";
import { hooks } from "./hooks.mjs";
import { LANGS } from "./i18n.mjs";
import { jiraCached, jiraConfig, jiraLinks } from "./jira-core.mjs";
import { projectContext, sharedDoc } from "./project-context.mjs";
import { readJSON, writeJSON } from "./util.mjs";

// Unset, it is the one its team's document says (when the project's own document links it), or the app's, as before.
const teamLang = (project) => { const l = projectTeams.get(project)?.config?.lang; return LANGS.has(l) ? l : ""; };
export const publishLang = (project) => (LANGS.has(panelConfig.publishLang?.[project]) ? panelConfig.publishLang[project] : teamLang(project));
// The team's pages that Claude already gets as skills: the map of the shared context leaves them out.
export const briefSkip = (p) => (projectTeams.get(p)?.plugin ? projectTeams.get(p).files : []);
// Every few minutes, so what Claude reads is at most that old even in the middle of a task.
// One document per person (the team's: Confluence page or GitHub Markdown file). Its sections for everyone and for
// this person's role (Yo soy) become skills in a local plugin that only the panel's tasks load: Claude sees their names
// and one-line descriptions, and reads one when it applies. Checked with the project contexts, every 5 minutes.
export const TEAM_DIR = path.join(DATA, "team"), TEAM_FILE = path.join(TEAM_DIR, "team.json"), TEAM_PLUGIN = path.join(TEAM_DIR, "plugin");
export let team = readJSON(TEAM_FILE, null); // { url, title, version, skills: [{ role, title, name, description, body }], checkedAt, plugin }
let teamError = "", teamInflight = null;
// The role: the one picked in Preferences, else what the team's document says of this Atlassian account, else dev.
export const myRole = () => (ROLES.has(panelConfig.role) ? panelConfig.role : docRole()?.role || "dev");
export function docRole() {
  for (const t of [globalTeam(), ...projectTeams.values()]) {
    const role = t?.config && roleInTeam(t.config.people, jiraMe);
    if (role) return { role, team: t.title };
  }
  return null;
}
// Who this is in Atlassian, to find them in the team's list of roles.
let jiraMe = {};
export async function loadMe() {
  const cfg = jiraConfig();
  if (!cfg) { jiraMe = {}; return; }
  jiraMe = { name: "", email: cfg.email };
  try { const me = await jiraCached(cfg, "/rest/api/3/myself", 3_600_000); jiraMe = { name: me.displayName || "", email: me.emailAddress || cfg.email }; } catch {}
  buildTeams();
}
// Each project's own team, from the Team section of its shared document: the team document it links (the page with a
// "Configuración" section, else one with sections per role or the Jira workflow) and the other pages there (way of
// working, definition of done…), each one a skill. Built from the local copy of the context each time it is checked.
// Without a team document of its own, those pages go on top of the one in Preferences → Equipo.
export const projectTeams = new Map(); // project -> { url, title, config, skills, flow, files, dir, plugin, sig, builtFor }
export const globalTeam = () => (panelConfig.teamDoc && team?.url === panelConfig.teamDoc ? team : null);
export const teamFor = (project) => projectTeams.get(project) || globalTeam();
// The team's numbers (its document's Targets table): { key: { raw, num, max, pct, source } }, empty without one.
export const teamTargets = (project) => teamFor(project)?.targets || {};
// The team's Definition of Done, of Ready and Change Quality Record (../rules.mjs); each null when its document has none.
export const teamRules = (project) => teamFor(project)?.rules || { dod: null, dor: null, record: null, bugLabels: null, deptReview: null };
// The Configuración lines the checks read: the words of a "ready for QA" comment, the rule for PR titles.
export const teamQaPhrases = (project) => teamFor(project)?.config?.qaPhrases || [];
export const teamPrTitle = (project) => teamFor(project)?.config?.prTitle || "";
// A Targets row as whole days (stuck_days, pr_old_days, epic_risk_days), between 1 and 365; null without one.
export const targetDays = (project, key) => { const n = teamTargets(project)[key]?.num; return Number.isFinite(n) && n >= 1 ? Math.min(365, Math.round(n)) : null; };
const projectTeamDir = (project) => path.join(DATA, "project-teams", crypto.createHash("sha1").update(project).digest("hex").slice(0, 12));
export function refreshProjectTeam(project) {
  const pages = sharedDoc(project) ? projectContext.teamPages(project) : [];
  if (!pages.length) {
    if (projectTeams.delete(project)) fs.rmSync(projectTeamDir(project), { recursive: true, force: true });
    return buildTeams();
  }
  const base = globalTeam();
  const sig = JSON.stringify([pages.map((p) => [p.url, p.title, p.section, p.version]), base?.url, base?.version]);
  if (projectTeams.get(project)?.sig !== sig) {
    const parsed = pages.map((p) => ({ ...p, config: parseTeamConfig(p.markdown), parts: parseTeamDoc(p.markdown, p.title) }));
    const doc = parsed.find((p) => p.config) || parsed.find((p) => new Set(p.parts.map((x) => x.role)).size > 1 || (p.parts.length > 1 && parseFlow(p.parts)));
    const from = doc ? { url: doc.url, title: doc.title, config: doc.config, skills: doc.parts } : base ? { url: base.url, title: base.title, config: base.config, skills: base.skills } : { url: sharedDoc(project), title: projectContext.status(project).title, config: null, skills: [] };
    const skills = [...from.skills], names = new Set(skills.map((x) => x.name));
    for (const p of parsed) {
      if (p === doc || (!doc && base?.title === p.title)) continue;
      const k = pageSkill(p);
      if (k.body.length < 3) continue;
      for (let n = 2, name = k.name; names.has(k.name); n++) k.name = `${name}-${n}`;
      names.add(k.name); skills.push(k);
    }
    // The Targets table: in the team document, else in another of the team's pages, else the one in Preferences.
    const targets = [doc, ...parsed].map((p) => p && parseTargets(p.markdown)).find((t) => t && Object.keys(t).length) || (!doc && base?.targets) || {};
    // Definition of Done / of Ready, Change Quality Record: in the team document or another of the team's pages, else Preferences'.
    const own = parseRules(doc ? [doc, ...parsed.filter((p) => p !== doc)] : parsed);
    const rules = own.dod || own.dor || own.record || own.bugLabels || own.deptReview || doc ? own : base?.rules || own;
    projectTeams.set(project, { ...from, targets, rules, skills, flow: parseFlow(skills), files: pages.map((p) => p.file), dir: projectTeamDir(project), sig });
  }
  buildTeams();
}
// Writes the plugins that are out of date: the team's, and each project's. They follow the role, which a document can change.
export function buildTeams() {
  const role = myRole(), g = globalTeam();
  if (g && (g.builtFor !== role || !fs.existsSync(TEAM_PLUGIN))) { buildTeamPlugin(g, TEAM_PLUGIN, role); fs.mkdirSync(TEAM_DIR, { recursive: true }); writeJSON(TEAM_FILE, g); }
  for (const t of projectTeams.values()) if (t.builtFor !== role || !fs.existsSync(path.join(t.dir, "plugin"))) { fs.mkdirSync(t.dir, { recursive: true }); buildTeamPlugin(t, path.join(t.dir, "plugin"), role); }
  applyTeamSkills();
}
// Skills that came or went: the lists of each project's skills are read again, and open tasks get them with their next message.
const appliedSkills = new Map(); // project -> teamSkillsSig, the last time its lists were right
function applyTeamSkills() {
  const known = new Set([...appliedSkills.keys(), ...Object.keys(panelConfig.sharedDoc || {}), ...[...chats.values()].map((c) => c.project)]);
  const changed = new Set([...known].filter((p) => appliedSkills.get(p) !== teamSkillsSig(p)));
  if (!changed.size) return;
  for (const p of changed) appliedSkills.set(p, teamSkillsSig(p));
  catalogCache.clear(); commandsCache.clear();
  for (const id of [...runtime.keys()]) { const c = chats.get(id); if (c && changed.has(c.project)) hooks.retireStale(c); }
}
export function refreshProjectTeams() { for (const p of Object.keys(panelConfig.sharedDoc || {})) refreshProjectTeam(p); }
function buildTeamPlugin(t, dir, role) {
  t.builtFor = role;
  const mine = skillsFor(t.skills || [], role);
  if (!mine.length) { fs.rmSync(dir, { recursive: true, force: true }); t.plugin = ""; return; }
  // The workflow is the one skill a mistake is costly without: say when to read it, and the rules that go with it.
  const flow = parseFlow(t.skills);
  t.plugin = writePlugin(dir, { team: t.title, url: t.url, skills: mine.map((s) => (s.name !== flow?.skill ? s : {
    ...s, description: `The team's Jira statuses in order: ${flow.states.map((x) => x.name).join(" > ")}. Read it before moving a Jira ticket or calling one done.`, body: s.body + "\n\n" + FLOW_RULES })) });
}
const FLOW_RULES = `## Rules for Claude

- Don't move a ticket unless you were asked to, and never when this says Jira or someone else moves it.
- Move it one status at a time, only when what that status means is already true. Never skip a status.
- A merged PR is not a finished ticket: it is done only when the last status says so.`;
// A project's workflow (a "Flujo de Jira" heading in its team's document, or a Team page about it).
let flowMemo = { team: null, flow: null };
export function teamFlow(project = "") {
  const own = projectTeams.get(project);
  if (own) return own.flow;
  const g = globalTeam();
  if (!g) return null;
  if (flowMemo.team !== g) flowMemo = { team: g, flow: parseFlow(g.skills || []) };
  return flowMemo.flow;
}
// The same from a Jira project's key: the panel project linked to it, or whose document has epics there.
function flowOfKey(key) {
  const mine = [...projectTeams.keys()];
  return teamFlow(mine.find((p) => jiraLinks[p] === key) || mine.find((p) => docEpics(p).some((k) => k.startsWith(key + "-"))) || "");
}
export function teamSync(force = false) {
  const url = panelConfig.teamDoc;
  if (!url) return Promise.resolve(null);
  if (teamInflight) return teamInflight;
  teamInflight = (async () => {
    try {
      const d = await projectContext.readDoc(url);
      if (force || !team || team.config === undefined || team.targets === undefined || team.rules === undefined || team.url !== url || team.version !== d.version || !fs.existsSync(TEAM_PLUGIN)) {
        team = { url, title: d.title, version: d.version, skills: parseTeamDoc(d.markdown, d.title), config: parseTeamConfig(d.markdown), targets: parseTargets(d.markdown), rules: parseRules([{ title: d.title, markdown: d.markdown }]), checkedAt: Date.now() };
        refreshProjectTeams(); buildTeams();
      } else team.checkedAt = Date.now();
      fs.mkdirSync(TEAM_DIR, { recursive: true });
      writeJSON(TEAM_FILE, team);
      teamError = "";
      return team;
    } catch (e) { teamError = e.message; throw e; } finally { teamInflight = null; }
  })();
  return teamInflight;
}
// What the page shows of a team: Preferences → Equipo's, or (with a project) that project's.
export function teamStatus(project = "") {
  if (!project && !panelConfig.teamDoc) return null;
  const t = project ? projectTeams.get(project) : globalTeam(), role = myRole(), flow = teamFlow(project);
  if (project && !t) return null;
  return {
    url: t?.url || panelConfig.teamDoc, title: t?.title || "", ...(project ? {} : { checkedAt: t?.checkedAt || 0, error: teamError, syncing: !!teamInflight }),
    flow: flow && { title: flow.title, states: flow.states, skill: flowSkill(project) }, config: configStatus(t),
    skills: (t?.skills || []).map(({ role: r, title, name, description }) => ({ role: r, title, name, description, mine: r === "all" || r === role })),
  };
}
function flowSkill(project) {
  const t = teamFor(project), flow = teamFlow(project);
  return flow && t?.plugin && skillsFor(t.skills, myRole()).some((x) => x.name === flow.skill) ? `${t.plugin}:${flow.skill}` : "";
}
const configStatus = (t) => t?.config && { board: boardOf(t)?.id || "", lang: t.config.lang, people: t.config.people.length, me: roleInTeam(t.config.people, jiraMe), unknown: t.config.unknown, targets: Object.keys(t.targets || {}).length,
  qaPhrases: t.config.qaPhrases?.length || 0, prTitle: t.config.prTitle || "", dod: t.rules?.dod?.items.length || 0, dor: t.rules?.dor?.items.length || 0, record: !!t.rules?.record, bugLabels: !!t.rules?.bugLabels };
// The short version, for every project on each refresh of the page.
export const projectTeamsInfo = () => Object.fromEntries([...projectTeams].map(([p, t]) => [p, { url: t.url, title: t.title, skills: skillsFor(t.skills, myRole()).length, flowSkill: flowSkill(p), config: configStatus(t) }]));
// The plugin for a session, and its skills' full names (plugin:skill) for a project that only allows some skills.
const teamPlugins = (project) => { const t = teamFor(project), dir = t?.dir ? path.join(t.dir, "plugin") : TEAM_PLUGIN; return t?.plugin && fs.existsSync(dir) ? [{ type: "local", path: dir }] : undefined; };
// Without the ones switched off for this project in "MCP, plugins y skills".
export const teamSkillsOn = (project) => {
  const t = teamFor(project), off = toolPrefs[project]?.skillsOff || [];
  return t?.plugin ? skillsFor(t.skills, myRole()).map((x) => ({ ...x, full: `${t.plugin}:${x.name}` })).filter((x) => !off.includes(x.full)) : [];
};
export const teamSkillNames = (project) => teamSkillsOn(project).map((x) => x.full);
// Changes only when what Claude would get changes, not with every version of the document.
export const teamSkillsSig = (project) => crypto.createHash("sha1").update(JSON.stringify(teamSkillsOn(project).map((x) => [x.full, x.title, x.description, x.body]))).digest("hex");
// What every task knows about the panel (guide.mjs), with this project's facts as they are when its session starts.
export const guideOn = (project) => !toolPrefs[project]?.skillsOff?.includes(GUIDE_SKILL);
function guidePlugin(project) {
  const url = sharedDoc(project), t = teamFor(project), key = jiraLinks[project];
  try {
    return [{ type: "local", path: writeGuide(path.join(DATA, "guide", crypto.createHash("sha1").update(String(project)).digest("hex").slice(0, 12)), {
      project, role: myRole(), lang: publishLang(project),
      doc: url ? { url, title: projectContext.status(project).title, folder: projectContext.folder(project) } : null,
      // A project's Team pages without a team document among them have no document of their own to name.
      team: t && t.url !== url ? { url: t.url, title: t.title } : null,
      jira: key ? { key, site: jiraConfig()?.site || "" } : null,
    }) }];
  } catch (e) { console.error("guide:", e.message); return []; } // a full disk must not stop the task
}
export const sessionPlugins = (project) => [...guidePlugin(project), ...(teamPlugins(project) || [])];

export const CONTEXT_EVERY = 5 * 60_000;
export async function contextSweep() {
  await loadMe().catch(() => {});
  await teamSync().catch(() => {});
  for (const [project, url] of Object.entries(panelConfig.sharedDoc || {})) await projectContext.sync(project, url).catch(() => {});
}
// Setting up a workspace from its document: the folder name, what is already cloned somewhere, and the clone itself.
// "solo": someone on their own with several projects. Not a team role: it gets the skills for everyone, and no other.
export const ROLES = new Set(["dev", "qa", "em", "pm", "solo"]);
// The team's board (Preferences → Equipo): where triage looks. Defaults to nothing until someone picks it.
export const teamBoard = () => (BOARD_ID_RE.test(String(panelConfig.teamBoard?.id || "")) ? panelConfig.teamBoard : null);
// The board a team's document gives, on this person's own Jira site only. A project uses its team's, else the one above.
const boardOf = (t) => { const b = t?.config?.board; return b && BOARD_ID_RE.test(b.id) && b.host === jiraConfig()?.site.toLowerCase() ? { id: b.id, name: "" } : null; };
export const boardFor = (project) => boardOf(teamFor(project)) || teamBoard();
// The team's triage skill, if its document has one (a heading with "triaje" / "triage").
export const triageSkill = (project) => {
  const t = teamFor(project), s = t?.plugin && skillsFor(t.skills || [], myRole()).find((x) => /triaj|triage/i.test(x.name));
  return s ? `${t.plugin}:${s.name}` : "";
};

export const docEpics = (project) => (sharedDoc(project) ? projectContext.epics(project) : []);
export const setTeam = (v) => (team = v);
export const setTeamError = (v) => (teamError = v);
export const setJiraMe = (v) => (jiraMe = v);
hooks.refreshProjectTeam = refreshProjectTeam;
hooks.flowOfKey = flowOfKey;
