import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionProblem, pinSandbox, sameConnection } from "./dyno-dev.mjs";

test("AB400 · dev matches however it is typed", () => {
  for (const name of ["AB400 · dev", "AB400 dev", "ab400-dev", "AB400 / dev"]) assert.equal(sameConnection(name), true, name);
  assert.equal(sameConnection("AB400 · prod"), false);
});

test("a call must name AB400 · dev as its connection", () => {
  assert.equal(connectionProblem("execute_message", { connection: "AB400 · dev", message: "WhoAmI" }), null);
  assert.match(connectionProblem("execute_message", { connection: "AB400 · prod" }), /Refused execute_message with connection "AB400 · prod"/);
});

test("an omitted or non-string connection is refused, since Dyno would use the active one", () => {
  assert.match(connectionProblem("records_query", { entity: "account" }), /with no connection/);
  assert.match(connectionProblem("records_query", { connection: null }), /with connection null/);
  assert.match(connectionProblem("records_query", { connection: "" }), /with connection ""/);
});

test("nested Power Platform connection keys do not decide the environment", () => {
  assert.equal(connectionProblem("connection_apply", { connection: "AB400 · dev", connectionId: "shared-commondataser-123" }), null);
  assert.equal(connectionProblem("flow_apply", { connection: "AB400 dev", spec: { host: { connectionName: "shared_office365" } } }), null);
});

test("connections_list needs no connection", () => {
  assert.equal(connectionProblem("connections_list", {}), null);
});

test("the worktree profile's active connection is pinned to AB400 · dev", () => {
  const state = {
    connections: [
      { id: "p", organization: "AB400", environment: "prod" },
      { id: "d", organization: "AB400", environment: "dev" },
    ],
    activeConnectionId: "p",
  };
  assert.equal(pinSandbox(state).activeConnectionId, "d");
  assert.equal(pinSandbox({ connections: [{ name: "AB400 dev" }], activeConnectionName: "Prod" }).activeConnectionName, "AB400 dev");
  assert.throws(() => pinSandbox({ connections: [{ id: "p", organization: "AB400", environment: "prod" }] }), /no AB400 · dev connection/);
});
