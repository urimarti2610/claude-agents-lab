// When a norm of the team may be shown as met (web/js/ticket.js): only if the task's own checks prove all it says.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const src = fs.readFileSync(new URL("../../web/js/ticket.js", import.meta.url), "utf8");
const tkProof = new Function("L", src.slice(src.indexOf("const TK_NEEDS"), src.indexOf("// What Claude gets in this project")) + "\nreturn tkProof;")((k) => k);
const items = (tests, shots) => [{ name: "Tests y build", kind: "command", run: "npm test", state: tests }, { name: "Móvil", kind: "screens", state: shots }];
const NORM = "Tests, build y capturas en verde";

test("a norm is met only when every check it names passes", () => {
  assert.equal(tkProof(NORM, items("pass", "pass")).state, "pass");
  assert.equal(tkProof("Tests and build pass", items("pass", "todo")).state, "pass");
  assert.equal(tkProof(NORM, items("pass", "running")).state, "todo");
  assert.equal(tkProof(NORM, items("fail", "pass")).state, "fail");
});
test("what the panel can't prove is for a person, and it says what is missing", () => {
  const p = tkProof(NORM, items("pass", "pass").slice(0, 1));
  assert.equal(p.state, "person"); assert.deepEqual(p.missing, ["ticket.need_shots"]);
  assert.equal(tkProof(NORM, items("skip", "pass")).state, "person");
  for (const c of ["Los tests los ha escrito otra persona y pasan", "Está en el entorno de pruebas", "Hay un plan aprobado", "Tests", ""]) assert.equal(tkProof(c, items("pass", "pass")).state, "person", c);
});
