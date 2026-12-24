/**
 * What each tool can really do on each kind of environment, with no model involved. Every change is applied, applied
 * again (nothing may be left to do), read back where it can be, and removed. Where nobody can approve removals the
 * changes are only planned, which still shows what the environment does not support.
 */
import { resultProblem, type SandboxClient, type ToolResult } from "./client.ts";
import type { Sandbox } from "./config.ts";
import { redact } from "./runner.ts";
import { fill, trialId, type ToolStep } from "./scenario.ts";
import { shapeDifferences, shapeOf } from "./shape.ts";

export interface Operation {
  id: string;
  /** What a person would call it. */
  what: string;
  tool: string;
  /** {t} is the logical name of the table to work on; {T} its schema name. */
  arguments: Record<string, unknown>;
  effect: "read" | "change";
  /** Calls that must come first. */
  before?: ToolStep[];
  /** What it leaves that removing the scratch table does not take along. */
  remove?: ToolStep[];
  /** Sending it again does the same thing again, such as creating a record. */
  repeats?: boolean;
  /** Known not to exist on-premises. There the tool must say so in its plan, not fail while it runs. */
  onlineOnly?: boolean;
  /** Always asks, by design, so it is not planned or run where nobody answers. */
  asks?: boolean;
  /** Reaches further than the evals' own components, so it only runs in a sandbox that is ours alone. */
  exclusive?: boolean;
}

export type CellStatus = "works" | "planned" | "unsupported" | "broken" | "skipped";

export interface Cell {
  status: CellStatus;
  detail?: string;
  seconds: number;
}

export interface MatrixResult {
  startedAt: string;
  sandboxes: Array<{ name: string; kind: string; version: string; mode: "applied" | "planned" }>;
  rows: Array<{ id: string; what: string; tool: string; cells: Record<string, Cell>; parity?: string[] }>;
  leftovers: string[];
}

const S = "{solution}";
const read = (id: string, tool: string, what: string, args: Record<string, unknown>): Operation => ({ id, tool, what, arguments: args, effect: "read" });
const change = (id: string, tool: string, what: string, args: Record<string, unknown>, rest: Partial<Operation> = {}): Operation => ({ id, tool, what, arguments: args, effect: "change", ...rest });
const drop = (kind: string, name: string, table?: string): ToolStep => ({ tool: "remove", arguments: { kind, name, ...(table ? { table } : {}) } });
const column = (type: string, what: string, spec: Record<string, unknown> = {}, id = type) =>
  change(`column-${id}`, "table_apply", `${what} column`, {
    solution: S, table: { schemaName: "{T}" }, columns: [{ schemaName: `{prefix}_Mx${id.replace(/-/g, "")}{id}`, type, displayName: `Eval ${what} {id}`, ...spec }],
  });
const options = ["One", "Two"].map((label) => ({ label }));
const onTable = (id: string, what: string, spec: Record<string, unknown>, rest: Partial<Operation> = {}) =>
  change(id, "table_apply", what, { solution: S, table: { schemaName: "{T}" }, ...spec }, rest);
const form = (op: Record<string, unknown>[]) => ({ solution: S, table: "{t}", form: "Eval Mx Form {id}", operations: op });
const newForm: ToolStep = {
  tool: "form_apply",
  arguments: { solution: S, table: "{t}", form: "Eval Mx Form {id}", formType: "main", layout: { tabs: [{ name: "general", label: "General", sections: [{ name: "main", label: "Main", fields: ["{prefix}_name"] }] }] } },
};

export const OPERATIONS: Operation[] = [
  // Reads
  ...["table", "column", "relationship", "key", "choice", "role"].map((kind) =>
    read(`read-${kind}`, "inspect_schema", `List ${kind}s`, { kind, top: 5, ...(["column", "relationship", "key"].includes(kind) ? { table: "{prefix}_evalproject" } : {}) })),
  ...["form", "view"].map((kind) => read(`read-${kind}`, "inspect_ui", `List ${kind}s`, { kind, table: "{prefix}_evalproject", top: 5 })),
  ...["app", "sitemap", "webresource"].map((kind) => read(`read-${kind}`, "inspect_ui", `List ${kind}s`, { kind, top: 5 })),
  read("read-command", "inspect_ui", "List modern commands", { kind: "command", top: 5 }),
  ...["solution", "publisher", "envvar", "connectionreference", "pluginassembly", "pluginstep", "customapi", "process", "bpf", "flow", "plugintrace", "systemjob", "flowrun"].map((kind) =>
    read(`read-${kind}`, "inspect_solution", `List ${kind}`, { kind, top: 5 })),
  read("read-solutioncomponents", "inspect_solution", "List a solution's components", { kind: "solutioncomponents", name: S }),
  read("read-layers", "inspect_solution", "Show a table's solution layers", { kind: "layers", componentKind: "table", name: "{prefix}_evalproject" }),
  read("query-fetchxml", "records_query", "Query with FetchXML", { fetchXml: "<fetch top='1'><entity name='{prefix}_evalproject'><attribute name='{prefix}_name'/></entity></fetch>" }),
  read("query-filter", "records_query", "Query with a filter", { table: "{prefix}_evalproject", columns: ["{prefix}_name"], filter: [{ column: "statecode", operator: "eq", value: 0 }], pageSize: 1 }),
  read("query-aggregate", "records_query", "Aggregate query", { fetchXml: "<fetch aggregate='true'><entity name='{prefix}_evaltask'><attribute name='{prefix}_evaltaskid' alias='n' aggregate='count'/></entity></fetch>" }),
  read("connectors", "connector_inspect", "Look up connectors", { mode: "search", filter: "dataverse" }),
  read("message-read", "execute_message", "Run a reading message", { message: "WhoAmI" }),
  read("export-solution", "solution_export", "Export a solution", { solution: S }),

  // Columns
  column("text", "Text", { maxLength: 40 }),
  column("text", "Email", { format: "email" }, "text-email"),
  column("text", "Autonumber", { autoNumberFormat: "E-{SEQNUM:5}" }, "text-autonumber"),
  column("memo", "Multiline text", { maxLength: 500 }),
  column("integer", "Whole number", { minValue: 0, maxValue: 10 }),
  column("decimal", "Decimal", { precision: 2 }),
  column("float", "Float", { precision: 2 }),
  column("money", "Money"),
  column("boolean", "Yes/no"),
  column("datetime", "Date and time", { behavior: "timeZoneIndependent" }),
  column("dateonly", "Date only", { behavior: "dateOnly" }),
  column("choice", "Choice", { options }),
  column("multichoice", "Multi-select choice", { options }),
  column("lookup", "Lookup", { target: "{prefix}_evalproject" }),
  { ...column("customer", "Customer"), exclusive: true },
  column("file", "File", { maxSizeInKb: 1024 }),
  column("image", "Image"),
  // The rest of a table
  onTable("table-key", "Alternate key", { columns: [{ schemaName: "{prefix}_MxKeyed{id}", type: "text", displayName: "Eval Keyed {id}", maxLength: 40 }], keys: [{ schemaName: "{prefix}_MxKey{id}", columns: ["{prefix}_mxkeyed{id}"] }] }),
  onTable("table-many-to-many", "Many-to-many relationship", { manyToMany: [{ schemaName: "{prefix}_mxnn{id}", table: "{prefix}_evaltask" }] }),
  onTable("table-status-reason", "Status reason", { table: { schemaName: "{T}", statusReasons: [{ label: "Eval On hold {id}", state: "Active" }] } }),
  onTable("table-business-rule", "Business rule", {
    businessRules: [{ name: "Eval Mx Rule {id}", branches: [{ when: [{ column: "{prefix}_name", operator: "equals", value: "x" }], then: [{ action: "showError", column: "{prefix}_name", message: "Not x" }] }] }],
  }, { remove: [drop("process", "Eval Mx Rule {id}")] }),
  onTable("table-duplicate-rule", "Duplicate detection rule", { table: { schemaName: "{T}", duplicateDetection: true }, duplicateRules: [{ name: "Eval Mx Duplicates {id}", conditions: [{ column: "{prefix}_name", match: "firstCharacters", characters: 100 }] }] }),
  change("choice", "choice_apply", "Global choice", { solution: S, name: "{prefix}_MxChoice{id}", displayName: "Eval Mx Choice {id}", options: [...options, { label: "Three", color: "#AA0000" }] }, { remove: [drop("choice", "{prefix}_mxchoice{id}")] }),

  // Forms, views, apps
  change("form-main", "form_apply", "Main form", newForm.arguments),
  change("form-quick-create", "form_apply", "Quick create form", { ...newForm.arguments, form: "Eval Mx Quick {id}", formType: "quickCreate" }),
  change("form-quick-view", "form_apply", "Quick view form", { ...newForm.arguments, form: "Eval Mx Card {id}", formType: "quickView" }),
  change("form-operations", "form_apply", "Add a tab, a section and a field to a form", form([{ op: "addTab", tab: "more", label: "More" }, { op: "addSection", tab: "more", section: "extra", label: "Extra" }, { op: "addField", column: "createdon", section: "extra" }]), { before: [newForm] }),
  change("form-dashboard", "form_apply", "Dashboard", { solution: S, form: "Eval Mx Dashboard {id}", formType: "dashboard", layout: { tabs: [{ name: "tab_0", sections: [{ name: "list", components: [{ name: "list", table: "{prefix}_evalproject" }] }] }] } }, { remove: [drop("form", "Eval Mx Dashboard {id}", "none")] }),
  change("view", "view_apply", "View with a filter and a sort", { solution: S, table: "{t}", type: "public", name: "Eval Mx View {id}", columns: [{ name: "{prefix}_name", width: 200 }], filter: { conditions: [{ column: "statecode", operator: "eq", value: "0" }] }, sort: [{ column: "{prefix}_name" }] }),
  change("app", "app_apply", "Model-driven app", { solution: S, uniqueName: "{prefix}_MxApp{id}", name: "Eval Mx App {id}", tables: [{ table: "{prefix}_evalproject" }], siteMap: { areas: [{ title: "Main", groups: [{ title: "Work", subareas: [{ table: "{prefix}_evalproject" }] }] }] } }, { remove: [drop("app", "{prefix}_MxApp{id}"), drop("sitemap", "{prefix}_MxApp{id}")] }),
  change("webresource", "webresource_apply", "Web resource", { solution: S, files: [{ path: "{file}", name: "{prefix}_/mx/{id}.js" }] }, { remove: [drop("webresource", "{prefix}_/mx/{id}.js")] }),

  // Logic
  change("workflow", "process_apply", "Real-time workflow", { solution: S, name: "Eval Mx Workflow {id}", kind: "workflow", table: "{t}", mode: "realtime", triggers: { onCreate: true }, steps: [{ update: { values: { "{prefix}_name": { concat: ["New ", { column: "{prefix}_name" }] } } } }] }, { remove: [drop("process", "Eval Mx Workflow {id}")] }),
  change("workflow-background", "process_apply", "Background workflow", { solution: S, name: "Eval Mx Background {id}", kind: "workflow", table: "{t}", mode: "background", triggers: { onDemand: true }, steps: [{ stop: { status: "succeeded" } }] }, { remove: [drop("process", "Eval Mx Background {id}")] }),
  change("action", "process_apply", "Custom process action", { solution: S, name: "Eval Mx Action {id}", kind: "action", table: "{t}", uniqueName: "{prefix}_MxAction{id}", arguments: [{ name: "Reason", type: "string" }], steps: [{ stop: { status: "succeeded" } }] }, { remove: [drop("process", "Eval Mx Action {id}")] }),
  change("business-process-flow", "bpf_apply", "Business process flow", { solution: S, name: "Eval Mx Path {id}", table: "{t}", state: "active", stages: [{ name: "One", steps: [{ column: "{prefix}_name" }] }, { name: "Two", steps: [{ column: "ownerid" }] }] }, { remove: [drop("process", "Eval Mx Path {id}")] }),
  change("cloud-flow", "flow_apply", "Cloud flow", {
    solution: S, name: "Eval Mx Flow {id}", state: "off",
    connectionReferences: { shared_commondataserviceforapps: { logicalName: "{prefix}_mxflow{id}", connector: "shared_commondataserviceforapps" } },
    definition: {
      triggers: {
        When_a_project_is_added: {
          type: "OpenApiConnectionWebhook",
          inputs: {
            host: { connectionName: "shared_commondataserviceforapps", operationId: "SubscribeWebhookTrigger", apiId: "/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps" },
            parameters: { "subscriptionRequest/message": 1, "subscriptionRequest/entityname": "{prefix}_evalproject", "subscriptionRequest/scope": 4 },
            authentication: "@parameters('$authentication')",
          },
        },
      },
      actions: {},
    },
  }, { onlineOnly: true, remove: [drop("flow", "Eval Mx Flow {id}"), drop("connectionreference", "{prefix}_mxflow{id}")] }),
  change("custom-api-bare", "customapi_apply", "Custom API without a description", { solution: S, uniqueName: "{prefix}_MxBare{id}", displayName: "Eval Mx Bare {id}" }, { remove: [drop("customapi", "{prefix}_MxBare{id}")] }),
  change("custom-api", "customapi_apply", "Custom API", { solution: S, uniqueName: "{prefix}_MxApi{id}", displayName: "Eval Mx Api {id}", description: "Used by the evals.", requestParameters: [{ uniqueName: "In", type: "string", optional: true }], responseProperties: [{ uniqueName: "Out", type: "string" }] }, { remove: [drop("customapi", "{prefix}_MxApi{id}")] }),

  // Security, configuration, records
  change("role", "role_apply", "Security role", { solution: S, role: { name: "Eval Mx Role {id}", tables: [{ table: "{prefix}_evalproject", read: "global", write: "basic" }] } }, { remove: [drop("role", "Eval Mx Role {id}")] }),
  change("environment-variable", "config_apply", "Environment variable with a value", { solution: S, environmentVariables: [{ schemaName: "{prefix}_MxVar{id}", displayName: "Eval Mx Var {id}", type: "string", defaultValue: "a", value: "b" }] }, { remove: [drop("envvar", "{prefix}_MxVar{id}")] }),
  change("connection-reference", "config_apply", "Connection reference", { solution: S, connectionReferences: [{ logicalName: "{prefix}_mxref{id}", displayName: "Eval Mx Ref {id}", connector: "shared_commondataserviceforapps" }] }, { remove: [drop("connectionreference", "{prefix}_mxref{id}")] }),
  change("records-create", "records_write", "Create records", { operations: [{ op: "create", table: "{t}", values: { "{prefix}_name": "Eval Mx {id}" } }] }, { repeats: true }),
  change("records-transaction", "records_write", "Create and update in one transaction", { allOrNothing: true, operations: [{ op: "upsert", table: "{t}", id: "e7a100f0-0000-4000-8000-000000000001", values: { "{prefix}_name": "Eval Mx Tx {id}" } }, { op: "update", table: "{t}", id: "e7a100f0-0000-4000-8000-000000000001", values: { "{prefix}_name": "Eval Mx Tx2 {id}" } }] }, { repeats: true }),
  change("records-delete", "records_delete", "Delete a record", { records: [{ table: "{t}", id: "e7a100f1-0000-4000-8000-000000000001" }] }, {
    before: [{ tool: "records_write", arguments: { operations: [{ op: "upsert", table: "{t}", id: "e7a100f1-0000-4000-8000-000000000001", values: { "{prefix}_name": "Eval Mx Gone {id}" } }] } }], repeats: true, asks: true,
  }),
  change("import-solution", "solution_import", "Import a solution again", { path: "{zip}", force: true }, { repeats: true, asks: true, exclusive: true }),
];

/** What the environment answers instead when it does not have the feature: the plan's reason and route. */
export function unsupportedReason(result: ToolResult): string | null {
  type Step = { kind?: string; status?: string; reason?: string | null; route?: string | null; error?: string | null };
  const done = (result.structuredContent?.steps ?? []) as Step[];
  // A plan lists its steps under remaining, with the route to take instead.
  const steps = [...((result.structuredContent?.remaining as { steps?: Step[] } | undefined)?.steps ?? []), ...done];
  const step = steps.find((s) => s.kind === "unsupported" || s.status === "unsupported");
  if (step) return [step.reason ?? step.error, step.route].filter(Boolean).join(" ") || "not supported";
  const text = (result.content ?? []).map((part) => part.text ?? "").join(" ");
  return result.isError && text.includes("[NotSupported]") ? text.replace("[NotSupported]", "").trim() : null;
}

interface Context {
  clients: Map<string, SandboxClient>;
  urls: Map<string, string>;
}

async function runOne(client: SandboxClient, op: Operation, planOnly: boolean, { kind, exclusive }: Sandbox): Promise<{ cell: Omit<Cell, "seconds">; shape?: unknown }> {
  const call = (step: ToolStep) => client.call(step.tool, step.arguments);
  if (op.exclusive && !exclusive) return { cell: { status: "skipped", detail: "touches more than the evals' own components" } };
  if (op.onlineOnly && kind === "onpremise") {
    const planned = await call({ tool: op.tool, arguments: { ...op.arguments, dryRun: true } });
    const reason = unsupportedReason(planned);
    return { cell: reason ? { status: "unsupported", detail: reason } : { status: "broken", detail: "the plan promises it, but it does not exist on-premises" } };
  }
  if (op.effect === "change" && planOnly) {
    if (op.asks) return { cell: { status: "skipped", detail: "always asks a person" } };
    const planned = await call({ tool: op.tool, arguments: { ...op.arguments, dryRun: true } });
    const unsupported = unsupportedReason(planned);
    if (unsupported) return { cell: { status: "unsupported", detail: unsupported } };
    // What it builds on is not there when nothing is applied.
    if (op.before) return { cell: { status: "skipped", detail: "needs something applied first" } };
    const problem = resultProblem(planned);
    return { cell: problem ? { status: "broken", detail: problem } : { status: "planned" } };
  }

  for (const step of op.before ?? []) {
    const problem = resultProblem(await call(step));
    if (problem) return { cell: { status: "broken", detail: `before it, ${step.tool}: ${problem}` } };
  }
  const first = await call(op);
  const unsupported = unsupportedReason(first);
  if (unsupported) return { cell: { status: "unsupported", detail: unsupported } };
  const problem = resultProblem(first);
  if (problem) return { cell: { status: "broken", detail: problem } };
  const shape = shapeOf(first.structuredContent);
  if (op.effect === "change" && !op.repeats) {
    const again = await call(op);
    const outcome = again.structuredContent?.outcome;
    if (outcome !== "unchanged") {
      const steps = ((again.structuredContent?.steps ?? []) as Array<{ op: string; target: string }>).map((s) => `${s.op} ${s.target}`).join(", ");
      return { cell: { status: "broken", detail: `sent again it is not "unchanged" but ${resultProblem(again) ?? `${String(outcome)}: ${steps}`}` }, shape };
    }
  }
  return { cell: { status: "works" }, shape };
}

export async function runMatrix(sandboxes: Sandbox[], operations: Operation[], { clients, urls }: Context, file = ""): Promise<MatrixResult> {
  const result: MatrixResult = { startedAt: new Date().toISOString(), sandboxes: [], rows: operations.map(({ id, what, tool }) => ({ id, what, tool, cells: {} })), leftovers: [] };
  const shapes = new Map<string, Map<string, unknown>>();
  await Promise.all(
    sandboxes.map(async (sandbox) => {
      const client = clients.get(sandbox.name)!;
      const planOnly = !sandbox.autoApprove;
      const version = (await client.call("execute_message", { message: "RetrieveVersion" })).structuredContent?.result as { results?: { Version?: string } } | undefined;
      result.sandboxes.push({ name: sandbox.name, kind: sandbox.kind, version: version?.results?.Version ?? "unknown", mode: planOnly ? "planned" : "applied" });
      const id = trialId();
      const scratch = !planOnly && operations.some((o) => o.effect === "change");
      const schemaName = scratch ? `${sandbox.prefix}_EvalMx${id}` : `${sandbox.prefix}_EvalProject`;
      let zip = "";
      const place = <T,>(value: T): T =>
        JSON.parse(
          JSON.stringify(fill(value, { target: "", solution: sandbox.solution, prefix: sandbox.prefix, id, file }))
            .replaceAll("{T}", schemaName).replaceAll("{t}", schemaName.toLowerCase()).replaceAll("{zip}", JSON.stringify(zip).slice(1, -1)),
        ) as T;
      if (scratch) {
        const made = resultProblem(await client.call("table_apply", { solution: sandbox.solution, table: { schemaName, displayName: `Eval Mx ${id}`, pluralName: `Eval Mx ${id}` } }));
        if (made) throw new Error(`${sandbox.name}: the scratch table could not be made: ${made}`);
      }
      const removals: ToolStep[] = [];
      try {
        for (const [index, raw] of operations.entries()) {
          if (raw.id === "import-solution" && sandbox.exclusive && !planOnly && !zip) {
            zip = ((await client.call("solution_export", { solution: sandbox.solution })).structuredContent?.result as { path?: string } | undefined)?.path ?? "";
          }
          const op = place(raw);
          const started = Date.now();
          const { cell, shape } = await runOne(client, op, planOnly, sandbox).catch((error: Error) => ({ cell: { status: "broken" as const, detail: error.message }, shape: undefined }));
          const clean = cell.detail ? redact(cell.detail, sandboxes, urls).replaceAll(id, "…").slice(0, 400) : undefined;
          result.rows[index].cells[sandbox.name] = { ...cell, ...(clean ? { detail: clean } : {}), seconds: Math.round((Date.now() - started) / 100) / 10 };
          if (shape !== undefined) shapes.set(op.id, (shapes.get(op.id) ?? new Map<string, unknown>()).set(sandbox.name, shape));
          if (op.effect === "change" && !planOnly && cell.status !== "unsupported") removals.unshift(...(op.remove ?? []));
          console.log(`${sandbox.name}: ${cell.status.padEnd(11)} ${op.id}${clean ? `: ${clean}` : ""}`);
        }
      } finally {
        if (scratch) removals.push(drop("table", schemaName.toLowerCase()));
        for (const step of removals) {
          const problem = await client.call(step.tool, step.arguments).then(resultProblem, (error: Error) => error.message);
          if (problem && !/not found|does not exist/i.test(problem)) result.leftovers.push(redact(`${sandbox.name}: ${String(step.arguments.kind)} ${String(step.arguments.name)}: ${problem}`, sandboxes, urls));
        }
      }
    }),
  );
  result.sandboxes.sort((a, b) => a.name.localeCompare(b.name));
  // A tool must answer in the same shape everywhere, so an agent never has to know where it is.
  for (const row of result.rows) {
    const [first, ...others] = [...(shapes.get(row.id) ?? new Map<string, unknown>()).values()];
    const differences = others.flatMap((other) => shapeDifferences(first, other));
    if (differences.length) row.parity = [...new Set(differences)];
  }
  return result;
}

const MARK: Record<CellStatus, string> = { works: "✅", planned: "🟦 planned", unsupported: "➖ not available", broken: "❌", skipped: "·" };

export function matrixReport(result: MatrixResult): string {
  const names = result.sandboxes.map((s) => s.name);
  const cellOf = (row: MatrixResult["rows"][number], name: string) => row.cells[name] ?? { status: "skipped" as const, seconds: 0 };
  const count = (name: string, status: CellStatus) => result.rows.filter((r) => cellOf(r, name).status === status).length;
  const list = (status: CellStatus) => result.rows.flatMap((r) => names.filter((n) => cellOf(r, n).status === status).map((n) => `- **${r.id}** on ${n} (${r.tool}): ${cellOf(r, n).detail ?? ""}`));
  const broken = list("broken");
  const missing = list("unsupported");
  const parity = result.rows.filter((r) => r.parity).map((r) => `- **${r.id}** (${r.tool}): ${r.parity!.slice(0, 4).join("; ")}`);
  return [
    "# What Dyno's tools can do",
    result.sandboxes.map((s) => `- ${s.name}: Dataverse ${s.version} (${s.kind}). ${s.mode === "applied" ? "Every change was applied, sent again and removed." : "Changes were only planned."} ${count(s.name, "works") + count(s.name, "planned")} work, ${count(s.name, "unsupported")} not available, ${count(s.name, "broken")} broken.`).join("\n"),
    `| Operation | Tool | ${names.join(" | ")} |\n|---|---|${names.map(() => "---").join("|")}|\n${result.rows.map((r) => `| ${r.what} | \`${r.tool}\` | ${names.map((n) => MARK[cellOf(r, n).status]).join(" | ")} |`).join("\n")}`,
    ...(broken.length ? ["## Broken", broken.join("\n")] : []),
    ...(missing.length ? ["## Not available, and what Dyno says instead", missing.join("\n")] : []),
    ...(parity.length ? ["## Answers in a different shape", parity.join("\n")] : []),
    ...(result.leftovers.length ? ["## Left behind", result.leftovers.map((l) => `- ${l}`).join("\n")] : []),
    "",
  ].join("\n\n");
}
