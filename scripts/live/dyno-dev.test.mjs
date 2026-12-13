import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionProblem, sameConnection } from "./dyno-dev.mjs";

test("PL400 · dev matches however it is typed", () => {
  for (const name of ["PL400 · dev", "PL400 dev", "pl400-dev", "PL400 / dev"]) assert.equal(sameConnection(name), true, name);
  assert.equal(sameConnection("PL400 · prod"), false);
});

test("only PL400 · dev may be named, at any depth", () => {
  assert.equal(connectionProblem({ connection: "PL400 · dev", message: "WhoAmI" }), null);
  assert.equal(connectionProblem({ message: "WhoAmI" }), null);
  assert.match(connectionProblem({ connection: "PL400 · prod" }), /Refused: \$\.connection = "PL400 · prod"/);
  assert.match(connectionProblem({ source: { targetConnection: "MoHESR · dev" } }), /\$\.source\.targetConnection/);
  assert.match(connectionProblem({ steps: [{ connection: "MoHESR · qc" }] }), /\$\.steps\[0\]\.connection/);
});
