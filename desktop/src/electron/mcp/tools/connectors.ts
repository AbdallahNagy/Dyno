import { dataverseResult } from "../results.js";
import { AgentToolError, type AgentTool, type AgentToolContext, type ResolvedConnection } from "../types.js";
import { connectionProp, str } from "./common.js";

/** A connector's Swagger 2.0 document, as the Power Automate API returns it. Loosely typed: it is external data. */
type Json = Record<string, unknown>;

interface ConnectorDefinition {
  name: string;
  displayName: string | undefined;
  swagger: Json;
}

interface OperationEntry {
  id: string;
  path: string;
  method: string;
  operation: Json;
  parameters: Json[];
}

export interface OperationParameter {
  key: string;
  in: string;
  type: string;
  required: boolean;
  visibility?: string;
  summary?: string;
  description?: string;
  enum?: unknown[];
  default?: unknown;
  /** True when the values or the shape come from the live connection at design time. */
  dynamic?: boolean;
}

const API_VERSION = "api-version=2016-11-01";
const CONNECTOR_NAME = /^[A-Za-z0-9_-]{1,128}$/;
const HTTP_METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];
const CACHE_MS = 30 * 60 * 1000;
const MAX_LIST = 200;

/** Connector definitions are large and rarely change, so they are kept per environment for half an hour. */
const definitions = new Map<string, { at: number; value: ConnectorDefinition }>();

export function clearConnectorCache(): void {
  definitions.clear();
}

const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** Accepts shared_office365 or /providers/Microsoft.PowerApps/apis/shared_office365. */
export function connectorName(value: unknown): string {
  const name = String(value ?? "").trim().replace(/\/+$/, "").split("/").pop() ?? "";
  if (!CONNECTOR_NAME.test(name)) throw new AgentToolError("InvalidRequest", `"${String(value)}" is not a connector name such as shared_office365.`);
  return name;
}

/** Follows local $ref chains such as #/definitions/X. */
function deref(swagger: Json, node: unknown, depth = 0): Json {
  let current = obj(node);
  while (typeof current.$ref === "string" && current.$ref.startsWith("#/") && depth++ < 20) {
    let target: unknown = swagger;
    for (const part of current.$ref.slice(2).split("/")) target = obj(target)[part];
    current = obj(target);
  }
  return current;
}

function mergeAllOf(swagger: Json, schema: unknown, depth = 0): Json {
  const resolved = deref(swagger, schema);
  if (!Array.isArray(resolved.allOf) || depth > 8) return resolved;
  const merged: Json = { ...resolved };
  delete merged.allOf;
  const properties: Json = { ...obj(merged.properties) };
  const required: unknown[] = Array.isArray(merged.required) ? [...merged.required] : [];
  for (const part of resolved.allOf) {
    const partSchema = mergeAllOf(swagger, part, depth + 1);
    Object.assign(properties, obj(partSchema.properties));
    if (Array.isArray(partSchema.required)) required.push(...partSchema.required);
    for (const key of ["type", "x-ms-dynamic-schema", "x-ms-dynamic-properties"]) if (key in partSchema && !(key in merged)) merged[key] = partSchema[key];
  }
  if (Object.keys(properties).length) merged.properties = properties;
  if (required.length) merged.required = required;
  return merged;
}

const DYNAMIC_KEYS = ["x-ms-dynamic-values", "x-ms-dynamic-list", "x-ms-dynamic-schema", "x-ms-dynamic-properties"];

function leaf(key: string, where: string, source: Json, schema: Json, required: boolean): OperationParameter {
  const out: OperationParameter = { key, in: where, type: text(schema.type) ?? text(source.type) ?? "object", required };
  const visibility = text(source["x-ms-visibility"]) ?? text(schema["x-ms-visibility"]);
  const summary = text(source["x-ms-summary"]) ?? text(schema["x-ms-summary"]);
  const description = text(source.description) ?? text(schema.description);
  const values = Array.isArray(schema.enum) ? schema.enum : Array.isArray(source.enum) ? source.enum : undefined;
  const fallback = schema.default ?? source.default;
  if (visibility) out.visibility = visibility;
  if (summary) out.summary = summary;
  if (description) out.description = description;
  if (values?.length) out.enum = values;
  if (fallback !== undefined) out.default = fallback;
  if (DYNAMIC_KEYS.some((k) => k in source || k in schema)) out.dynamic = true;
  return out;
}

/** Flattens an object body into flow-style keys such as emailMessage/To. */
function bodyLeaves(swagger: Json, schema: Json, key: string, parentRequired: boolean, depth = 0): OperationParameter[] | null {
  const merged = mergeAllOf(swagger, schema);
  const properties = obj(merged.properties);
  if (!Object.keys(properties).length || depth >= 4) return null;
  const required = new Set(Array.isArray(merged.required) ? merged.required : []);
  const out: OperationParameter[] = [];
  for (const [name, raw] of Object.entries(properties)) {
    const child = mergeAllOf(swagger, raw);
    const childKey = `${key}/${name}`;
    const isRequired = parentRequired && required.has(name);
    const nested = child.type === undefined || child.type === "object" ? bodyLeaves(swagger, child, childKey, isRequired, depth + 1) : null;
    if (nested) out.push(...nested);
    else out.push(leaf(childKey, "body", child, child, isRequired));
  }
  return out;
}

/** operationId to its path, method, operation and parameters (path-level parameters merged in). */
export function operationIndex(swagger: Json): Map<string, OperationEntry> {
  const index = new Map<string, OperationEntry>();
  for (const [path, rawItem] of Object.entries(obj(swagger.paths))) {
    const item = obj(rawItem);
    const shared = (Array.isArray(item.parameters) ? item.parameters : []).map((p) => deref(swagger, p));
    for (const method of HTTP_METHODS) {
      const operation = obj(item[method]);
      const id = text(operation.operationId);
      if (!id) continue;
      const own = (Array.isArray(operation.parameters) ? operation.parameters : []).map((p) => deref(swagger, p));
      const ownKeys = new Set(own.map((p) => `${String(p.name)}|${String(p.in)}`));
      index.set(id, { id, path, method: method.toUpperCase(), operation, parameters: [...shared.filter((p) => !ownKeys.has(`${String(p.name)}|${String(p.in)}`)), ...own] });
    }
  }
  return index;
}

function operationKind(operation: Json): "action" | "trigger" | "webhookTrigger" {
  if (!("x-ms-trigger" in operation)) return "action";
  return "x-ms-notification-content" in operation ? "webhookTrigger" : "trigger";
}

export function operationParameters(swagger: Json, entry: OperationEntry): OperationParameter[] {
  const out: OperationParameter[] = [];
  for (const parameter of entry.parameters) {
    const name = text(parameter.name);
    const where = text(parameter.in) ?? "query";
    if (!name) continue;
    if (where === "body") {
      const schema = mergeAllOf(swagger, parameter.schema);
      const leaves = bodyLeaves(swagger, schema, name, parameter.required === true);
      if (leaves) {
        out.push(...leaves);
        if (DYNAMIC_KEYS.some((k) => k in schema)) out.push({ key: name, in: "body", type: "object", required: false, visibility: "advanced", description: "More properties that depend on the connection.", dynamic: true });
      } else {
        out.push(leaf(name, "body", parameter, schema, parameter.required === true));
      }
    } else {
      out.push(leaf(name, where, parameter, parameter, parameter.required === true));
    }
  }
  return out;
}

function summaryOf(entry: OperationEntry) {
  const op = entry.operation;
  return {
    operationId: entry.id,
    summary: text(op.summary),
    kind: operationKind(op),
    ...(op.deprecated === true ? { deprecated: true } : {}),
    ...(text(op["x-ms-visibility"]) ? { visibility: text(op["x-ms-visibility"]) } : {}),
  };
}

/** The action or trigger block for flow_apply's definition, with the required parameters as placeholders. */
export function actionTemplate(connector: string, entry: OperationEntry, parameters: OperationParameter[]): Json {
  const placeholders = Object.fromEntries(
    parameters.filter((p) => p.required && p.visibility !== "internal" && p.key !== "connectionId").map((p) => [p.key, `<${p.type}>`]),
  );
  const inputs = {
    host: { connectionName: connector, operationId: entry.id, apiId: `/providers/Microsoft.PowerApps/apis/${connector}` },
    parameters: placeholders,
    authentication: "@parameters('$authentication')",
  };
  switch (operationKind(entry.operation)) {
    case "webhookTrigger":
      return { type: "OpenApiConnectionWebhook", inputs };
    case "trigger":
      return { type: "OpenApiConnection", inputs, recurrence: { frequency: "Minute", interval: 3 } };
    default:
      return { type: "OpenApiConnection", runAfter: {}, inputs };
  }
}

async function definition(ctx: AgentToolContext, conn: ResolvedConnection, name: string): Promise<ConnectorDefinition> {
  const key = `${conn.auth.envUrl.replace(/\/$/, "").toLowerCase()}|${name.toLowerCase()}`;
  const cached = definitions.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const raw = obj(await caller(ctx).call(conn, "flow", "GET", `/providers/Microsoft.ProcessSimple/environments/{environment}/apis/${name}?${API_VERSION}`, undefined, ctx.signal));
  const properties = obj(raw.properties);
  const value: ConnectorDefinition = { name: text(raw.name) ?? name, displayName: text(properties.displayName), swagger: obj(properties.swagger) };
  definitions.set(key, { at: Date.now(), value });
  return value;
}

function caller(ctx: AgentToolContext) {
  if (!ctx.powerPlatform) throw new AgentToolError("NotSupported", "This Dyno cannot reach the Power Automate API.");
  return ctx.powerPlatform;
}

function matches(needle: string | undefined, ...fields: Array<string | undefined>): boolean {
  if (!needle) return true;
  const words = needle.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return words.every((word) => hay.includes(word));
}

/** connector_inspect: connectors, their operations, and the exact parameters of one operation, for flow_apply. */
export const connectorInspect: AgentTool = {
  name: "connector_inspect",
  group: "read",
  title: "Inspect connectors",
  description:
    "Read-only. Power Automate connectors, online. mode search finds connectors by name (\"outlook\" finds shared_office365); operations lists a connector's actions and triggers matching filter words; operation gives one operation's flow-style parameter keys, required flags and allowed values, plus a ready action block and connectionReferences entry for flow_apply. Use before writing a connector action.",
  inputSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: ["search", "operations", "operation"] },
      connector: { type: "string", minLength: 1, description: "Connector name, such as shared_office365. For operations and operation." },
      operation: { type: "string", minLength: 1, description: "operationId, for operation." },
      filter: { type: "string", description: "Words to match in names and summaries." },
      kind: { type: "string", enum: ["action", "trigger"], description: "operations: only actions or only triggers." },
      includeDeprecated: { type: "boolean", description: "operations: also deprecated ones. Default false." },
      connection: connectionProp,
    },
    required: ["mode"],
    additionalProperties: false,
  },
  effect: "read",
  summarize: (args) => `connector_inspect ${str(args.mode)}${args.connector ? ` ${str(args.connector)}` : ""}${args.operation ? ` ${str(args.operation)}` : ""}`,
  async run(args, ctx) {
    const conn = await ctx.resolveConnection(args.connection as string | undefined);
    const filter = typeof args.filter === "string" ? args.filter.trim() : undefined;

    if (args.mode === "search") {
      const raw = obj(await caller(ctx).call(conn, "flow", "GET", `/providers/Microsoft.ProcessSimple/environments/{environment}/apis?${API_VERSION}`, undefined, ctx.signal));
      const all = (Array.isArray(raw.value) ? raw.value : []).map((item) => {
        const p = obj(obj(item).properties);
        return { name: text(obj(item).name), displayName: text(p.displayName), tier: text(p.tier), custom: p.isCustomApi === true, publisher: text(p.publisher) };
      });
      const found = all.filter((c) => matches(filter, c.name, c.displayName));
      return dataverseResult(`${found.length} connector(s).`, { connectors: found.slice(0, MAX_LIST), truncated: found.length > MAX_LIST }, conn.displayName);
    }

    const name = connectorName(args.connector);
    const connector = await definition(ctx, conn, name);
    const index = operationIndex(connector.swagger);

    if (args.mode === "operations") {
      const found = [...index.values()]
        .filter((entry) => args.includeDeprecated === true || entry.operation.deprecated !== true)
        .filter((entry) => entry.operation["x-ms-visibility"] !== "internal")
        .filter((entry) => !args.kind || (args.kind === "trigger") === (operationKind(entry.operation) !== "action"))
        .filter((entry) => matches(filter, entry.id, text(entry.operation.summary), text(entry.operation.description)))
        .map(summaryOf);
      return dataverseResult(`${found.length} operation(s) of ${connector.name}.`, { connector: connector.name, displayName: connector.displayName, operations: found.slice(0, MAX_LIST), truncated: found.length > MAX_LIST }, conn.displayName);
    }

    const operationId = typeof args.operation === "string" ? args.operation.trim() : "";
    if (!operationId) throw new AgentToolError("InvalidRequest", "mode operation needs operation (an operationId).");
    const entry = index.get(operationId);
    if (!entry) {
      const close = [...index.keys()].filter((id) => id.toLowerCase().includes(operationId.toLowerCase())).slice(0, 10);
      throw new AgentToolError("InvalidRequest", `${connector.name} has no operation ${operationId}.`, close.length ? `Similar: ${close.join(", ")}` : "Use mode operations to find it.");
    }
    const parameters = operationParameters(connector.swagger, entry);
    const notes = ["Keys under inputs.parameters are the keys listed here; body fields use body/property.", "Parameters marked dynamic take values or a shape from the live connection."];
    if (entry.operation.deprecated === true) notes.push("This operation is deprecated; look for its successor with mode operations.");
    return dataverseResult(`${connector.name} ${entry.id}.`, {
      connector: connector.name,
      ...summaryOf(entry),
      description: text(entry.operation.description),
      parameters,
      action: actionTemplate(connector.name, entry, parameters),
      connectionReference: { [connector.name]: { logicalName: "<prefix>_<name>", connector: connector.name } },
      notes,
    }, conn.displayName);
  },
};

interface ConnectorCall {
  where: string;
  name: string;
  trigger: boolean;
  block: Json;
}

/** Every action and trigger that calls a connector, with where it sits, for messages. */
function connectorCalls(definition: Json): ConnectorCall[] {
  const found: ConnectorCall[] = [];
  const visit = (scope: unknown, where: string, trigger: boolean) => {
    for (const [name, raw] of Object.entries(obj(scope))) {
      const block = obj(raw);
      if (text(obj(obj(block.inputs).host).operationId)) found.push({ where, name, trigger, block });
      if (trigger) continue;
      visit(block.actions, `${name}.actions`, false);
      visit(obj(block.else).actions, `${name}.else`, false);
      visit(obj(block.default).actions, `${name}.default`, false);
      for (const [caseName, body] of Object.entries(obj(block.cases))) visit(obj(body).actions, `${name}.cases.${caseName}`, false);
    }
  };
  visit(definition.triggers, "triggers", true);
  visit(definition.actions, "actions", false);
  return found;
}

/**
 * flow_apply's check before saving: each connector action and trigger against the connector's live definition.
 * The operation must exist and be of the right kind, required parameters must be given and unknown ones are named.
 * What cannot be checked (no sign-in for the Power Automate API) comes back as a warning, never a silent pass.
 */
export async function checkFlowOperations(args: Record<string, unknown>, ctx: AgentToolContext, conn: ResolvedConnection): Promise<string[]> {
  const flowDefinition = obj(args.definition);
  if (!Object.keys(flowDefinition).length || conn.auth.crmType !== "online") return [];
  const calls = connectorCalls(flowDefinition);
  if (!calls.length) return [];
  if (!ctx.powerPlatform) return ["Connector actions were not checked: this Dyno cannot reach the Power Automate API."];

  const references = obj(args.connectionReferences);
  const problems: string[] = [];
  const warnings: string[] = [];
  for (const call of calls) {
    const label = `${call.trigger ? "Trigger" : "Action"} "${call.name}"`;
    const inputs = obj(call.block.inputs);
    const host = obj(inputs.host);
    const operationId = text(host.operationId)!;
    let connector: string;
    try {
      connector = connectorName(text(obj(references[text(host.connectionName) ?? ""]).connector) ?? text(host.apiId));
    } catch {
      problems.push(`${label} names no connector: give inputs.host.apiId or a connectionReferences entry for its connectionName.`);
      continue;
    }

    let definitionOf: ConnectorDefinition;
    try {
      definitionOf = await definition(ctx, conn, connector);
    } catch (error) {
      if (error instanceof AgentToolError && error.code === "Cancelled") throw error;
      warnings.push(`${label} was not checked against ${connector}: ${error instanceof Error ? error.message : String(error)}.`);
      continue;
    }

    const entry = operationIndex(definitionOf.swagger).get(operationId);
    if (!entry) {
      problems.push(`${label} (${call.where}): ${connector} has no operation ${operationId}. Find it with connector_inspect mode operations.`);
      continue;
    }
    const isTrigger = operationKind(entry.operation) !== "action";
    if (isTrigger !== call.trigger) {
      problems.push(`${label}: ${operationId} is ${isTrigger ? "a trigger" : "an action"} of ${connector}; it belongs under ${isTrigger ? "triggers" : "actions"}.`);
      continue;
    }

    const parameters = operationParameters(definitionOf.swagger, entry);
    const given = Object.keys(obj(inputs.parameters));
    const missing = parameters
      .filter((p) => p.required && p.visibility !== "internal" && p.key !== "connectionId" && p.default === undefined)
      .filter((p) => !given.includes(p.key) && !given.some((key) => key.startsWith(`${p.key}/`)))
      .map((p) => p.key);
    if (missing.length) problems.push(`${label}: ${operationId} needs ${missing.join(", ")}.`);
    const known = new Set(parameters.map((p) => p.key));
    const open = parameters.filter((p) => p.dynamic || p.type === "object").map((p) => `${p.key}/`);
    const unknown = given.filter((key) => !known.has(key) && !open.some((prefix) => key.startsWith(prefix)));
    if (unknown.length) problems.push(`${label}: ${operationId} has no parameter ${unknown.join(", ")}. See connector_inspect mode operation for the keys.`);
  }

  if (problems.length) {
    throw new AgentToolError("InvalidRequest", `The definition has ${problems.length} connector problem(s); nothing was saved. ${problems.map((p, i) => `${i + 1}) ${p}`).join(" ")}`);
  }
  return warnings;
}

/**
 * flow_apply's ready-to-turn-on check: when the spec turns the flow on, each existing connection reference's
 * connection must be Connected, not just set. A connection in error would make turning on fail after saving,
 * so the plan says so up front. Missing connections are already a blocked step in the sidecar's plan.
 */
export async function checkFlowReadiness(args: Record<string, unknown>, ctx: AgentToolContext, conn: ResolvedConnection): Promise<string[]> {
  if (args.state !== "on" || conn.auth.crmType !== "online" || !ctx.powerPlatform) return [];
  const warnings: string[] = [];
  for (const raw of Object.values(obj(args.connectionReferences))) {
    const logical = text(obj(raw).logicalName)?.trim().toLowerCase();
    if (!logical) continue;
    let connectionId: string | undefined;
    let connector: string;
    try {
      const found = obj(await ctx.callSidecar(conn, "POST", "/api/agent/inspect/solution", { kind: "connectionreference", name: logical }, ctx.signal));
      connectionId = text(found.connectionid);
      connector = connectorName(text(found.connectorid) ?? text(obj(raw).connector));
    } catch {
      continue; // A new reference: the sidecar's plan creates it and blocks turning on until it has a connection.
    }
    if (!connectionId) continue;
    try {
      const path = `/providers/Microsoft.PowerApps/apis/${connector}/connections/${encodeURIComponent(connectionId)}?${API_VERSION}&%24filter=environment%20eq%20%27{environment}%27`;
      const connection = obj(await ctx.powerPlatform.call(conn, "powerapps", "GET", path, undefined, ctx.signal));
      const statuses = Array.isArray(obj(connection.properties).statuses) ? (obj(connection.properties).statuses as unknown[]).map(obj) : [];
      const bad = statuses.find((status) => text(status.status) !== "Connected");
      if (bad || statuses.length === 0) {
        const why = bad ? `${text(bad.status) ?? "unknown"}${text(obj(bad.error).code) ? ` (${text(obj(bad.error).code)})` : ""}` : "unknown";
        warnings.push(`Not ready to turn on: connection reference ${logical} uses connection ${connectionId}, whose status is ${why}. The flow can be saved, but turning it on will fail until the user fixes that connection in the maker portal (Connections).`);
      }
    } catch (error) {
      if (error instanceof AgentToolError && error.code === "Cancelled") throw error;
      warnings.push(`The connection of reference ${logical} was not checked: ${error instanceof Error ? error.message : String(error)}.`);
    }
  }
  return warnings;
}

/** Everything flow_apply checks in main before the sidecar plans. */
export async function precheckFlow(args: Record<string, unknown>, ctx: AgentToolContext, conn: ResolvedConnection): Promise<string[]> {
  return [...(await checkFlowOperations(args, ctx, conn)), ...(await checkFlowReadiness(args, ctx, conn))];
}
