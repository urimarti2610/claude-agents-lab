// What GitHub says of every project, read in the background for the page with all of them (package D fills it in).
// project -> { at, repos, prs: { open, ready, failing }, deploy: { repo, name, url } | null, alerts, error }
const signals = new Map();
export const signalsNow = () => Object.fromEntries(signals);
// Runs every 5 minutes (jobs.mjs). It should broadcast({ type: "signals", project, signals }) when a project's change.
export async function signalsSweep() {}
