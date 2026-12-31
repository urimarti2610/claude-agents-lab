// Calls that go up the import graph. A base module calls hooks.x(); the module that knows how sets it when it loads.
// This keeps the imports without cycles (modules.test.mjs checks it): prefer a plain import whenever one works.
export const hooks = {
  retireStale: () => false, // runtime.mjs: close a session that started with another account or other skills
  refreshProjectTeam: () => {}, // teams.mjs: a project's linked document changed
  flowOfKey: () => null, // teams.mjs: the Jira workflow of a Jira project
  crewSuite: () => "", // crew.mjs: the whole test suite of a team's task, when it is the panel that runs it
  crewChrome: () => "off", // crew.mjs: what the team may do in the person's Chrome
  crewTools: () => null, // crew-tools.mjs: { server, started }, the project's team for a chat that isn't part of it
};
