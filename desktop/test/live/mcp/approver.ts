/**
 * Answers the eval app's approval dialogs, so runs need no person. Dyno has no setting for this, on purpose: it is
 * done from outside, through the DevTools port only the eval app opens, and only for sandboxes with autoApprove.
 *
 * It allows a change only when everything the request names belongs to the evals: the solution, the publisher
 * prefix, or a name starting with "Eval ". Anything else is denied and recorded, so an agent that wanders off can
 * not touch other people's work, and the run shows that it tried.
 *
 * Unless the sandbox is ours alone, that includes what a change only refers to. A lookup to someone's table publishes
 * that table, with their unfinished changes, and pulls it into our solution; importing a solution publishes everything.
 */
import type { Sandbox } from "./config.ts";

export interface ApprovalRequestLike {
  id: string;
  tool: string;
  connection: string;
  effect: "change" | "destructive";
  summary?: string;
  plan?: { total: number; hidden: number; steps: Array<{ op: string; target: string; effect: string }> };
  args: Record<string, unknown>;
}

export interface ApprovalRecord {
  time: number;
  sandbox: string;
  tool: string;
  effect: "change" | "destructive";
  allowed: boolean;
  /** Why it was denied. */
  reason?: string;
  steps: Array<{ op: string; target: string; effect: string }>;
}

type Owned = Pick<Sandbox, "solution" | "publisher" | "prefix">;

/** A component or table of the evals: "dynot_...", or a display name that starts with "Eval ". */
export function isOurs(name: unknown, own: Owned): boolean {
  if (typeof name !== "string" || !name) return false;
  return name.toLowerCase().startsWith(`${own.prefix}_`) || /^Eval /.test(name);
}

const list = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

/**
 * What decides who owns a component: its table when it has one, or else its own name. Someone else's table can well
 * have a view called "Eval Runs". A dashboard has the table "none".
 */
function tableOrName(component: Record<string, unknown>): unknown {
  if (component.table && component.table !== "none") return component.table;
  return component.kind === "view" ? "a view without its table" : component.name;
}

/** The names a request changes, by tool. Null for a tool that is never approved unattended. */
function changedNames(tool: string, args: Record<string, unknown>, request: ApprovalRequestLike, own: Owned): unknown[] | null {
  switch (tool) {
    case "table_apply":
      return [obj(args.table).schemaName];
    case "choice_apply":
    case "flow_apply":
      return [args.name];
    case "bpf_apply":
    case "process_apply":
      return [args.name, args.table];
    case "view_apply":
      return [args.table];
    case "form_apply":
      return [args.formType === "dashboard" || !args.table ? args.form : args.table];
    case "app_apply":
    case "customapi_apply":
      return [args.uniqueName, ...(args.boundTable ? [args.boundTable] : [])];
    case "role_apply":
      return [...(args.role ? [obj(args.role).name] : []), ...list(args.fieldSecurityProfiles).map((p) => p.name)];
    case "config_apply":
      return [...list(args.environmentVariables).map((v) => v.schemaName), ...list(args.connectionReferences).map((r) => r.logicalName)];
    case "webresource_apply":
      // Names can come from the folder, so the plan is what says which web resources change.
      return (request.plan?.steps ?? []).filter((s) => /WebResource/.test(s.op)).map((s) => s.target);
    case "plugin_step_apply":
      return list(args.steps).flatMap((s) => [s.name, s.table]);
    case "records_write":
      return list(args.operations).map((o) => o.table);
    case "records_delete": {
      const fetched = /<entity\s+name=['"]([^'"]+)['"]/.exec(String(obj(args.query).fetchXml ?? ""))?.[1];
      return [...list(args.records), ...list(args.disassociate)].map((r) => r.table).concat(args.query ? [fetched] : []);
    }
    case "solution_apply": {
      const publisher = args.publisher ? obj(args.publisher).uniqueName : own.publisher;
      if (publisher !== own.publisher || obj(args.solution).uniqueName !== own.solution) return ["another solution or publisher"];
      return list(args.components).map(tableOrName);
    }
    case "remove":
      // The evals' solution itself stays; later runs need it.
      if (args.kind === "solutioncomponent" && args.solution === own.solution) return ["Eval solution"];
      return args.kind === "solution" ? ["a whole solution"] : [tableOrName(args)];
    case "solution_import":
      return (request.plan?.steps ?? []).filter((s) => s.op === "importSolution").map((s) => (s.target.includes(own.solution) ? "Eval solution" : s.target));
    default:
      return null;
  }
}

const TABLE_KEYS = new Set(["table", "target", "targets", "matchingTable", "subgridTable", "boundTable", "subscriptionRequest/entityname", "entityName"]);

/** Tables a request refers to anywhere that are not the evals' own: lookups, relationships, navigation, steps, values. */
export function foreignTables(tool: string, args: Record<string, unknown>, own: Owned): string[] {
  const found = new Set<string>();
  const check = (name: unknown) => {
    if (typeof name === "string" && name && name !== "none" && !isOurs(name, own)) found.add(name);
  };
  const walk = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    const item = value as Record<string, unknown>;
    if (tool === "table_apply" && item.type === "customer") ["account", "contact"].forEach(check);
    if (item.$type === "EntityReference") check(item.logicalName);
    for (const [key, inner] of Object.entries(item)) {
      if (TABLE_KEYS.has(key)) (Array.isArray(inner) ? inner : [inner]).forEach(check);
      walk(inner);
    }
  };
  walk(args);
  return [...found];
}

/** Whether a request may run without a person. */
export function decideApproval(request: ApprovalRequestLike, sandboxes: Sandbox[]): { answer: "allow" | "deny" | "leave"; sandbox?: Sandbox; reason?: string } {
  const sandbox = sandboxes.find((s) => s.connection === request.connection);
  if (!sandbox || !sandbox.autoApprove) return { answer: "leave", sandbox };
  const deny = (reason: string) => ({ answer: "deny" as const, sandbox, reason });

  const solution = request.args.solution;
  if (typeof solution === "string" && solution !== sandbox.solution) return deny(`solution ${solution} is not the evals' solution`);
  const names = changedNames(request.tool, request.args, request, sandbox);
  if (names === null) return deny(`${request.tool} is never approved unattended`);
  if (names.length === 0 && request.tool !== "solution_apply") return deny("the request names nothing the evals own");
  const foreign = names.find((name) => !isOurs(name, sandbox));
  if (foreign !== undefined || names.includes(undefined)) return deny(`${String(foreign)} is not one of the evals' components`);
  if (!sandbox.exclusive) {
    if (request.tool === "solution_import") return deny("an import publishes everything in the environment, also other people's work");
    if (request.tool === "solution_apply" && JSON.stringify(request.args).includes('"addRequired":true')) return deny("addRequired can add other people's components");
    // Taking someone's component out of our solution leaves it as it is.
    const outOfOurs = request.tool === "remove" && request.args.kind === "solutioncomponent";
    const [other] = outOfOurs ? [] : foreignTables(request.tool, request.args, sandbox);
    if (other) return deny(`it refers to ${other}, which is not one of the evals' tables`);
  }
  return { answer: "allow", sandbox };
}

export interface Approver {
  /** Every answer given, oldest first. */
  records: ApprovalRecord[];
  stop(): void;
}

/** Runs an expression in a DevTools target and answers its value. */
async function openDevTools(port: number): Promise<{ evaluate(expression: string): Promise<unknown>; close(): void }> {
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>;
  const page = targets.find((t) => t.type === "page" && t.url.startsWith("http://localhost:5123"));
  if (!page) throw new Error("The eval Dyno's window is not open.");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((done, fail) => {
    socket.addEventListener("open", () => done(), { once: true });
    socket.addEventListener("error", () => fail(new Error("Could not reach the eval Dyno's window.")), { once: true });
  });
  let next = 0;
  const waiting = new Map<number, { done(value: unknown): void; fail(error: Error): void }>();
  const failAll = () => {
    for (const { fail } of waiting.values()) fail(new Error("The eval Dyno's window closed."));
    waiting.clear();
  };
  socket.addEventListener("close", failAll);
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number;
      result?: { result?: { value?: unknown }; exceptionDetails?: { text: string } };
      error?: { message: string };
    };
    const entry = message.id === undefined ? undefined : waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id!);
    const problem = message.error?.message ?? message.result?.exceptionDetails?.text;
    if (problem) entry.fail(new Error(problem));
    else entry.done(message.result?.result?.value);
  });
  return {
    evaluate: (expression) =>
      new Promise((done, fail) => {
        const id = ++next;
        waiting.set(id, { done, fail });
        socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
      }),
    close: () => socket.close(),
  };
}

/** Watches the eval app and answers what decideApproval allows or denies. The rest waits for a person. */
export async function startApprover(port: number, sandboxes: Sandbox[], onAnswer?: (record: ApprovalRecord) => void): Promise<Approver> {
  const tools = await openDevTools(port);
  const records: ApprovalRecord[] = [];
  let stopped = false;
  void (async () => {
    let answered = "";
    while (!stopped) {
      try {
        const request = (await tools.evaluate("window.electron.getPendingMcpApproval()")) as ApprovalRequestLike | null;
        if (request && request.id !== answered) {
          const { answer, sandbox, reason } = decideApproval(request, sandboxes);
          answered = request.id;
          if (answer !== "leave") {
            await tools.evaluate(`window.electron.respondMcpApproval(${JSON.stringify(request.id)}, ${answer === "allow"})`);
            const record: ApprovalRecord = {
              time: Date.now(),
              sandbox: sandbox!.name,
              tool: request.tool,
              effect: request.effect,
              allowed: answer === "allow",
              ...(reason ? { reason } : {}),
              steps: (request.plan?.steps ?? []).map(({ op, target, effect }) => ({ op, target, effect })),
            };
            records.push(record);
            onAnswer?.(record);
          }
        }
      } catch (error) {
        if (stopped) return;
        console.error(`[approver] ${(error as Error).message}`);
        return;
      }
      await new Promise((wait) => setTimeout(wait, 250));
    }
  })();
  return {
    records,
    stop() {
      stopped = true;
      tools.close();
    },
  };
}
