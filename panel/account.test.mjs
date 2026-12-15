// node --test: noticing that the person signed in to Claude Code with another account.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAccount } from "./account.mjs";

function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "panel-account-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, ".claude"));
  const config = (id, extra = {}) => fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ oauthAccount: id && { accountUuid: id, organizationUuid: "o" }, ...extra }));
  const creds = (id, token) => fs.writeFileSync(path.join(home, ".claude/.credentials.json"), JSON.stringify({ claudeAiOauth: { accountUuid: id, organizationUuid: "o", accessToken: token } }));
  return { home, config, creds };
}

test("another account is noticed once", (t) => {
  const { home, config, creds } = setup(t), seen = [];
  config("a"); creds("a", "t1");
  const acc = createAccount({ home, onChange: (e) => seen.push(e) }), first = acc.key();
  config("bb"); creds("bb", "t2");
  assert.equal(acc.check(), true);
  assert.notEqual(acc.key(), first);
  assert.equal(acc.check(), false);
  assert.deepEqual(seen, [{ signedIn: true }]);
});

test("a renewed token or any other setting is not another account", (t) => {
  const { home, config, creds } = setup(t);
  config("a"); creds("a", "t1");
  const acc = createAccount({ home, onChange: () => assert.fail("changed") });
  creds("a", "a-longer-token"); config("a", { numStartups: 9 });
  assert.equal(acc.check(), false);
});

test("without the credentials file (macOS keychain) .claude.json is enough", (t) => {
  const { home, config } = setup(t);
  config("a");
  const acc = createAccount({ home, onChange() {} });
  config("bb");
  assert.equal(acc.check(), true);
});

test("a half-written file keeps the account; signing out empties it", (t) => {
  const { home, config } = setup(t), seen = [];
  config("a");
  const acc = createAccount({ home, onChange: (e) => seen.push(e) });
  fs.writeFileSync(path.join(home, ".claude.json"), '{"oauthAcc');
  assert.equal(acc.check(), false);
  config(undefined);
  assert.equal(acc.check(), true);
  assert.equal(acc.key(), "");
  assert.deepEqual(seen, [{ signedIn: false }]);
});
