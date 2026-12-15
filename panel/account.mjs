// Which Claude account this computer is signed in with, to notice when the person switches to another one.
// Claude Code keeps it in two files, written at slightly different moments; on macOS the second one is in the keychain.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const idOf = (o) => (o?.accountUuid ? `${o.accountUuid}:${o.organizationUuid || ""}` : "");

/** onChange({ signedIn }) runs when the account is another one. A renewed token is not a change. */
export function createAccount({ home, onChange }) {
  const sources = [
    { file: path.join(home, ".claude.json"), pick: (d) => idOf(d.oauthAccount) },
    { file: path.join(home, ".claude/.credentials.json"), pick: (d) => idOf(d.claudeAiOauth) },
  ].map((s) => ({ ...s, sig: null, id: "" }));

  // Parsed again only when the file changed: .claude.json is large and Claude Code writes it often.
  function read() {
    for (const s of sources) {
      let sig = "";
      try { const st = fs.statSync(s.file); sig = `${st.mtimeMs}:${st.size}:${st.ino}`; } catch { /* no file: signed out */ }
      if (sig === s.sig) continue;
      if (!sig) { s.sig = sig; s.id = ""; continue; }
      try { s.id = s.pick(JSON.parse(fs.readFileSync(s.file, "utf8"))); s.sig = sig; } catch { /* half written: next time */ }
    }
    const ids = sources.map((s) => s.id);
    // Hashed: the key is saved to disk, and it only has to be comparable.
    return ids.some(Boolean) ? crypto.createHash("sha256").update(ids.join("|")).digest("hex").slice(0, 16) : "";
  }

  let key = read();
  return {
    key: () => key,
    check() {
      const now = read();
      if (now === key) return false;
      key = now;
      onChange({ signedIn: !!now });
      return true;
    },
  };
}
