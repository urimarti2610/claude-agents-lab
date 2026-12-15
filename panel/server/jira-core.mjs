// The connection to Jira: settings, requests, and which Jira project each panel project uses.
import os from "node:os";
import path from "node:path";
import { createJira } from "../jira.mjs";
import { DATA } from "./config.mjs";
import { hooks } from "./hooks.mjs";
import { L } from "./i18n.mjs";
import { readJSON } from "./util.mjs";

// {"site":"acme.atlassian.net","email":"you@example.com","token":"..."}; kept out of the repo, chmod 600.
export const JIRA_CONFIG = path.join(os.homedir(), ".config/claude-panel/jira.json");
export const JIRA_LINKS_FILE = path.join(DATA, "jira-links.json"); // panel project name -> Jira project key
export const jiraLinks = readJSON(JIRA_LINKS_FILE, {});
// Requests, their short cache, creation and the project overview live in jira.mjs (tested with a fake fetch).
export const jiraApi = createJira({ L, configPath: JIRA_CONFIG, teamFlow: (key) => hooks.flowOfKey(key) });
export const jiraCache = jiraApi.cache; // url -> { t, data }
export const jira = jiraApi.request, jiraCached = jiraApi.cached;
export function jiraConfig() {
  const c = readJSON(JIRA_CONFIG, null);
  if (!c?.site || !c?.email || !c?.token) return null;
  const site = String(c.site).replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return /^[A-Za-z0-9.-]+\.atlassian\.net$/.test(site) ? { ...c, site } : null;
}
