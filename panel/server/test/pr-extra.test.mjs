// What the PR list adds to each open PR from one GraphQL call: threads, "Update branch", comments and who approves or asks for changes.
import "../testing/home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { prExtra } from "../github.mjs";

test("a PR's extras: open threads, comments (its own and its threads'), approvals and changes asked", () => {
  const x = prExtra({
    viewerCanUpdateBranch: true, comments: { totalCount: 2 },
    latestOpinionatedReviews: { nodes: [{ state: "APPROVED", author: { login: "ana" } }, { state: "CHANGES_REQUESTED", author: { login: "luis" } }, { state: "DISMISSED", author: { login: "eva" } }, { state: "APPROVED", author: null }] },
    reviewThreads: { nodes: [{ isResolved: false, comments: { totalCount: 3 } }, { isResolved: true, comments: { totalCount: 1 } }] },
  });
  assert.deepEqual(x, { unresolved: 1, canUpdate: true, comments: 6, approvals: ["ana"], changesBy: ["luis"] });
  assert.deepEqual(prExtra({}), { unresolved: 0, canUpdate: false, comments: 0, approvals: [], changesBy: [] });
});
