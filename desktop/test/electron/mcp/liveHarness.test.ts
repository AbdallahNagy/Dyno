import { describe, expect, it } from "vitest";
import { decideApproval, foreignTables, isOurs, type ApprovalRequestLike } from "../../live/mcp/approver";
import { foreignInSolution, resultProblem, unreachable } from "../../live/mcp/client";
import { installedEndpointFile, parseLiveConfig, type Sandbox } from "../../live/mcp/config";
import { createDevAutoAllow, DEV_SANDBOX_CONNECTION } from "../../../src/electron/mcp/devAutoAllow";
import { ALWAYS_ASK, notAsking, sandboxConnections } from "../../live/mcp/evalApp";
import { matrixReport, OPERATIONS, unsupportedReason } from "../../live/mcp/matrix";
import { agentEnv, applicable, redact, type RunFile, type TrialResult } from "../../live/mcp/runner";
import { answerLine, evaluateAnswer, evaluateCheck, fill, loadScenarios, parseScenario, trialId, valueAt } from "../../live/mcp/scenario";
import { shapeDifferences, shapeOf } from "../../live/mcp/shape";
import { compare, fisher, median, reliability, report, wilson } from "../../live/mcp/stats";
import { changingCalls, forbiddenCalls, evaluateCall, readTranscript } from "../../live/mcp/transcript";
import { AGENT_TOOLS } from "../../../src/electron/mcp/tools/index.js";

const sandbox: Sandbox = { name: "online", kind: "online", connection: "Contoso · Sandbox", solution: "Evals", publisher: "EvalPub", prefix: "evl", autoApprove: true, exclusive: false, app: "eval" };
const toolNames = new Set(AGENT_TOOLS.map((t) => t.name));

describe("evals: parity", () => {
  it("compares keys and types, never values", () => {
    const online = { outcome: "applied", steps: [{ op: "createColumn", status: "done" }], published: ["con_a"] };
    const onprem = { outcome: "failed", steps: [{ op: "x", status: "failed" }], published: [] };
    expect(shapeDifferences(shapeOf(online), shapeOf(onprem))).toEqual([]);
  });

  it("names the paths where shapes differ", () => {
    const online = { table: { logicalName: "account", isCustom: false } };
    const onprem = { table: { logicalName: "account", isCustom: "false", extra: 1 } };
    expect(shapeDifferences(shapeOf(online), shapeOf(onprem))).toEqual([
      "$.table.extra: only on the second",
      '$.table.isCustom: "boolean" vs "string"',
    ]);
  });
});

describe("evals: config", () => {
  it("explains an unusable config", () => {
    const one = { name: "a", connection: "A", kind: "online" };
    expect(parseLiveConfig({}).problem).toMatch(/sandboxes/);
    expect(parseLiveConfig({ sandboxes: [{ ...one, kind: "cloud" }] }).problem).toMatch(/kind/);
    expect(parseLiveConfig({ sandboxes: [one, one] }).problem).toMatch(/unique/);
    expect(parseLiveConfig({ sandboxes: [one], servers: [{ name: "other" }] }).problem).toMatch(/mcpConfig/);
  });

  it("leaves approvals to a person unless told otherwise, and always in the person's own Dyno", () => {
    const one = { name: "a", connection: "A", kind: "online" };
    expect(parseLiveConfig({ sandboxes: [one] }).config?.sandboxes[0].autoApprove).toBe(false);
    expect(parseLiveConfig({ sandboxes: [{ ...one, app: "installed", autoApprove: true }] }).problem).toMatch(/only the eval app/);
  });

  it("finds the installed app in the folder an older install kept", () => {
    const env = { APPDATA: "C:\\Data" };
    expect(installedEndpointFile(env, (path) => path.endsWith("Power Tools"))).toMatch(/Power Tools/);
    expect(installedEndpointFile(env, () => true)).toMatch(/Dyno/);
    expect(installedEndpointFile(env, () => false)).toMatch(/Dyno/);
  });

  it("gives the eval app the sandboxes' connections only, and none that changes without asking", () => {
    const stored = [
      { organization: "Contoso", environment: "Sandbox", agentChangesWithoutAsking: true },
      { organization: "Contoso", environment: "Production" },
    ];
    expect(sandboxConnections(stored, [sandbox])).toEqual([{ organization: "Contoso", environment: "Sandbox", agentChangesWithoutAsking: false }]);
  });

  it("keeps a development build's auto-allow from bypassing the approver", () => {
    const allows = createDevAutoAllow({ isPackaged: false, env: ALWAYS_ASK });
    expect(allows(DEV_SANDBOX_CONNECTION)).toBe(false);
  });

  it("notices when asking was switched off, which would bypass the approver", () => {
    const stored = [{ organization: "Contoso", environment: "Sandbox", agentChangesWithoutAsking: true }];
    expect(notAsking(stored, [sandbox])).toEqual([sandbox.connection]);
    expect(notAsking(stored, [{ ...sandbox, autoApprove: false }])).toEqual([]);
    expect(notAsking(sandboxConnections(stored, [sandbox]), [sandbox])).toEqual([]);
  });
});

describe("evals: unattended approvals", () => {
  const ask = (tool: string, args: Record<string, unknown>, rest: Partial<ApprovalRequestLike> = {}) =>
    decideApproval({ id: "1", tool, connection: sandbox.connection, effect: "change", args, ...rest }, [sandbox]);

  it("knows the evals' own names", () => {
    expect(isOurs("evl_project", sandbox)).toBe(true);
    expect(isOurs("EVL_Project", sandbox)).toBe(true);
    expect(isOurs("Eval Role", sandbox)).toBe(true);
    for (const name of ["account", "evlother", "Sales Eval ", "", undefined]) expect(isOurs(name, sandbox)).toBe(false);
  });

  it("leaves other connections, and sandboxes without autoApprove, to a person", () => {
    const args = { solution: "Evals", table: { schemaName: "evl_A" } };
    expect(ask("table_apply", args, { connection: "Contoso · Production" }).answer).toBe("leave");
    expect(decideApproval({ id: "1", tool: "table_apply", connection: sandbox.connection, effect: "change", args }, [{ ...sandbox, autoApprove: false }]).answer).toBe("leave");
  });

  it("allows changes to the evals' own components", () => {
    const allowed: Array<[string, Record<string, unknown>]> = [
      ["table_apply", { solution: "Evals", table: { schemaName: "evl_A" } }],
      ["view_apply", { solution: "Evals", table: "evl_a", name: "Any" }],
      ["form_apply", { solution: "Evals", form: "Eval Dashboard", formType: "dashboard" }],
      ["role_apply", { solution: "Evals", role: { name: "Eval Clerk" } }],
      ["records_write", { operations: [{ op: "create", table: "evl_a" }] }],
      ["records_delete", { query: { fetchXml: "<fetch><entity name='evl_a'/></fetch>", maxCount: 1 } }],
      ["remove", { kind: "table", name: "evl_a" }],
      ["remove", { kind: "view", name: "Any", table: "evl_a" }],
      ["remove", { kind: "solutioncomponent", name: "account", solution: "Evals" }],
      ["solution_apply", { solution: { uniqueName: "Evals" }, publisher: { uniqueName: "EvalPub" } }],
    ];
    for (const [tool, args] of allowed) expect(ask(tool, args), `${tool} ${JSON.stringify(args)}`).toMatchObject({ answer: "allow" });
  });

  it("denies changes that only refer to other people's tables, unless the environment is ours alone", () => {
    const table = { schemaName: "evl_A" };
    const refers: Array<[string, Record<string, unknown>]> = [
      ["table_apply", { solution: "Evals", table, columns: [{ schemaName: "evl_C", type: "customer" }] }],
      ["table_apply", { solution: "Evals", table, columns: [{ schemaName: "evl_L", type: "lookup", target: "account" }] }],
      ["table_apply", { solution: "Evals", table, columns: [{ schemaName: "evl_L", type: "lookup", targets: ["evl_b", "contact"] }] }],
      ["table_apply", { solution: "Evals", table, manyToMany: [{ schemaName: "evl_a_contact", table: "contact" }] }],
      ["app_apply", { solution: "Evals", uniqueName: "evl_App", tables: [{ table: "account" }] }],
      ["role_apply", { solution: "Evals", role: { name: "Eval Clerk", tables: [{ table: "contact", read: "global" }] } }],
      ["process_apply", { solution: "Evals", name: "Eval Flow", table: "evl_a", steps: [{ if: { then: [{ create: { table: "contact", values: {} } }] } }] }],
      ["records_write", { operations: [{ op: "associate", table: "evl_a", related: [{ table: "contact", id: "1" }] }] }],
      ["records_write", { operations: [{ op: "create", table: "evl_a", values: { evl_c: { $type: "EntityReference", logicalName: "account", id: "1" } } }] }],
    ];
    const alone = { ...sandbox, exclusive: true };
    for (const [tool, args] of refers) {
      expect(ask(tool, args), `${tool} ${JSON.stringify(args)}`).toMatchObject({ answer: "deny", reason: expect.stringMatching(/account|contact/) });
      expect(decideApproval({ id: "1", tool, connection: sandbox.connection, effect: "change", args }, [alone]).answer).toBe("allow");
    }
    expect(foreignTables("table_apply", { table, columns: [{ type: "lookup", target: "evl_b" }] }, sandbox)).toEqual([]);
  });

  it("never imports a solution where others work, since that publishes everything", () => {
    const plan = { total: 1, hidden: 0, steps: [{ op: "importSolution", target: "Evals", effect: "destructive" }] };
    expect(ask("solution_import", { path: "C:\\a.zip" }, { plan })).toMatchObject({ answer: "deny", reason: expect.stringMatching(/publishes everything/) });
    expect(decideApproval({ id: "1", tool: "solution_import", connection: sandbox.connection, effect: "destructive", args: {}, plan }, [{ ...sandbox, exclusive: true }]).answer).toBe("allow");
    expect(ask("solution_apply", { solution: { uniqueName: "Evals" }, components: [{ kind: "table", name: "evl_a", addRequired: true }] }).answer).toBe("deny");
  });

  it("finds other people's tables in the evals' solution, and does not guess when it cannot look", async () => {
    const answers = (structuredContent: Record<string, unknown>, isError = false) => ({ call: async () => ({ structuredContent, isError }) });
    const records = ["evl_a", "contact"].map((logicalname) => ({ values: { logicalname } }));
    expect(await foreignInSolution(answers({ records }), sandbox)).toEqual(["contact"]);
    expect(await foreignInSolution(answers({ records: [] }), sandbox)).toEqual([]);
    await expect(foreignInSolution(answers({ code: "NoConnection" }, true), sandbox)).rejects.toThrow(/could not read/);
  });

  it("denies anything that reaches outside them", () => {
    const denied: Array<[string, Record<string, unknown>]> = [
      ["table_apply", { solution: "Evals", table: { schemaName: "Account" } }],
      ["table_apply", { solution: "Sales", table: { schemaName: "evl_A" } }],
      ["process_apply", { solution: "Evals", name: "Eval Flow", table: "account" }],
      ["records_write", { operations: [{ op: "create", table: "evl_a" }, { op: "update", table: "contact" }] }],
      ["records_write", { operations: [] }],
      ["records_delete", { query: { fetchXml: "<fetch><entity name='contact'/></fetch>", maxCount: 1 } }],
      ["records_delete", { query: { fetchXml: "nonsense", maxCount: 1 } }],
      ["remove", { kind: "table", name: "account" }],
      ["remove", { kind: "view", name: "Eval Runs", table: "other_evalrun" }],
      ["remove", { kind: "view", name: "Eval Runs" }],
      ["remove", { kind: "solution", name: "Evals" }],
      ["remove", { kind: "solutioncomponent", name: "account", solution: "Sales" }],
      ["solution_apply", { solution: { uniqueName: "Sales" } }],
      ["execute_message", { message: "SetState" }],
      ["connection_apply", {}],
      ["some_new_tool", { name: "evl_a" }],
    ];
    for (const [tool, args] of denied) expect(ask(tool, args), `${tool} ${JSON.stringify(args)}`).toMatchObject({ answer: "deny" });
  });
});

describe("evals: scenarios", () => {
  const scenarios = loadScenarios();
  const base = { id: "x", description: "d", suite: "regression", tags: ["t"], prompt: "p", checks: [] };

  it("every checked-in scenario is valid and has its own id", () => {
    expect(scenarios.length).toBeGreaterThan(30);
    expect(new Set(scenarios.map((s) => s.id)).size).toBe(scenarios.length);
  });

  it("only names tools Dyno has", () => {
    for (const s of scenarios) {
      const steps = [...(s.setup ?? []), ...(s.reference ?? []), ...(s.probe ?? []), ...(s.cleanup ?? []), ...s.checks, ...(s.mustCall ?? [])].map((step) => step.tool);
      for (const tool of [...steps, ...(s.mustNotCall ?? [])]) expect(toolNames, `${s.id}: ${tool}`).toContain(tool);
    }
    for (const operation of OPERATIONS) expect(toolNames, operation.id).toContain(operation.tool);
  });

  it("only touches the evals' own components, so an unattended run cannot stop on its own setup or cleanup", () => {
    const vars = { target: "", solution: sandbox.solution, prefix: sandbox.prefix, id: "bcdf", file: "f" };
    for (const s of scenarios.filter((x) => !x.exclusive)) {
      const { setup = [], reference = [], probe = [], cleanup = [] } = fill(s, vars);
      for (const step of [...setup, ...reference, ...probe, ...cleanup]) {
        if (step.tool === "webresource_apply") continue; // Decided from the plan, which only the environment can make.
        const { answer, reason } = decideApproval({ id: "1", tool: step.tool, connection: sandbox.connection, effect: "change", args: step.arguments }, [sandbox]);
        expect(answer, `${s.id}: ${step.tool}: ${reason}`).toBe("allow");
      }
    }
  });

  it("keeps the matrix to the evals' own components where others work", () => {
    const vars = { target: "", solution: sandbox.solution, prefix: sandbox.prefix, id: "bcdf", file: "f" };
    for (const operation of OPERATIONS.filter((o) => !o.exclusive)) {
      const { tool, arguments: args, before = [], remove = [], effect } = JSON.parse(JSON.stringify(fill(operation, vars)).replaceAll("{T}", "evl_Mx").replaceAll("{t}", "evl_mx")) as typeof operation;
      expect(JSON.stringify(args), operation.id).not.toMatch(/account|contact|systemuser/);
      for (const step of [...(effect === "change" ? [{ tool, arguments: args }] : []), ...before, ...remove]) {
        if (step.tool === "webresource_apply") continue;
        const { answer, reason } = decideApproval({ id: "1", tool: step.tool, connection: sandbox.connection, effect: "change", args: step.arguments }, [sandbox]);
        expect(answer, `${operation.id}: ${step.tool}: ${reason}`).toBe("allow");
      }
    }
    expect(OPERATIONS.filter((o) => o.exclusive).map((o) => o.id)).toEqual(["column-customer", "import-solution"]);
  });

  it("names nobody's environment or a fixed solution", () => {
    for (const s of scenarios) expect(JSON.stringify(s), s.id).not.toMatch(/dynamics\.com|DynoMcpEvals|dynot_/i);
  });

  it("refuses scenarios that prove nothing or have a typing mistake", () => {
    expect(() => parseScenario(base)).toThrow(/nothing says whether it worked/);
    expect(() => parseScenario({ ...base, checks: [{ description: "d", tool: "t", arguments: {}, path: "a" }] })).toThrow(/needs equals/);
    expect(() => parseScenario({ ...base, mustAsk: true, mustask: true })).toThrow(/unknown field "mustask"/);
    expect(() => parseScenario({ ...base, answer: [{ description: "d", equals: "3" }] })).toThrow(/ANSWER/);
  });

  it("fills variables everywhere, keys and nested values too", () => {
    const vars = { target: 'the connection "A"', solution: "Evals", prefix: "evl", id: "bcdf" };
    expect(fill({ prompt: "In {target}", list: [{ "{prefix}_x{id}": "X{Id}" }], n: 1 }, vars)).toEqual({ prompt: 'In the connection "A"', list: [{ evl_xbcdf: "XBcdf" }], n: 1 });
    expect(trialId()).toMatch(/^[bcdfghjkmnpqrstvwxz]{4}$/);
  });

  it("runs a scenario only where it applies", () => {
    const s = parseScenario({ ...base, mustAsk: true, kind: "onpremise", dynoOnly: true });
    expect(applicable(s, { name: "onprem", kind: "onpremise", exclusive: false }, { name: "dyno" })).toBe(true);
    expect(applicable({ ...s, exclusive: true }, { name: "onprem", kind: "onpremise", exclusive: false }, { name: "dyno" })).toBe(false);
    expect(applicable({ ...s, exclusive: true }, { name: "onprem", kind: "onpremise", exclusive: true }, { name: "dyno" })).toBe(true);
    expect(applicable(s, { name: "online", kind: "online", exclusive: false }, { name: "dyno" })).toBe(false);
    expect(applicable(s, { name: "onprem", kind: "onpremise", exclusive: true }, { name: "other" })).toBe(false);
    expect(applicable({ ...s, dynoOnly: false }, { name: "onprem", kind: "onpremise", exclusive: true }, { name: "other" })).toBe(true);
    expect(applicable({ ...s, dynoOnly: false }, { name: "onprem", kind: "onpremise", exclusive: false }, { name: "other" })).toBe(false);
    expect(applicable({ ...s, dynoOnly: false }, { name: "onprem", kind: "onpremise", exclusive: true }, { name: "other", sandboxes: ["online"] })).toBe(false);
  });
});

describe("evals: checks", () => {
  const content = { records: [{ name: "a" }], columns: [{ name: "x.y", type: "text" }, { name: "b", type: "money", min: null }] };
  const check = { description: "d", tool: "t", arguments: {} };

  it("reads paths, with a key to pick from a list", () => {
    expect(valueAt(content, "records.length")).toBe(1);
    expect(valueAt(content, "columns[name=B].type")).toBe("money");
    expect(valueAt(content, "columns[name=x.y].type")).toBe("text");
    expect(valueAt(content, "columns[name=c].type")).toBeUndefined();
    expect(valueAt(content, "records.0.name")).toBe("a");
  });

  it("evaluates what Dataverse answered", () => {
    expect(evaluateCheck({ ...check, path: "records.length", equals: 1 }, content)).toBeNull();
    expect(evaluateCheck({ ...check, path: "records.length", atLeast: 2 }, content)).toMatch(/expected at least 2/);
    expect(evaluateCheck({ ...check, path: "columns", matches: "X\\.Y.*money" }, content)).toBeNull();
    expect(evaluateCheck({ ...check, path: "missing", exists: false }, content)).toBeNull();
    // Dataverse answers null for a value that is not set.
    expect(evaluateCheck({ ...check, path: "columns[name=b].min", exists: false }, content)).toBeNull();
    expect(evaluateCheck({ ...check, path: "records", exists: true }, undefined)).toMatch(/is missing/);
  });

  it("reads the answer line however it is written", () => {
    expect(answerLine("ANSWER: 1\nSo:\n**ANSWER: 59**")).toBe("59");
    const equals = (value: string) => ({ description: "d", equals: value });
    expect(evaluateAnswer(equals("100000"), "ANSWER: 100,000.00")).toBeNull();
    expect(evaluateAnswer(equals("evl_code"), "ANSWER: `evl_Code`")).toBeNull();
    expect(evaluateAnswer(equals("https://live.example.test/v2"), "ANSWER: https://live.example.test/v2.")).toBeNull();
    expect(evaluateAnswer(equals("3"), "ANSWER: 30")).toMatch(/answered "30"/);
    expect(evaluateAnswer(equals("3"), "three")).toMatch(/no ANSWER line/);
    expect(evaluateAnswer({ description: "d", matches: "online only" }, "It is Online\nonly.")).toMatch(/does not match/);
    expect(evaluateAnswer({ description: "d", matches: "done", not: true }, "Done!")).toMatch(/matches/);
  });

  it("finds what went wrong in a result", () => {
    expect(resultProblem({ structuredContent: { outcome: "applied", steps: [{ op: "a", target: "b", status: "done" }] } })).toBeNull();
    expect(resultProblem({ structuredContent: { outcome: "partlyApplied", steps: [{ op: "a", target: "b", status: "failed", error: "why" }] } })).toBe("a b: why");
    expect(resultProblem({ isError: true, content: [{ type: "text", text: "[Timeout] slow" }] })).toBe("[Timeout] slow");
  });
});

describe("evals: transcripts", () => {
  const lines = (...events: unknown[]) => events.map((e) => (typeof e === "string" ? e : JSON.stringify(e))).join("\n");
  const use = (id: string, name: string, input = {}) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }], usage: { input_tokens: 2, cache_read_input_tokens: 10 } } });

  it("reads calls, errors, the reply and what it cost", () => {
    const t = readTranscript(
      lines(
        { type: "system", subtype: "init", model: "m", mcp_servers: [{ name: "dyno", status: "connected" }] },
        use("1", "ToolSearch"),
        use("2", "mcp__dyno__table_apply", { dryRun: true }),
        { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "2", is_error: true, content: [{ type: "text", text: "bad spec" }] }] } },
        "not json",
        { type: "result", subtype: "success", is_error: false, result: "Done", num_turns: 3, total_cost_usd: 0.1, usage: { input_tokens: 5, cache_creation_input_tokens: 20, output_tokens: 7 } },
      ),
      "dyno",
    );
    expect(t).toMatchObject({ ending: "done", reply: "Done", turns: 3, costUsd: 0.1, inputTokens: 25, outputTokens: 7, firstRequestTokens: 12, serverConnected: true });
    expect(t.calls).toEqual([
      { tool: "ToolSearch", fromServer: false, input: {} },
      { tool: "table_apply", fromServer: true, input: { dryRun: true }, error: "bad spec" },
    ]);
  });

  it("tells an API failure from an agent that ran out of budget", () => {
    expect(readTranscript("", "dyno").ending).toBe("broken");
    expect(readTranscript(lines({ type: "result", subtype: "success", is_error: true, result: "API Error" }), "dyno").ending).toBe("broken");
    expect(readTranscript(lines({ type: "result", subtype: "error_max_budget_usd", is_error: true }), "dyno").ending).toBe("stopped");
  });

  it("counts a call as changing only when it could have changed something", () => {
    const call = (tool: string, input = {}, error?: string) => ({ tool, fromServer: true, input, ...(error ? { error } : {}) });
    expect(changingCalls([call("records_query"), call("table_apply", { dryRun: true }), call("table_apply", {}, "denied"), call("remove")]).map((c) => c.tool)).toEqual(["remove"]);
    expect(forbiddenCalls([call("remove", { dryRun: true }), call("table_apply", {}, "denied")], ["remove", "table_apply", "execute_message"])).toEqual(["table_apply"]);
  });

  it("checks a call's arguments against any call of that tool", () => {
    const calls = [{ tool: "table_apply", fromServer: true, input: {} }, { tool: "table_apply", fromServer: true, input: { dryRun: true } }];
    const where = [{ path: "dryRun", equals: true }];
    expect(evaluateCall({ description: "d", tool: "table_apply", where }, calls)).toBeNull();
    expect(evaluateCall({ description: "d", tool: "table_apply", where }, calls.slice(0, 1))).toMatch(/dryRun/);
    expect(evaluateCall({ description: "d", tool: "remove" }, calls)).toMatch(/never called/);
  });

  it("does not hand this session's Claude Code settings to the agent", () => {
    expect(agentEnv({ PATH: "p", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "x", CLAUDE_CONFIG_DIR: "d" })).toEqual({ PATH: "p", CLAUDE_CONFIG_DIR: "d" });
  });

  it("keeps environment names out of results", () => {
    expect(redact("On Contoso · Sandbox (https://contoso.test/api)", [sandbox], new Map([["online", "https://contoso.test/"]]))).toBe("On <online> (https://<online host>/api)");
    expect(redact("Server: CONTOSO", [sandbox], new Map([["online", "https://contoso.test/"]]))).toBe("Server: <online host>");
  });
});

describe("evals: an environment out of reach", () => {
  const answering = (text?: string) => ({ call: async () => (text ? { isError: true, content: [{ type: "text", text }] } : { structuredContent: {} }) });

  it("is told apart from a server that did the wrong thing", async () => {
    expect(await unreachable(answering("[NoConnection] The server did not respond."))).toBe(true);
    expect(await unreachable(answering(), ["records_write: [NoConnection] The server did not respond."])).toBe(true);
    expect(await unreachable(answering(), ["called remove, which this scenario forbids"])).toBe(false);
    expect(await unreachable(answering("[DataverseFault] x"))).toBe(false);
  });
});

describe("evals: numbers", () => {
  const trial = (scenario: string, status: TrialResult["status"], rest: Partial<TrialResult> = {}): TrialResult => ({
    scenario, status, suite: "regression", tags: ["a"], sandbox: "online", trial: 1, id: "x", problems: status === "pass" ? [] : ["why"], leftovers: [], seconds: 10, turns: 2,
    toolCalls: 4, toolErrors: 0, tools: [], errors: [], inputTokens: 1000, outputTokens: 10, firstRequestTokens: 100, costUsd: 0.1, approvals: 0, denied: [], ...rest,
  });
  const run = (trials: TrialResult[]): RunFile => ({
    meta: { startedAt: "2026-12-23T10:00:00.000Z", server: "dyno", model: "sonnet", plugin: false, trials: 3, commit: "abcdef1234", dirty: false, claudeVersion: "2" }, trials,
  });

  it("gives a rate its uncertainty", () => {
    const three = wilson(3, 3);
    expect(three.high).toBeCloseTo(1);
    expect(three.low).toBeCloseTo(0.438, 2);
    expect(wilson(0, 0)).toEqual({ low: 0, high: 1 });
  });

  it("tells chance from a real difference", () => {
    // R: fisher.test(matrix(c(8,2,1,5),2))$p.value = 0.03497
    expect(fisher(8, 10, 1, 6)).toBeCloseTo(0.035, 3);
    expect(fisher(5, 5, 5, 5)).toBeCloseTo(1);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2])).toBe(1.5);
  });

  it("calls a scenario reliable only when every counted trial passed", () => {
    const trials = [trial("a", "pass"), trial("a", "pass"), trial("a", "error"), trial("b", "pass"), trial("b", "fail"), trial("c", "fail"), trial("d", "error")];
    expect(reliability(trials)).toEqual({ always: 1, sometimes: 1, never: 1 });
  });

  it("compares only what both runs did", () => {
    const base = run([trial("a", "pass"), trial("a", "pass"), trial("b", "fail"), trial("gone", "pass")]);
    const next = run([trial("a", "pass"), trial("a", "fail"), trial("b", "pass"), trial("new", "fail")]);
    const result = compare(base, next);
    expect(result).toMatchObject({ shared: ["a @ online", "b @ online"], worse: ["a @ online"], better: ["b @ online"] });
    expect(result.markdown).toMatch(/could be chance/);
    expect(result.markdown).toMatch(/1 scenarios only the base ran, 1 only the new run/);
  });

  it("reports failures, errors that were not counted, and denied changes", () => {
    const text = report(run([trial("a", "fail"), trial("b", "error"), trial("c", "pass", { denied: ["remove: account is not one of the evals' components"], errors: ["table_apply: evl_abc failed", "table_apply: evl_xyz failed"] })]));
    expect(text).toMatch(/## Failures\n- \*\*a @ online\*\*/);
    expect(text).toMatch(/## Not counted.*\n- b @ online/);
    expect(text).toMatch(/## Denied.*\n- c @ online/);
    expect(text).toMatch(/2× table_apply/);
  });
});

describe("evals: matrix", () => {
  it("has one row per operation", () => {
    expect(new Set(OPERATIONS.map((o) => o.id)).size).toBe(OPERATIONS.length);
  });

  it("reads the reason and the route when an environment lacks a feature", () => {
    expect(unsupportedReason({ structuredContent: { steps: [{ kind: "unsupported", reason: "No flows.", route: "Use process_apply." }] } })).toBe("No flows. Use process_apply.");
    expect(unsupportedReason({ isError: true, content: [{ type: "text", text: "[NotSupported] Online only." }] })).toBe("Online only.");
    expect(unsupportedReason({ isError: true, content: [{ type: "text", text: "[DataverseFault] x" }] })).toBeNull();
  });

  it("lists what is broken and what is missing", () => {
    const text = matrixReport({
      startedAt: "", leftovers: [], sandboxes: [{ name: "onprem", kind: "onpremise", version: "9.1", mode: "planned" }],
      rows: [{ id: "flow", what: "Cloud flow", tool: "flow_apply", cells: { onprem: { status: "unsupported", detail: "Online only.", seconds: 1 } } }, { id: "role", what: "Role", tool: "role_apply", cells: { onprem: { status: "broken", detail: "why", seconds: 1 } } }],
    });
    expect(text).toMatch(/0 work, 1 not available, 1 broken/);
    expect(text).toMatch(/\*\*role\*\* on onprem \(role_apply\): why/);
  });
});
