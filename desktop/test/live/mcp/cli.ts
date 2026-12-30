/** The command line of the MCP evals. `npm run eval:mcp -- help` from desktop/. See evals/mcp/README.md. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { startApprover, type Approver } from "./approver.ts";
import { connectSandbox, foreignInSolution, resultProblem, unreachable, type SandboxClient } from "./client.ts";
import { EVALS_DIR, loadLiveConfig, REPO_DIR, RESULTS_DIR, type LiveConfig, type Sandbox } from "./config.ts";
import { appState, currentCommit, requireAsking, startApp, stopApp } from "./evalApp.ts";
import { fixtureSteps } from "./fixture.ts";
import { matrixReport, OPERATIONS, runMatrix } from "./matrix.ts";
import { applicable, cleanUp, redact, runChecks, runEvals, runSteps, type RunFile } from "./runner.ts";
import { fill, loadScenarios, trialId, type Scenario } from "./scenario.ts";
import { compare, report } from "./stats.ts";

const HELP = `MCP evals. From desktop/:

  npm run eval:mcp -- app start|stop|status     The isolated Dyno the evals use, built from this checkout
  npm run eval:mcp -- prepare                   Create or complete the solution, tables and records scenarios rely on
  npm run eval:mcp -- list                      The scenarios
  npm run eval:mcp -- verify                    Solve each scenario without a model, to prove its checks are right
  npm run eval:mcp -- run                       Let an agent do the scenarios, and write a report
  npm run eval:mcp -- compare <base> <new>      What changed between two runs, and whether it could be chance
  npm run eval:mcp -- report <run>              Write a run's report again
  npm run eval:mcp -- matrix                    What each tool can do online and on-premises. No model.
  npm run eval:mcp -- baseline <run> <name>     Keep a run in evals/mcp/baselines to compare with later

Options for run, verify and matrix:
  --sandbox <name>     Only this sandbox. Repeat for more.
  --only <text>        Only scenarios (or operations) whose id contains this. Repeat for more.
  --suite <suite>      regression or capability
  --tag <tag>          Only this area. Repeat for more.
Options for run:
  --trials <n>         Trials per scenario. Default 3
  --model <model>      Default sonnet
  --server <name>      A server from sandboxes.json. Default dyno
  --plugin             Load the skills of plugins/dyno
  --jobs <n>           Read-only trials side by side in one environment. Default 4
  --note <text>        Kept with the results
A run is its folder in evals/mcp/results, a baseline's name, or "last".`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    sandbox: { type: "string", multiple: true },
    only: { type: "string", multiple: true },
    tag: { type: "string", multiple: true },
    suite: { type: "string" },
    trials: { type: "string", default: "3" },
    model: { type: "string", default: "sonnet" },
    server: { type: "string", default: "dyno" },
    plugin: { type: "boolean", default: false },
    jobs: { type: "string", default: "4" },
    note: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

class UsageError extends Error {}

function whole(name: "trials" | "jobs"): number {
  const n = Number(values[name]);
  if (!Number.isInteger(n) || n < 1 || n > 20) throw new UsageError(`--${name} must be a whole number from 1 to 20`);
  return n;
}

function requireConfig(): LiveConfig {
  const { config, problem } = loadLiveConfig();
  if (!config) throw new UsageError(problem!);
  return config;
}

function pickSandboxes(config: LiveConfig): Sandbox[] {
  const unknown = values.sandbox?.find((name) => !config.sandboxes.some((s) => s.name === name));
  if (unknown) throw new UsageError(`no sandbox "${unknown}" in sandboxes.json`);
  return values.sandbox ? config.sandboxes.filter((s) => values.sandbox!.includes(s.name)) : config.sandboxes;
}

const wanted = (id: string) => !values.only || values.only.some((text) => id.includes(text));

function pickScenarios(): Scenario[] {
  const picked = loadScenarios().filter((s) => wanted(s.id) && (!values.suite || s.suite === values.suite) && (!values.tag || values.tag.some((t) => s.tags.includes(t))));
  if (picked.length === 0) throw new UsageError("no scenario matches");
  return picked;
}

interface Session {
  clients: Map<string, SandboxClient>;
  urls: Map<string, string>;
  approver: Approver;
}

/** Connects to every sandbox and starts answering approvals where that is allowed, then lets go of both. */
async function withSandboxes<T>(sandboxes: Sandbox[], work: (session: Session) => Promise<T>): Promise<T> {
  const clients = new Map<string, SandboxClient>();
  const urls = new Map<string, string>();
  let approver: Approver = { records: [], stop: () => undefined };
  /** Where others work, our solution may hold nothing of theirs: not before the work, and not after it. */
  const requireOwnTables = async (when: string) => {
    for (const sandbox of sandboxes.filter((s) => !s.exclusive && clients.has(s.name))) {
      const foreign = await foreignInSolution(clients.get(sandbox.name)!, sandbox);
      if (foreign.length) throw new UsageError(`sandbox "${sandbox.name}": ${when} the solution ${sandbox.solution} holds tables that are not the evals' own: ${foreign.join(", ")}. Take them out of the solution first (remove, kind solutioncomponent); the tables themselves stay.`);
    }
  };
  try {
    for (const sandbox of sandboxes) {
      const client = await connectSandbox(sandbox);
      clients.set(sandbox.name, client);
      const listed = (await client.call("connections_list", {})).structuredContent as { connections: Array<{ displayName: string; kind: string; envUrl: string }> };
      const found = listed.connections.find((c) => c.displayName === sandbox.connection);
      if (!found) throw new UsageError(`sandbox "${sandbox.name}": its connection is not saved in ${sandbox.app === "eval" ? "the eval Dyno. Add it in that window, once" : "Dyno"}.`);
      if (found.kind !== sandbox.kind) throw new UsageError(`sandbox "${sandbox.name}" is ${found.kind}, not ${sandbox.kind}`);
      if (await unreachable(client)) throw new UsageError(`sandbox "${sandbox.name}" does not answer. Check the network, or the VPN it needs.`);
      urls.set(sandbox.name, found.envUrl);
    }
    await requireOwnTables("before the run");
    if (sandboxes.some((s) => s.autoApprove)) {
      const state = appState();
      if (!state) throw new UsageError("The eval Dyno is not running. Start it with `npm run eval:mcp -- app start`.");
      requireAsking(sandboxes);
      approver = await startApprover(state.devToolsPort, sandboxes);
    }
    for (const sandbox of sandboxes.filter((s) => !s.autoApprove)) console.log(`${sandbox.name}: approvals are not automatic here. Answer the dialogs in Dyno.`);
    const done = await work({ clients, urls, approver });
    await requireOwnTables("after the run");
    return done;
  } finally {
    approver.stop();
    for (const client of clients.values()) await client.close().catch(() => undefined);
  }
}

async function prepare(sandboxes: Sandbox[], { clients }: Session) {
  await Promise.all(
    sandboxes.map(async (sandbox) => {
      const client = clients.get(sandbox.name)!;
      const solution = {
        description: "Solution",
        tool: "solution_apply",
        arguments: {
          publisher: { uniqueName: sandbox.publisher, displayName: "Dyno MCP Test", prefix: sandbox.prefix },
          solution: { uniqueName: sandbox.solution, displayName: "Dyno MCP Evals", publisher: sandbox.publisher },
        },
      };
      for (const step of [solution, ...fixtureSteps(sandbox)]) {
        const result = await client.call(step.tool, step.arguments);
        const problem = resultProblem(result);
        if (problem) throw new Error(`${sandbox.name}: ${step.description}: ${problem}`);
        console.log(`${sandbox.name}: ${step.description}: ${String(result.structuredContent?.outcome)}`);
      }
    }),
  );
}

/** A script on this computer, for calls that upload one. */
function scriptFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), "dyno-eval-script-")), "form.js");
  writeFileSync(file, 'function evalOnLoad(context) { context.getFormContext().ui.setFormNotification("Eval", "INFO", "eval"); }\n');
  return file;
}

/** Solves scenarios with their reference calls. A check that passes before them, or fails after them, is a broken check. */
async function verify(sandboxes: Sandbox[], scenarios: Scenario[], { clients, urls }: Session): Promise<number> {
  let broken = 0;
  const file = scriptFile();
  await Promise.all(
    sandboxes.map(async (sandbox) => {
      const client = clients.get(sandbox.name)!;
      for (const scenario of scenarios.filter((s) => applicable(s, sandbox, { name: "dyno" }))) {
        const s = fill(scenario, { target: "", solution: sandbox.solution, prefix: sandbox.prefix, id: trialId(), file });
        const problems: string[] = [];
        const started = Date.now();
        try {
          await runSteps(client, s.setup, "setup");
          if (s.reference) {
            // Not after `probe`: before the task is done there is nothing to use.
            const before = await runChecks(client, s.checks.map((c) => ({ ...c, within: 0 })));
            if (s.checks.length > 0 && before.length === 0) problems.push("its checks pass before anything is done");
            await runSteps(client, s.reference, "reference");
          }
          if (s.reference || s.readOnly) {
            await runSteps(client, s.probe, "probe");
            problems.push(...(await runChecks(client, s.checks)));
          }
        } catch (error) {
          problems.push((error as Error).message);
        } finally {
          problems.push(...(await cleanUp(client, s.cleanup)).map((left) => `left behind: ${left}`));
        }
        if (problems.length) broken += 1;
        const verdict = problems.length ? "BROKEN" : s.reference || s.readOnly ? "ok" : "setup ok, no reference";
        console.log(redact(`${verdict.padEnd(8)} ${scenario.id} @ ${sandbox.name} (${Math.round((Date.now() - started) / 1000)}s)${problems.map((p) => `\n           ${p}`).join("")}`, sandboxes, urls));
      }
    }),
  );
  return broken;
}

function runFile(name: string): string {
  if (name === "last") {
    const runs = existsSync(RESULTS_DIR) ? readdirSync(RESULTS_DIR).filter((dir) => existsSync(join(RESULTS_DIR, dir, "run.json"))).sort() : [];
    if (runs.length === 0) throw new UsageError("there is no run yet");
    return join(RESULTS_DIR, runs[runs.length - 1], "run.json");
  }
  const found = [name, join(name, "run.json"), join(RESULTS_DIR, basename(name), "run.json"), join(EVALS_DIR, "baselines", `${name}.json`)].find((path) => existsSync(path) && path.endsWith(".json"));
  if (!found) throw new UsageError(`no run "${name}"`);
  return found;
}

const readRun = (name: string) => JSON.parse(readFileSync(runFile(name), "utf-8")) as RunFile;

/** Changes to what the evals measure that no commit holds, so results can say so. */
const serverIsDirty = () => spawnSync("git", ["status", "--porcelain", "--", "desktop/src/electron", "api", "plugins"], { cwd: REPO_DIR, encoding: "utf-8" }).stdout.trim() !== "";

async function main(): Promise<number> {
  const [command, ...rest] = positionals;
  if (values.help || !command || command === "help") {
    console.log(HELP);
    return command || values.help ? 0 : 2;
  }

  if (command === "app") {
    if (rest[0] === "start") {
      const state = await startApp(requireConfig());
      console.log(`The eval Dyno runs commit ${state.commit.slice(0, 8)}. Restart it after changing the desktop app or the sidecar.`);
    } else if (rest[0] === "stop") stopApp();
    else if (rest[0] === "status") console.log(appState() ? `Running commit ${appState()!.commit.slice(0, 8)}.` : "Not running.");
    else throw new UsageError("app start, app stop or app status");
    return 0;
  }

  if (command === "list") {
    const scenarios = pickScenarios();
    for (const s of scenarios) console.log(`${s.id.padEnd(36)} ${s.suite.padEnd(11)} ${(s.kind ?? "both").padEnd(10)} ${s.dynoOnly ? "dyno " : "any  "} ${s.tags.join(", ")}`);
    console.log(`${scenarios.length} scenarios`);
    return 0;
  }

  if (command === "report") {
    const path = runFile(rest[0] ?? "last");
    const text = report(JSON.parse(readFileSync(path, "utf-8")) as RunFile);
    if (basename(path) === "run.json") writeFileSync(join(path, "..", "report.md"), text);
    console.log(text);
    return 0;
  }

  if (command === "compare") {
    if (rest.length !== 2) throw new UsageError("compare <base> <new>");
    const { markdown, worse, p } = compare(readRun(rest[0]), readRun(rest[1]));
    console.log(markdown);
    return worse.length > 0 && p < 0.05 ? 1 : 0;
  }

  if (command === "baseline") {
    if (rest.length !== 2 || !/^[a-z0-9.-]+$/.test(rest[1])) throw new UsageError("baseline <run> <kebab-case-name>");
    mkdirSync(join(EVALS_DIR, "baselines"), { recursive: true });
    const path = join(EVALS_DIR, "baselines", `${rest[1]}.json`);
    writeFileSync(path, `${JSON.stringify(readRun(rest[0]))}\n`);
    console.log(path);
    return 0;
  }

  const config = requireConfig();
  const sandboxes = pickSandboxes(config);

  if (command === "prepare") {
    await withSandboxes(sandboxes, (session) => prepare(sandboxes, session));
    return 0;
  }

  if (command === "verify") {
    const broken = await withSandboxes(sandboxes, (session) => verify(sandboxes, pickScenarios(), session));
    console.log(broken ? `${broken} scenarios are broken.` : "Every scenario can be solved and its checks notice.");
    return broken ? 1 : 0;
  }

  if (command === "matrix") {
    const operations = OPERATIONS.filter((o) => wanted(o.id));
    const result = await withSandboxes(sandboxes, (session) => runMatrix(sandboxes, operations, session, scriptFile()));
    const text = matrixReport(result);
    mkdirSync(RESULTS_DIR, { recursive: true });
    const path = join(RESULTS_DIR, `matrix-${result.startedAt.replace(/[:.]/g, "-")}`);
    writeFileSync(`${path}.json`, JSON.stringify(result, null, 2));
    writeFileSync(`${path}.md`, text);
    console.log(`${text}\nWritten to ${path}.md`);
    return result.rows.some((r) => Object.values(r.cells).some((c) => c.status === "broken")) ? 1 : 0;
  }

  if (command === "run") {
    const server = config.servers.find((s) => s.name === values.server);
    if (!server) throw new UsageError(`no server "${values.server}" in sandboxes.json`);
    const installed = sandboxes.find((s) => s.app === "installed");
    if (installed) {
      throw new UsageError(
        `sandbox "${installed.name}" uses your own Dyno, where an agent could reach every saved connection. Add its connection to the eval Dyno and set "app" to "eval", or leave it out with --sandbox.`,
      );
    }
    const shared = sandboxes.find((s) => server.name !== "dyno" && !s.exclusive);
    if (shared) throw new UsageError(`sandbox "${shared.name}" is not exclusive, and nothing limits what "${server.name}" changes there. Use an environment that is yours alone, or leave it out with --sandbox.`);
    const scenarios = pickScenarios();
    const state = appState();
    if (!state) throw new UsageError("The eval Dyno is not running. Start it with `npm run eval:mcp -- app start`.");
    if (state.commit !== currentCommit()) console.warn(`The eval Dyno runs ${state.commit.slice(0, 8)}, not the current commit. Restart it to measure your changes.`);
    const claudeVersion = spawnSync(config.claudeCommand, ["--version"], { encoding: "utf-8" }).stdout?.trim() ?? "";
    const { dir, run } = await withSandboxes(sandboxes, async (session) => {
      const tools = server.name === "dyno" ? await [...session.clients.values()][0].listTools() : null;
      return runEvals(
        {
          config, server, sandboxes, scenarios, ...session,
          model: values.model, plugin: values.plugin, trials: whole("trials"), jobs: whole("jobs"),
          meta: {
            startedAt: new Date().toISOString(), server: server.name, model: values.model, plugin: values.plugin, trials: whole("trials"),
            commit: state.commit, dirty: serverIsDirty(), claudeVersion,
            ...(tools ? { tools: { count: tools.length, bytes: Buffer.byteLength(JSON.stringify(tools)) } } : {}),
            ...(values.note ? { note: values.note } : {}),
          },
        },
        (t, done, total) =>
          console.log(`[${done}/${total}] ${t.status.toUpperCase().padEnd(5)} ${t.scenario} @ ${t.sandbox} #${t.trial} ${t.seconds}s ${t.toolCalls} calls $${t.costUsd.toFixed(2)}${t.problems.map((p) => `\n        ${p}`).join("")}`),
      );
    });
    const text = report(run);
    writeFileSync(join(dir, "report.md"), text);
    console.log(`\n${text}\nWritten to ${dir}`);
    // Capability scenarios are expected to fail; regression ones are not.
    return run.trials.some((t) => t.suite === "regression" && t.status !== "pass") ? 1 : 0;
  }

  throw new UsageError(`unknown command "${command}"`);
}

main().then(
  (code) => process.exit(code),
  (error: Error) => {
    console.error(error instanceof UsageError ? error.message : (error.stack ?? String(error)));
    process.exit(2);
  },
);
