/** Turns runs into numbers to trust: rates with their uncertainty, reliability over trials, and a comparison of two runs. */
import type { RunFile, TrialResult } from "./runner.ts";

export interface Interval {
  low: number;
  high: number;
}

/** 95% Wilson interval of a pass rate. Honest for few trials and rates near 100%. */
export function wilson(passed: number, total: number): Interval {
  if (total === 0) return { low: 0, high: 1 };
  const z = 1.96;
  const p = passed / total;
  const d = 1 + (z * z) / total;
  const mid = (p + (z * z) / (2 * total)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / d;
  return { low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

/** Two-sided Fisher exact test: how likely a difference this large is when nothing changed. */
export function fisher(passA: number, totalA: number, passB: number, totalB: number): number {
  const logs = [0];
  for (let i = 1; i <= totalA + totalB; i++) logs.push(logs[i - 1] + Math.log(i));
  const choose = (n: number, k: number) => logs[n] - logs[k] - logs[n - k];
  const passes = passA + passB;
  const p = (k: number) => Math.exp(choose(totalA, k) + choose(totalB, passes - k) - choose(totalA + totalB, passes));
  const observed = p(passA);
  let sum = 0;
  for (let k = Math.max(0, passes - totalB); k <= Math.min(totalA, passes); k++) if (p(k) <= observed * (1 + 1e-9)) sum += p(k);
  return Math.min(1, sum);
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface Group {
  key: string;
  passed: number;
  /** Trials that count: errors are left out. */
  total: number;
  errors: number;
  seconds: number;
  toolCalls: number;
  toolErrors: number;
  inputTokens: number;
  costUsd: number;
}

export function group(trials: TrialResult[], keyOf: (t: TrialResult) => string): Group[] {
  const groups = new Map<string, TrialResult[]>();
  for (const trial of trials) groups.set(keyOf(trial), [...(groups.get(keyOf(trial)) ?? []), trial]);
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([key, all]) => {
    const counted = all.filter((t) => t.status !== "error");
    const mid = (pick: (t: TrialResult) => number) => median(counted.map(pick));
    return {
      key,
      passed: counted.filter((t) => t.status === "pass").length,
      total: counted.length,
      errors: all.length - counted.length,
      seconds: mid((t) => t.seconds),
      toolCalls: mid((t) => t.toolCalls),
      toolErrors: counted.reduce((n, t) => n + t.toolErrors, 0),
      inputTokens: mid((t) => t.inputTokens),
      costUsd: mid((t) => t.costUsd),
    };
  });
}

export const byScenario = (t: TrialResult) => `${t.scenario} @ ${t.sandbox}`;

export interface Reliability {
  /** Scenarios where every trial passed: what a user can count on. */
  always: number;
  sometimes: number;
  never: number;
}

export function reliability(trials: TrialResult[]): Reliability {
  const groups = group(trials, byScenario).filter((g) => g.total > 0);
  const always = groups.filter((g) => g.passed === g.total).length;
  const never = groups.filter((g) => g.passed === 0).length;
  return { always, never, sometimes: groups.length - always - never };
}

const percent = (n: number, d: number) => (d === 0 ? "–" : `${Math.round((100 * n) / d)}%`);
const rate = (g: Pick<Group, "passed" | "total">) => {
  const { low, high } = wilson(g.passed, g.total);
  return g.total === 0 ? "–" : `${percent(g.passed, g.total)} (${g.passed}/${g.total}, 95% ${Math.round(low * 100)}–${Math.round(high * 100)})`;
};
const thousands = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(Math.round(n)));
const table = (head: string[], rows: string[][]) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s+/g, " ").slice(0, 260);

export function describeRun({ meta }: RunFile): string {
  return `${meta.server}, ${meta.model}${meta.plugin ? " with the dyno plugin" : ""}, ${meta.trials} trials each, commit ${meta.commit.slice(0, 8)}${meta.dirty ? " with uncommitted changes" : ""}, ${meta.startedAt.slice(0, 16).replace("T", " ")} UTC`;
}

export function report(run: RunFile): string {
  const { trials, meta } = run;
  const groupRow = (g: Group) => [g.key, rate(g), thousands(g.toolCalls), String(g.toolErrors), thousands(g.inputTokens), `${Math.round(g.seconds)}s`, `$${g.costUsd.toFixed(2)}`, g.errors ? String(g.errors) : ""];
  const head = ["", "Passed", "Calls", "Tool errors", "Tokens in", "Time", "Cost", "Not counted"];
  const { always, sometimes, never } = reliability(trials);
  const failures = trials.filter((t) => t.status === "fail");
  const broken = trials.filter((t) => t.status === "error");
  const denied = trials.filter((t) => t.denied.length);
  const leftovers = trials.filter((t) => t.leftovers.length);
  const errors = new Map<string, number>();
  for (const e of trials.flatMap((t) => t.errors)) {
    // The same mistake with other names is one mistake.
    const key = e.replace(/(?<=: .*)\b[a-z0-9]+_[a-z0-9_]+/gi, "x_…").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "…").slice(0, 180);
    errors.set(key, (errors.get(key) ?? 0) + 1);
  }
  return [
    `# MCP eval: ${meta.server} on ${meta.model}`,
    `${describeRun(run)}. Claude Code ${meta.claudeVersion}.${meta.tools ? ` ${meta.tools.count} tools, ${thousands(meta.tools.bytes)}B of definitions.` : ""} First request ${thousands(median(trials.filter((t) => t.firstRequestTokens).map((t) => t.firstRequestTokens)))} tokens. Total cost $${trials.reduce((n, t) => n + t.costUsd, 0).toFixed(2)}.`,
    `**Every trial passed in ${always} of ${always + sometimes + never} scenarios**; ${sometimes} passed sometimes, ${never} never.`,
    table(head, [...group(trials, (t) => t.suite), ...group(trials, (t) => `on ${t.sandbox}`)].map(groupRow)),
    "## By area",
    table(head, group(trials.flatMap((t) => t.tags.map((tag) => ({ ...t, tags: [tag] }))), (t) => t.tags[0]).map(groupRow)),
    "## By scenario",
    table(head, group(trials, byScenario).map(groupRow)),
    ...(failures.length ? ["## Failures", ...failures.map((t) => `- **${byScenario(t)}** #${t.trial}: ${t.problems.map(cell).join("; ")}`)] : []),
    ...(errors.size ? ["## Tool errors the agent met", ...[...errors].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([e, n]) => `- ${n}× ${cell(e)}`)] : []),
    ...(denied.length ? ["## Denied: outside the evals' components", ...denied.map((t) => `- ${byScenario(t)} #${t.trial}: ${t.denied.map(cell).join("; ")}`)] : []),
    ...(broken.length ? ["## Not counted: the environment or the API failed", ...broken.map((t) => `- ${byScenario(t)} #${t.trial}: ${t.problems.map(cell).join("; ")}`)] : []),
    ...(leftovers.length ? ["## Left behind", ...leftovers.map((t) => `- ${byScenario(t)} #${t.trial}: ${t.leftovers.map(cell).join("; ")}`)] : []),
    "",
  ].join("\n\n").replace(/\n\n- /g, "\n- ");
}

export interface Comparison {
  /** Scenarios both runs did. Only these are compared. */
  shared: string[];
  worse: string[];
  better: string[];
  /** How likely the overall difference is by chance. */
  p: number;
  markdown: string;
}

export function compare(base: RunFile, next: RunFile): Comparison {
  const of = (run: RunFile) => new Map(group(run.trials, byScenario).filter((g) => g.total > 0).map((g) => [g.key, g]));
  const a = of(base);
  const b = of(next);
  const shared = [...a.keys()].filter((key) => b.has(key));
  const change = (key: string) => b.get(key)!.passed / b.get(key)!.total - a.get(key)!.passed / a.get(key)!.total;
  const worse = shared.filter((key) => change(key) < 0).sort((x, y) => change(x) - change(y));
  const better = shared.filter((key) => change(key) > 0).sort((x, y) => change(y) - change(x));
  const inShared = (run: RunFile) => run.trials.filter((t) => shared.includes(byScenario(t)));
  const all = (run: RunFile): Group => group(inShared(run), () => "all")[0] ?? { key: "all", passed: 0, total: 0, errors: 0, seconds: 0, toolCalls: 0, toolErrors: 0, inputTokens: 0, costUsd: 0 };
  const [ga, gb] = [all(base), all(next)];
  const [ra, rb] = [reliability(inShared(base)), reliability(inShared(next))];
  const p = fisher(ga.passed, ga.total, gb.passed, gb.total);
  const delta = (x: number, y: number) => (x === 0 ? "–" : `${y >= x ? "+" : ""}${Math.round((100 * (y - x)) / x)}%`);
  const row = (key: string) => [key, percent(a.get(key)!.passed, a.get(key)!.total), percent(b.get(key)!.passed, b.get(key)!.total), `${a.get(key)!.toolCalls} → ${b.get(key)!.toolCalls}`];
  const only = (from: Map<string, Group>, other: Map<string, Group>) => [...from.keys()].filter((key) => !other.has(key)).length;
  // The two runs can have a different number of trials.
  const errorRate = (g: Group) => g.toolErrors / (g.total || 1);
  const verdict =
    p < 0.05
      ? `The difference in pass rate is larger than chance explains (p = ${p.toFixed(3)}).`
      : `The difference in pass rate could be chance (p = ${p.toFixed(2)}). More trials would tell.`;
  const markdown = [
    "# MCP eval comparison",
    `- Base: ${describeRun(base)}\n- New: ${describeRun(next)}`,
    `${verdict} ${worse.length} scenarios got worse, ${better.length} better, of ${shared.length} both ran.`,
    table(["", "Base", "New", "Change"], [
      ["Passed", rate(ga), rate(gb), `${Math.round(100 * (gb.passed / (gb.total || 1) - ga.passed / (ga.total || 1)))} points`],
      ["Every trial passed", `${ra.always}/${shared.length}`, `${rb.always}/${shared.length}`, `${rb.always - ra.always}`],
      ["Tool calls (median)", String(ga.toolCalls), String(gb.toolCalls), delta(ga.toolCalls, gb.toolCalls)],
      ["Tool errors (per trial)", errorRate(ga).toFixed(2), errorRate(gb).toFixed(2), delta(errorRate(ga), errorRate(gb))],
      ["Tokens in (median)", thousands(ga.inputTokens), thousands(gb.inputTokens), delta(ga.inputTokens, gb.inputTokens)],
      ["Time (median)", `${ga.seconds}s`, `${gb.seconds}s`, delta(ga.seconds, gb.seconds)],
      ["Cost (median)", `$${ga.costUsd.toFixed(3)}`, `$${gb.costUsd.toFixed(3)}`, delta(ga.costUsd, gb.costUsd)],
    ]),
    ...(worse.length ? ["## Worse", table(["Scenario", "Base", "New", "Calls"], worse.map(row))] : []),
    ...(better.length ? ["## Better", table(["Scenario", "Base", "New", "Calls"], better.map(row))] : []),
    ...(only(a, b) + only(b, a) ? [`Not compared: ${only(a, b)} scenarios only the base ran, ${only(b, a)} only the new run.`] : []),
    "",
  ].join("\n\n");
  return { shared, worse, better, p, markdown };
}
