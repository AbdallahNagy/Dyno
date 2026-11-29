import { randomUUID } from "node:crypto";
import { dataverseResult } from "../results.js";
import { AgentToolError, type AgentTool, type AgentToolContext, type ResolvedConnection } from "../types.js";
import { connectionProp, str } from "./common.js";
import { connectorName } from "./connectors.js";

type Json = Record<string, unknown>;

const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

const CONNECTION_ID = /^[A-Za-z0-9_-]{1,128}$/;
const CONSENT_REDIRECT = "https://make.powerautomate.com";
const WAIT_MS = 15_000;
const POLL_MS = 3_000;

const query = "api-version=2016-11-01&%24filter=environment%20eq%20%27{environment}%27";
const connectionsPath = (connector: string, id?: string) =>
  `/providers/Microsoft.PowerApps/apis/${connector}/connections${id ? `/${id}` : ""}?${query}`;

function caller(ctx: AgentToolContext) {
  if (!ctx.powerPlatform) throw new AgentToolError("NotSupported", "This Dyno cannot reach the Power Apps API.");
  return ctx.powerPlatform;
}

/** "Connected", or the first error, such as "Error: Unauthenticated". */
export function connectionStatus(connection: unknown): string {
  const statuses = obj(obj(connection).properties).statuses;
  const first = Array.isArray(statuses) ? obj(statuses[0]) : undefined;
  if (!first) return "Unknown";
  const code = text(obj(first.error).code);
  return code && first.status !== "Connected" ? `${String(first.status)}: ${code}` : String(first.status ?? "Unknown");
}

function row(connection: unknown) {
  const c = obj(connection);
  const p = obj(c.properties);
  const set = obj(p.connectionParametersSet);
  return {
    connectionId: text(c.name),
    connector: text(p.apiId)?.split("/").pop(),
    displayName: text(p.displayName),
    status: connectionStatus(c),
    ...(text(set.name) ? { authentication: text(set.name) } : {}),
    account: text(p.accountName),
    createdBy: text(obj(p.createdBy).userPrincipalName) ?? text(obj(p.createdBy).displayName),
  };
}

interface ParameterDefinition {
  type?: string;
  allowedValues?: Array<{ value?: unknown }>;
  uiDefinition?: { displayName?: string; constraints?: { required?: unknown; hidden?: unknown } };
}

const isTrue = (value: unknown) => String(value).toLowerCase() === "true";

/** Checks the values an agent gave against a connector's parameter definitions; fills single-choice values. */
export function connectionValues(definitions: Record<string, ParameterDefinition>, given: Json): Json {
  const unknown = Object.keys(given).filter((key) => !(key in definitions));
  if (unknown.length) {
    const offered = Object.entries(definitions).filter(([, d]) => d.type !== "oauthSetting" && !isTrue(d.uiDefinition?.constraints?.hidden)).map(([k]) => k);
    throw new AgentToolError("InvalidRequest", `Unknown connection parameter(s) ${unknown.join(", ")}.`, `This connector takes: ${offered.join(", ") || "no parameters"}.`);
  }
  const out: Json = {};
  for (const [key, definition] of Object.entries(definitions)) {
    const allowed = (definition.allowedValues ?? []).map((a) => a.value);
    if (definition.type === "oauthSetting") {
      if (key in given) throw new AgentToolError("InvalidRequest", `${key} is set by signing in, not given as a value.`);
      continue;
    }
    if (!(key in given)) {
      if (allowed.length === 1) out[key] = allowed[0];
      else if (isTrue(definition.uiDefinition?.constraints?.required)) throw new AgentToolError("InvalidRequest", `Connection parameter ${key} (${definition.uiDefinition?.displayName ?? key}) is required.`);
      continue;
    }
    if (allowed.length && !allowed.includes(given[key])) throw new AgentToolError("InvalidRequest", `${key} must be one of ${allowed.map(String).join(", ")}.`);
    out[key] = given[key];
  }
  return out;
}

/** The parameter part of a new connection: a parameter set for connectors with authentication types, else values. */
export function connectionProperties(connector: Json, parameterSet: string | undefined, given: Json): Json {
  const sets = (obj(connector.connectionParameterSets).values as Array<{ name: string; parameters?: Record<string, ParameterDefinition> }> | undefined) ?? [];
  if (!sets.length) {
    if (parameterSet) throw new AgentToolError("InvalidRequest", "This connector has no authentication types; leave authentication out.");
    return { connectionParameters: connectionValues(obj(connector.connectionParameters) as Record<string, ParameterDefinition>, given) };
  }
  const chosen = parameterSet ? sets.find((s) => s.name.toLowerCase() === parameterSet.toLowerCase()) : sets.length === 1 ? sets[0] : undefined;
  if (!chosen) {
    throw new AgentToolError("InvalidRequest", parameterSet ? `Unknown authentication ${parameterSet}.` : "This connector has several authentication types; give authentication.", `One of: ${sets.map((s) => s.name).join(", ")}.`);
  }
  const values = connectionValues(chosen.parameters ?? {}, given);
  return { connectionParametersSet: { name: chosen.name, values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: v }])) } };
}

async function waitConnected(ctx: AgentToolContext, conn: ResolvedConnection, connector: string, id: string, ms: number): Promise<unknown> {
  const end = Date.now() + ms;
  for (;;) {
    const current = await caller(ctx).call(conn, "powerapps", "GET", connectionsPath(connector, id), undefined, ctx.signal);
    if (connectionStatus(current) === "Connected" || Date.now() >= end) return current;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** Signs a connection in as the user: silently for Microsoft first-party connectors, else returns the consent link. */
async function signIn(ctx: AgentToolContext, conn: ResolvedConnection, connector: string, id: string, waitMs: number) {
  const consent = obj(await caller(ctx).call(conn, "powerapps", "POST", connectionsPath(connector, id).replace("?", "/getConsentLink?"), { redirectUrl: CONSENT_REDIRECT }, ctx.signal));
  const notes: string[] = [];
  const firstParty = text(consent.firstPartyLoginUri);
  if (firstParty) {
    if (await caller(ctx).firstPartySignIn(conn, firstParty, ctx.signal)) {
      const after = await waitConnected(ctx, conn, connector, id, waitMs);
      if (connectionStatus(after) === "Connected") return { status: "Connected", signedIn: "silently, as the user" };
      notes.push("The silent sign-in finished but the connection is not connected yet.");
    } else {
      notes.push("The silent sign-in was refused.");
    }
  }
  const after = await waitConnected(ctx, conn, connector, id, 0);
  const status = connectionStatus(after);
  const link = text(consent.consentLink);
  if (status !== "Connected" && link) {
    notes.push("Give consentLink to the user to sign in, then call connection_apply mode signIn again with this connectionId to check.");
    return { status, consentLink: link, notes };
  }
  return { status, notes };
}

/** connection_apply: lists, creates and signs in Power Platform connections, as the user. Online only. */
export const connectionApply: AgentTool = {
  name: "connection_apply",
  group: "logic",
  title: "Apply a connector connection",
  description:
    "Changes the environment. Online. mode list (reads) shows connections and status. create makes a connector connection as the user and signs it in: silently for Microsoft connectors, else it returns consentLink for the user. signIn repairs one by connectionId. Always asks the user. Bind it to a reference with config_apply connectionId.",
  inputSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: ["list", "create", "signIn"] },
      connector: { type: "string", minLength: 1, description: "Connector name, such as shared_office365." },
      connectionId: { type: "string", pattern: CONNECTION_ID.source, description: "signIn: the connection." },
      authentication: { type: "string", minLength: 1, description: "create: the connection parameter set, for connectors with several." },
      parameters: { type: "object", description: "create: connection parameter values (never sign-in tokens)." },
      displayName: { type: "string", minLength: 1, description: "create: the connection's name. Default the connector's." },
      connection: connectionProp,
    },
    required: ["mode"],
    additionalProperties: false,
  },
  effect: (args) => (args.mode === "list" ? "read" : "change"),
  alwaysAsks: true,
  describe: (args) => ({
    summary: args.mode === "create"
      ? `create a ${str(args.connector)} connection signed in as you`
      : `sign in connection ${str(args.connectionId)} (${str(args.connector)}) as you`,
  }),
  summarize: (args) => `connection_apply ${str(args.mode)}${args.connector ? ` ${str(args.connector)}` : ""}`,
  async run(args, ctx) {
    const conn = await ctx.resolveConnection(args.connection as string | undefined);
    const pp = caller(ctx);

    if (args.mode === "list") {
      const path = args.connector ? connectionsPath(connectorName(args.connector)) : `/providers/Microsoft.PowerApps/connections?${query}`;
      const listed = obj(await pp.call(conn, "powerapps", "GET", path, undefined, ctx.signal));
      const rows = (Array.isArray(listed.value) ? listed.value : []).map(row);
      return dataverseResult(`${rows.length} connection(s).`, { connections: rows }, conn.displayName);
    }

    const connector = connectorName(args.connector);
    if (args.mode === "signIn") {
      const id = text(args.connectionId);
      if (!id) throw new AgentToolError("InvalidRequest", "mode signIn needs connectionId.");
      const current = await pp.call(conn, "powerapps", "GET", connectionsPath(connector, id), undefined, ctx.signal);
      if (connectionStatus(current) === "Connected") return dataverseResult("Already connected.", { connectionId: id, connector, status: "Connected" }, conn.displayName);
      return dataverseResult(`Sign-in of ${id}.`, { connectionId: id, connector, ...(await signIn(ctx, conn, connector, id, WAIT_MS)) }, conn.displayName);
    }

    const definition = obj(obj(await pp.call(conn, "powerapps", "GET", `/providers/Microsoft.PowerApps/apis/${connector}?${query}`, undefined, ctx.signal)).properties);
    const environment = await pp.environmentId(conn, ctx.signal);
    const displayName = text(args.displayName) ?? text(definition.displayName) ?? connector;
    const body = {
      properties: {
        environment: { id: `/providers/Microsoft.PowerApps/environments/${environment}`, name: environment },
        displayName,
        ...connectionProperties(definition, text(args.authentication), obj(args.parameters)),
      },
    };
    const id = randomUUID().replace(/-/g, "");
    const created = await pp.call(conn, "powerapps", "PUT", connectionsPath(connector, id), body, ctx.signal);
    const status = connectionStatus(created);
    const result: Json = { connectionId: id, connector, displayName, status, ...(obj(body.properties).connectionParametersSet ? { authentication: obj(obj(body.properties).connectionParametersSet).name } : {}) };
    if (status !== "Connected" && status.includes("Unauthenticated")) Object.assign(result, await signIn(ctx, conn, connector, id, WAIT_MS));
    return dataverseResult(`Created connection ${id}.`, result, conn.displayName);
  },
};
