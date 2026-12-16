// Periodic looks at security alerts and review requests.
import path from "node:path";
import { DATA } from "./config.mjs";
import { broadcast } from "./events.mjs";
import { ghCache } from "./gh.mjs";
import { dependabotAlerts, localRepos } from "./github.mjs";
import { REV_HIDDEN_FILE, isHiddenReview, revHidden, reviewRequests } from "./reviews.mjs";
import { myRole } from "./teams.mjs";
import { readJSON, writeJSON } from "./util.mjs";

// Background sweep: new Dependabot alerts in any project repo reach the page as a notification.
const SEC_SEEN_FILE = path.join(DATA, "security-seen.json");
const secSeen = readJSON(SEC_SEEN_FILE, {}); // repo -> [alert numbers already shown]
const product = () => myRole() === "pm"; // product gets no notice of GitHub's: nothing is read until the role changes
export async function securitySweep() {
  if (product()) return;
  for (const [name, , r] of await localRepos()) {
    const p = { name };
    const sec = await dependabotAlerts(r.repo);
    ghCache.set("sec:" + r.repo, { t: Date.now(), data: sec });
    if (!sec.enabled) continue;
    const first = !(r.repo in secSeen);
    const seen = new Set(secSeen[r.repo] || []);
    const fresh = sec.alerts.filter((a) => !seen.has(a.number));
    secSeen[r.repo] = sec.alerts.map((a) => a.number);
    if (!first && fresh.length) broadcast({ security: { project: p.name, repo: r.repo, count: fresh.length, top: fresh[0] } });
  }
  writeJSON(SEC_SEEN_FILE, secSeen);
}
// New review requests for you (any repo) reach the page as a notification too.
const REV_SEEN_FILE = path.join(DATA, "reviews-seen.json");
let revSeen = readJSON(REV_SEEN_FILE, null); // [urls already shown], null before the first sweep
export async function reviewSweep() {
  if (product()) return;
  const list = await reviewRequests();
  ghCache.set("reviews", { t: Date.now(), data: list });
  const seen = new Set(revSeen || []);
  // A hidden PR that changed since counts as new again; hidden PRs no longer requested are forgotten.
  const changed = list.filter((p) => revHidden[p.url] && !isHiddenReview(p));
  const fresh = list.filter((p) => !seen.has(p.url) && !isHiddenReview(p)).concat(changed.filter((p) => seen.has(p.url)));
  if (revSeen && fresh.length) broadcast({ reviews: { count: fresh.length, top: fresh[0] } });
  revSeen = list.map((p) => p.url);
  writeJSON(REV_SEEN_FILE, revSeen);
  const open = new Set(revSeen);
  const stale = Object.keys(revHidden).filter((u) => !open.has(u));
  if (changed.length || stale.length) {
    for (const p of changed) delete revHidden[p.url];
    for (const u of stale) delete revHidden[u];
    writeJSON(REV_HIDDEN_FILE, revHidden);
  }
}
