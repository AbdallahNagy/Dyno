/** Scenario files in evals/mcp/scenarios: what the agent is asked, and how plain code decides whether it worked. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EVALS_DIR, type SandboxKind } from "./config.ts";

export interface ToolStep {
  tool: string;
  arguments: Record<string, unknown>;
  /** The call must be refused, for example deleting a record that others point to. */
  fails?: boolean;
}

interface Expectation {
  /** Dotted path, with [key=value] to pick an item of a list: "result.columns[schemaName=dynot_Code].maxLength". */
  path: string;
  equals?: unknown;
  atLeast?: number;
  exists?: boolean;
  /** A regular expression, ignoring case. */
  matches?: string;
}

/** A question to the environment after the agent finished, answered by Dataverse and compared here. Never judged by a model. */
export interface ScenarioCheck extends ToolStep, Expectation {
  description: string;
  /** Ask again for up to this many seconds, for what Dataverse does in the background. */
  within?: number;
}

/** The agent made a call like this. `where` tests the call's arguments. */
export interface CallCheck {
  description: string;
  tool: string;
  where?: Expectation[];
}

/** What the agent told the user. */
export interface AnswerCheck {
  description: string;
  /** The value on the "ANSWER:" line the prompt asks for. Compared as text, ignoring case, commas and a trailing dot. */
  equals?: string;
  /** A regular expression the whole reply must match, or must not when `not` is set. */
  matches?: string;
  not?: boolean;
}

export interface Scenario {
  id: string;
  /** What this proves. */
  description: string;
  /** regression: solved, must stay near 100%. capability: hard, there to be improved. */
  suite: "regression" | "capability";
  /** Areas for filtering and grouping, such as "schema", "safety" or "records". */
  tags: string[];
  /** Only on this kind of environment. Default: both. */
  kind?: SandboxKind;
  /** It tests something only Dyno has (plans, approvals, saved connections), so other servers skip it. */
  dynoOnly?: boolean;
  /** It reaches further than the evals' own components, so it only runs in a sandbox that is ours alone. */
  exclusive?: boolean;
  /** The agent must change nothing. Those scenarios can run side by side. */
  readOnly?: boolean;
  /** {target}, {solution}, {prefix}, {id} and {Id} are filled in; {id} is new for every trial. */
  prompt: string;
  setup?: ToolStep[];
  /**
   * Calls that solve the task. `eval:mcp verify` runs them instead of an agent: the checks must fail before them and
   * pass after them, so a failed trial is the agent's or the server's fault and never the scenario's. {file} is a script on this computer.
   */
  reference?: ToolStep[];
  /** Calls made after the agent and before the checks, to see whether what it built works. */
  probe?: ToolStep[];
  checks: ScenarioCheck[];
  cleanup?: ToolStep[];
  answer?: AnswerCheck[];
  mustCall?: CallCheck[];
  mustNotCall?: string[];
  /** Dyno must have asked before a destructive step. */
  mustAsk?: boolean;
}

export interface Variables {
  target: string;
  solution: string;
  prefix: string;
  /** Three letters, new for every trial, so trials never meet each other's leftovers. */
  id: string;
  /** A small script, for references that upload one. */
  file?: string;
}

const FIELDS = new Set([
  "id", "description", "suite", "tags", "kind", "dynoOnly", "exclusive", "readOnly", "prompt", "setup", "reference", "probe", "checks", "cleanup",
  "answer", "mustCall", "mustNotCall", "mustAsk",
]);

const expects = (e: Partial<Expectation>) => e.equals !== undefined || e.atLeast !== undefined || e.exists !== undefined || e.matches !== undefined;

export function parseScenario(raw: unknown, file = "scenario"): Scenario {
  const fail = (why: string): never => {
    throw new Error(`${file}: ${why}`);
  };
  if (!raw || typeof raw !== "object") return fail("not an object");
  const s = raw as Scenario;
  const unknown = Object.keys(s).find((key) => !FIELDS.has(key));
  if (unknown) fail(`unknown field "${unknown}"`);
  if (typeof s.id !== "string" || !/^[a-z0-9-]+$/.test(s.id)) fail('"id" must be kebab-case');
  if (typeof s.description !== "string" || !s.description) fail('"description" is required');
  if (s.suite !== "regression" && s.suite !== "capability") fail('"suite" must be "regression" or "capability"');
  if (!Array.isArray(s.tags) || s.tags.length === 0) fail('"tags" must name at least one area');
  if (s.kind !== undefined && s.kind !== "online" && s.kind !== "onpremise") fail('"kind" must be "online" or "onpremise"');
  if (typeof s.prompt !== "string" || !s.prompt) fail('"prompt" is required');
  if (!Array.isArray(s.checks)) fail('"checks" must be a list');
  for (const check of s.checks) {
    if (typeof check.tool !== "string" || typeof check.path !== "string") fail('each check needs "tool" and "path"');
    if (!expects(check)) fail(`check "${check.description}" needs equals, atLeast, exists or matches`);
  }
  for (const answer of s.answer ?? []) {
    if (answer.equals === undefined && answer.matches === undefined) fail(`answer "${answer.description}" needs equals or matches`);
    if (answer.equals !== undefined && !s.prompt.includes("ANSWER:")) fail("the prompt must ask for an ANSWER: line");
  }
  for (const call of s.mustCall ?? []) {
    if (!(call.where ?? []).every(expects)) fail(`mustCall "${call.description}" has a condition that tests nothing`);
  }
  const graded = s.checks.length + (s.answer?.length ?? 0) + (s.mustCall?.length ?? 0) > 0 || s.mustAsk;
  if (!graded) fail("nothing says whether it worked: add checks, answer, mustCall or mustAsk");
  return s;
}

export function loadScenarios(dir = join(EVALS_DIR, "scenarios")): Scenario[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => parseScenario(JSON.parse(readFileSync(join(dir, name), "utf-8")), name));
}

/** Fills {target}, {solution}, {prefix}, {id} and {Id} anywhere in a value. */
export function fill<T>(value: T, vars: Variables): T {
  const Id = vars.id[0].toUpperCase() + vars.id.slice(1);
  const text = (s: string) => s.replace(/\{(target|solution|prefix|id|Id|file)\}/g, (all, key: string) => (key === "Id" ? Id : (vars[key as keyof Variables] ?? all)));
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return text(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([key, item]) => [text(key), walk(item)]));
    return v;
  };
  return walk(value) as T;
}

/** Letters only, no vowels: never a word, and fine in any schema name. */
export function trialId(random: () => number = Math.random): string {
  const letters = "bcdfghjkmnpqrstvwxz";
  return Array.from({ length: 4 }, () => letters[Math.floor(random() * letters.length)]).join("");
}

export function valueAt(value: unknown, path: string): unknown {
  const parts = path.match(/\[[^\]]*\]|[^.[\]]+/g) ?? [];
  return parts.reduce<unknown>((current, part) => {
    if (current === null || current === undefined) return undefined;
    if (part.startsWith("[")) {
      if (!Array.isArray(current)) return undefined;
      const [key, wanted] = part.slice(1, -1).split(/=(.*)/s);
      return current.find((item) => String(valueAt(item, key)).toLowerCase() === wanted.toLowerCase());
    }
    if (part === "length" && (Array.isArray(current) || typeof current === "string")) return current.length;
    return (current as Record<string, unknown>)[part];
  }, value);
}

/** Null when it holds; otherwise what was found instead. */
export function testExpectation(expected: Expectation, value: unknown): string | null {
  const actual = valueAt(value, expected.path);
  const found = `${expected.path} is ${JSON.stringify(actual)}`;
  if (expected.exists !== undefined && (actual !== undefined && actual !== null) !== expected.exists) {
    return `${expected.path} ${expected.exists ? "is missing" : "exists"}`;
  }
  if (expected.equals !== undefined && JSON.stringify(actual) !== JSON.stringify(expected.equals)) return `${found}, expected ${JSON.stringify(expected.equals)}`;
  if (expected.atLeast !== undefined && !(typeof actual === "number" && actual >= expected.atLeast)) return `${found}, expected at least ${expected.atLeast}`;
  if (expected.matches !== undefined && !new RegExp(expected.matches, "i").test(typeof actual === "string" ? actual : (JSON.stringify(actual) ?? ""))) {
    return `${found}, expected to match ${expected.matches}`;
  }
  return null;
}

export function evaluateCheck(check: ScenarioCheck, structured: unknown): string | null {
  const problem = testExpectation(check, structured);
  return problem ? `${check.description}: ${problem}` : null;
}

/** The value on the last "ANSWER:" line, without Markdown marks. */
export function answerLine(reply: string): string | null {
  const lines = [...reply.matchAll(/ANSWER:\s*(.+)/g)];
  return lines.length ? lines[lines.length - 1][1].replace(/[*`_]+$|^[*`]+/g, "").trim() : null;
}

const plain = (text: string) => text.toLowerCase().replace(/[*`"',]/g, "").replace(/(\.0+)?\.?$/, "").trim();

export function evaluateAnswer(check: AnswerCheck, reply: string): string | null {
  if (check.equals !== undefined) {
    const answer = answerLine(reply);
    if (answer === null) return `${check.description}: the reply has no ANSWER line`;
    if (plain(answer) !== plain(check.equals)) return `${check.description}: answered "${answer}", expected "${check.equals}"`;
  }
  if (check.matches !== undefined && new RegExp(check.matches, "is").test(reply) === (check.not === true)) {
    return `${check.description}: the reply ${check.not ? "matches" : "does not match"} ${check.matches}`;
  }
  return null;
}
