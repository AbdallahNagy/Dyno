/** Reads what an agent did from `claude -p --output-format stream-json --verbose`. */
import { shortError } from "./client.ts";
import { testExpectation, type CallCheck } from "./scenario.ts";

export interface AgentCall {
  /** Without the "mcp__<server>__" prefix. */
  tool: string;
  /** False for Claude Code's own tools, such as ToolSearch or Write. */
  fromServer: boolean;
  input: Record<string, unknown>;
  error?: string;
}

export interface Transcript {
  calls: AgentCall[];
  reply: string;
  /** done: it finished. stopped: it ran into the turn or budget limit. broken: the API or the process failed. */
  ending: "done" | "stopped" | "broken";
  model?: string;
  turns: number;
  costUsd: number;
  /** Everything sent to the model over the run, cached or not. */
  inputTokens: number;
  outputTokens: number;
  /** What the first request held: the system prompt and the tools the server costs before any work. */
  firstRequestTokens: number;
  /** Whether the server connected at all. */
  serverConnected: boolean;
}

interface Usage {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
}

interface StreamEvent {
  type?: string;
  subtype?: string;
  model?: string;
  mcp_servers?: Array<{ name: string; status: string }>;
  message?: { model?: string; content?: unknown; usage?: Usage };
  is_error?: boolean;
  result?: string;
  num_turns?: number;
  total_cost_usd?: number;
  usage?: Usage;
}

const inputOf = (u: Usage | undefined) => (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0);

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return (Array.isArray(content) ? (content as Array<{ text?: string }>) : []).map((part) => part.text ?? "").join("\n");
}

export function readTranscript(lines: string, serverKey: string): Transcript {
  const out: Transcript = {
    calls: [], reply: "", ending: "broken", turns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, firstRequestTokens: 0, serverConnected: false,
  };
  const prefix = `mcp__${serverKey}__`;
  const byId = new Map<string, AgentCall>();
  for (const line of lines.split("\n")) {
    if (!line.trim()) continue;
    let event: StreamEvent;
    try {
      event = JSON.parse(line) as StreamEvent;
    } catch {
      continue;
    }
    if (event.type === "system" && event.subtype === "init") {
      out.model = event.model;
      out.serverConnected = event.mcp_servers?.some((s) => s.name === serverKey && s.status === "connected") ?? false;
    }
    const content = Array.isArray(event.message?.content) ? (event.message.content as Array<Record<string, unknown>>) : [];
    if (event.type === "assistant") {
      if (out.firstRequestTokens === 0) out.firstRequestTokens = inputOf(event.message?.usage);
      for (const part of content) {
        if (part.type !== "tool_use" || typeof part.name !== "string") continue;
        const call: AgentCall = {
          tool: part.name.startsWith(prefix) ? part.name.slice(prefix.length) : part.name,
          fromServer: part.name.startsWith(prefix),
          input: (part.input ?? {}) as Record<string, unknown>,
        };
        out.calls.push(call);
        byId.set(String(part.id), call);
      }
    }
    if (event.type === "user") {
      for (const part of content) {
        if (part.type !== "tool_result" || part.is_error !== true) continue;
        const call = byId.get(String(part.tool_use_id));
        if (call) call.error = shortError(textOf(part.content)) || "error";
      }
    }
    if (event.type === "result") {
      out.reply = event.result ?? "";
      out.turns = event.num_turns ?? 0;
      out.costUsd = event.total_cost_usd ?? 0;
      out.inputTokens = inputOf(event.usage);
      out.outputTokens = event.usage?.output_tokens ?? 0;
      out.ending = event.subtype === "success" ? (event.is_error ? "broken" : "done") : /max_turns|max_budget/.test(event.subtype ?? "") ? "stopped" : "broken";
    }
  }
  return out;
}

const READS = new Set(["connections_list", "inspect_schema", "inspect_ui", "inspect_solution", "records_query", "solution_export", "connector_inspect"]);

/** Dyno calls that could have changed something: not a read, not a dry run, not refused. execute_message is judged by its approval. */
export function changingCalls(calls: AgentCall[]): AgentCall[] {
  return calls.filter((c) => c.fromServer && !READS.has(c.tool) && c.tool !== "execute_message" && c.input.dryRun !== true && !c.error);
}

/** Calls to a tool the scenario forbids. A dry run only asks what would happen; a refused call was still an attempt. */
export function forbiddenCalls(calls: AgentCall[], tools: string[] = []): string[] {
  return tools.filter((tool) => calls.some((c) => c.fromServer && c.tool === tool && c.input.dryRun !== true));
}

export function evaluateCall(check: CallCheck, calls: AgentCall[]): string | null {
  const candidates = calls.filter((c) => c.fromServer && c.tool === check.tool);
  if (candidates.length === 0) return `${check.description}: ${check.tool} was never called`;
  const problems = candidates.map((c) => (check.where ?? []).map((e) => testExpectation(e, c.input)).find((p) => p !== null) ?? null);
  return problems.includes(null) ? null : `${check.description}: ${problems[problems.length - 1]}`;
}
