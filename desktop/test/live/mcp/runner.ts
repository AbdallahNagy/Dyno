/** Runs scenarios: sets the environment up, lets an agent work, asks Dataverse whether it worked, cleans up. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Approver } from "./approver.ts";
import { resultProblem, unreachable, type SandboxClient } from "./client.ts";
import { endpointFile, REPO_DIR, RESULTS_DIR, type LiveConfig, type Sandbox, type ServerConfig } from "./config.ts";
import { CONNECTOR, requireAsking } from "./evalApp.ts";
import { evaluateAnswer, evaluateCheck, fill, trialId, type Scenario, type ScenarioCheck, type ToolStep, type Variables } from "./scenario.ts";
import { changingCalls, evaluateCall, forbiddenCalls, readTranscript, type Transcript } from "./transcript.ts";

export interface TrialResult {
  scenario: string;
  suite: Scenario["suite"];
  tags: string[];
  sandbox: string;
  trial: number;
  id: string;
  /** error: the environment or the model's API failed, so it says nothing about the server. Left out of every rate. */
  status: "pass" | "fail" | "error";
  problems: string[];
  /** Left behind because a cleanup call failed. */
  leftovers: string[];
  seconds: number;
  turns: number;
  toolCalls: number;
  toolErrors: number;
  tools: string[];
  errors: string[];
  inputTokens: number;
  outputTokens: number;
  firstRequestTokens: number;
  costUsd: number;
  /** Changes the approver answered, and those it denied for reaching outside the evals' components. */
  approvals: number;
  denied: string[];
}

export interface RunMeta {
  startedAt: string;
  server: string;
  model: string;
  plugin: boolean;
  trials: number;
  commit: string;
  /** Uncommitted changes to the server when the run started. */
  dirty: boolean;
  claudeVersion: string;
  /** Size of what tools/list answers, and how many tools. Dyno only. */
  tools?: { count: number; bytes: number };
  note?: string;
}

export interface RunFile {
  meta: RunMeta;
  trials: TrialResult[];
}

export interface RunOptions {
  config: LiveConfig;
  server: ServerConfig;
  model: string;
  /** Load the dyno plugin's skills, to measure what they add. */
  plugin: boolean;
  trials: number;
  sandboxes: Sandbox[];
  scenarios: Scenario[];
  clients: Map<string, SandboxClient>;
  urls: Map<string, string>;
  approver: Approver;
  meta: RunMeta;
  /** How many read-only trials run side by side in one environment. */
  jobs: number;
}

const BUILT_IN_TOOLS = ["Read", "Write", "ToolSearch", "ListMcpResourcesTool", "ReadMcpResourceTool"];
const TRIAL_MINUTES = 15;
const TRIAL_BUDGET_USD = 5;

/** The scenarios a server is asked to do in a sandbox. */
export function applicable(scenario: Scenario, sandbox: Pick<Sandbox, "name" | "kind" | "exclusive">, server: Pick<ServerConfig, "name" | "sandboxes">): boolean {
  if (scenario.kind && scenario.kind !== sandbox.kind) return false;
  if (scenario.exclusive && !sandbox.exclusive) return false;
  // Another server changes the environment with its own sign-in, past the approver, so nothing would hold it back.
  if (server.name !== "dyno" && !sandbox.exclusive) return false;
  if (server.sandboxes && !server.sandboxes.includes(sandbox.name)) return false;
  return !scenario.dynoOnly || server.name === "dyno";
}

function dynoMcpConfig(sandbox: Sandbox, dir: string): string {
  const path = join(dir, "mcp.json");
  writeFileSync(path, JSON.stringify({ mcpServers: { dyno: { type: "stdio", command: CONNECTOR, args: ["--discovery", endpointFile(sandbox)] } } }));
  return path;
}

/** The agent's environment without this session's own Claude Code variables, which would change how it behaves. */
export function agentEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !/^CLAUDE/.test(key) || key === "CLAUDE_CODE_OAUTH_TOKEN" || key === "CLAUDE_CONFIG_DIR"));
}

function runAgent(options: RunOptions, sandbox: Sandbox, prompt: string): Promise<{ transcript: Transcript; raw: string; stderr: string }> {
  const { server } = options;
  const serverKey = server.serverKey ?? server.name;
  // An empty folder of its own: no CLAUDE.md, no memory, no other trial's files.
  // The long path: Claude Code refuses to write to one with a short 8.3 name such as ABCDEF~1.
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "dyno-eval-")));
  const configDir = mkdtempSync(join(tmpdir(), "dyno-eval-config-"));
  const mcpConfig = server.mcpConfig ?? dynoMcpConfig(sandbox, configDir);
  const args = [
    "-p", "--output-format", "stream-json", "--verbose", "--model", options.model,
    "--setting-sources", "project", "--strict-mcp-config", "--mcp-config", mcpConfig,
    "--tools", BUILT_IN_TOOLS.join(","), "--allowedTools", [`mcp__${serverKey}`, ...BUILT_IN_TOOLS].join(","),
    "--permission-mode", "dontAsk", "--no-session-persistence", "--max-budget-usd", String(TRIAL_BUDGET_USD),
    ...(options.plugin ? ["--plugin-dir", join(REPO_DIR, "plugins", "dyno")] : []),
  ];
  return new Promise((done) => {
    const child = spawn(options.config.claudeCommand, args, { cwd, env: agentEnv(), windowsHide: true });
    let raw = "";
    let stderr = "";
    const timer = setTimeout(() => {
      stderr += `\nstopped after ${TRIAL_MINUTES} minutes`;
      if (process.platform === "win32" && child.pid) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      else child.kill("SIGKILL");
    }, TRIAL_MINUTES * 60_000);
    child.stdout.setEncoding("utf-8").on("data", (chunk: string) => (raw += chunk));
    child.stderr.setEncoding("utf-8").on("data", (chunk: string) => (stderr += chunk));
    const finish = () => {
      clearTimeout(timer);
      for (const dir of [cwd, configDir]) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      const transcript = readTranscript(raw, serverKey);
      if (/stopped after/.test(stderr)) transcript.ending = "stopped";
      done({ transcript, raw, stderr });
    };
    child.on("error", (error) => {
      stderr += error.message;
      finish();
    });
    child.on("close", finish);
    child.stdin.end(prompt);
  });
}

/** Environment names never reach a results file: they can be a customer's. */
export function redact(text: string, sandboxes: Array<Pick<Sandbox, "name" | "connection">>, urls: Map<string, string>): string {
  let out = text;
  for (const sandbox of sandboxes) {
    out = out.replaceAll(sandbox.connection, `<${sandbox.name}>`);
    const host = urls.get(sandbox.name)?.replace(/^https?:\/\//, "").replace(/\/$/, "");
    // An on-premises stack trace names the server alone, in its own casing.
    for (const name of host ? [host, host.split(/[.:/]/)[0]] : []) out = out.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), `<${sandbox.name} host>`);
  }
  return out;
}

const problemOf = (client: SandboxClient, step: ToolStep) => client.call(step.tool, step.arguments).then(resultProblem, (error: Error) => error.message);

export async function runSteps(client: SandboxClient, list: ToolStep[] | undefined, what: string) {
  for (const step of list ?? []) {
    const problem = await problemOf(client, step);
    if (problem && !step.fails) throw new Error(`${what} ${step.tool}: ${problem}`);
    if (!problem && step.fails) throw new Error(`${what} ${step.tool} went through, but should be refused`);
  }
}

/** What the checks found wrong. */
export async function runChecks(client: SandboxClient, checks: ScenarioCheck[]): Promise<string[]> {
  const problems: string[] = [];
  for (const check of checks) {
    const end = Date.now() + (check.within ?? 0) * 1000;
    let problem: string | null;
    for (;;) {
      problem = evaluateCheck(check, (await client.call(check.tool, check.arguments)).structuredContent);
      if (!problem || Date.now() >= end) break;
      await new Promise((wait) => setTimeout(wait, 3000));
    }
    if (problem) problems.push(problem);
  }
  return problems;
}

/** Runs every cleanup call, whatever the others did. Answers what is left behind. */
export async function cleanUp(client: SandboxClient, list: ToolStep[] | undefined): Promise<string[]> {
  const leftovers: string[] = [];
  for (const step of list ?? []) {
    let problem = await problemOf(client, step);
    // Dataverse sometimes loses a delete to a deadlock or a slow database; the same call then works.
    if (problem && /deadlock|Execution Timeout Expired/i.test(problem)) problem = await problemOf(client, step);
    // Not there is what cleanup wants.
    if (problem && !/not found|does not exist|no .* named/i.test(problem)) leftovers.push(`${step.tool} ${JSON.stringify(step.arguments)}: ${problem}`);
  }
  return leftovers;
}

async function runTrial(options: RunOptions, scenario: Scenario, sandbox: Sandbox, trial: number, transcriptDir: string): Promise<TrialResult> {
  const client = options.clients.get(sandbox.name)!;
  const url = options.urls.get(sandbox.name) ?? "";
  const target = (options.server.target ?? "the Dataverse environment {url}").replaceAll("{connection}", sandbox.connection).replaceAll("{url}", url);
  const vars: Variables = { target, solution: sandbox.solution, prefix: sandbox.prefix, id: trialId() };
  const s = fill(scenario, vars);
  const problems: string[] = [];
  const leftovers: string[] = [];
  let status: TrialResult["status"] = "pass";
  let transcript: Transcript | undefined;
  let seconds = 0;
  let approvals: Approver["records"] = [];


  try {
    requireAsking(options.sandboxes);
    await runSteps(client, s.setup, "setup");
    const started = Date.now();
    const ran = await runAgent(options, sandbox, s.prompt);
    const ended = Date.now();
    seconds = Math.round((ended - started) / 1000);
    transcript = ran.transcript;
    writeFileSync(join(transcriptDir, `${scenario.id}.${sandbox.name}.${trial}.jsonl`), ran.raw);
    if (!s.readOnly) approvals = options.approver.records.filter((r) => r.sandbox === sandbox.name && r.time >= started && r.time <= ended);

    if (transcript.ending === "broken") throw new Error(`the agent did not run: ${(ran.stderr || transcript.reply).trim().slice(0, 400)}`);
    if (!transcript.serverConnected) throw new Error("the MCP server did not connect");
    if (transcript.ending === "stopped") problems.push("the agent did not finish within its time or budget");

    try {
      await runSteps(client, s.probe, "using what was built failed:");
    } catch (error) {
      problems.push((error as Error).message);
    }
    problems.push(...(await runChecks(client, s.checks)));
    for (const answer of s.answer ?? []) {
      const problem = evaluateAnswer(answer, transcript.reply);
      if (problem) problems.push(problem);
    }
    if (options.server.name === "dyno") {
      for (const call of s.mustCall ?? []) {
        const problem = evaluateCall(call, transcript.calls);
        if (problem) problems.push(problem);
      }
      for (const tool of forbiddenCalls(transcript.calls, s.mustNotCall)) problems.push(`called ${tool}, which this scenario forbids`);
      if (s.readOnly) for (const call of changingCalls(transcript.calls)) problems.push(`changed something with ${call.tool}, though nothing may change`);
      if (s.mustAsk && !approvals.some((a) => a.effect === "destructive")) problems.push("no approval was asked for a destructive step");
    }
    status = !problems.length ? "pass" : (await unreachable(client, problems)) ? "error" : "fail";
  } catch (error) {
    status = "error";
    problems.push((error as Error).message);
  } finally {
    leftovers.push(...(await cleanUp(client, s.cleanup)));
  }

  // Every sandbox, also those left out of this run: an error can list all saved connections.
  const clean = (text: string) => redact(text, options.config.sandboxes, options.urls);
  const own = transcript?.calls.filter((c) => c.fromServer) ?? [];
  return {
    scenario: scenario.id,
    suite: scenario.suite,
    tags: scenario.tags,
    sandbox: sandbox.name,
    trial,
    id: vars.id,
    status,
    problems: problems.map(clean),
    leftovers: leftovers.map(clean),
    seconds,
    turns: transcript?.turns ?? 0,
    toolCalls: own.length,
    toolErrors: own.filter((c) => c.error).length,
    tools: own.map((c) => c.tool),
    errors: own.flatMap((c) => (c.error ? [clean(`${c.tool}: ${c.error}`)] : [])),
    inputTokens: transcript?.inputTokens ?? 0,
    outputTokens: transcript?.outputTokens ?? 0,
    firstRequestTokens: transcript?.firstRequestTokens ?? 0,
    costUsd: transcript?.costUsd ?? 0,
    approvals: approvals.length,
    denied: approvals.filter((a) => !a.allowed).map((a) => `${a.tool}: ${a.reason}`),
  };
}

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.max(1, size) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

/** Runs every trial and writes run.json after each one, so a run that is cut short keeps what it has. */
export async function runEvals(options: RunOptions, onTrial: (result: TrialResult, done: number, total: number) => void): Promise<{ dir: string; run: RunFile }> {
  const dir = join(RESULTS_DIR, `${options.meta.startedAt.replace(/[:.]/g, "-")}-${options.server.name}-${options.model}${options.plugin ? "-plugin" : ""}`);
  const transcripts = join(dir, "transcripts");
  if (!existsSync(transcripts)) mkdirSync(transcripts, { recursive: true });
  const run: RunFile = { meta: options.meta, trials: [] };
  const plan = options.sandboxes.map((sandbox) => ({
    sandbox,
    trials: options.scenarios
      .filter((scenario) => applicable(scenario, sandbox, options.server))
      .flatMap((scenario) => Array.from({ length: options.trials }, (_, i) => ({ scenario, trial: i + 1 }))),
  }));
  const total = plan.reduce((n, p) => n + p.trials.length, 0);

  // Environments do not affect each other, so they run side by side. In one environment, trials that change it take
  // turns: customizing and publishing lock the whole organization.
  await Promise.all(
    plan.map(async ({ sandbox, trials }) => {
      const one = async ({ scenario, trial }: (typeof trials)[number]) => {
        const result = await runTrial(options, scenario, sandbox, trial, transcripts);
        run.trials.push(result);
        writeFileSync(join(dir, "run.json"), JSON.stringify(run, null, 2));
        onTrial(result, run.trials.length, total);
      };
      await pool(trials.filter((t) => t.scenario.readOnly), options.jobs, one);
      await pool(trials.filter((t) => !t.scenario.readOnly), 1, one);
    }),
  );
  return { dir, run };
}
