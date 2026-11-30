import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkFlowOperations, checkFlowReadiness, clearConnectorCache, connectorInspect, connectorName } from "../../../src/electron/mcp/tools/connectors.js";
import type { PowerPlatformCaller } from "../../../src/electron/mcp/powerPlatform.js";
import type { AgentToolContext, ResolvedConnection } from "../../../src/electron/mcp/types.js";

const conn: ResolvedConnection = {
  displayName: "PL400 · dev",
  auth: { id: "c1", envUrl: "https://org.crm4.dynamics.com", crmType: "online", token: "t" },
  allowsChanges: false,
};

const swagger = {
  definitions: {
    ClientSendHtmlMessage: {
      type: "object",
      required: ["To", "Subject", "Body"],
      properties: {
        To: { type: "string", "x-ms-summary": "To" },
        Subject: { type: "string" },
        Body: { type: "string" },
        Importance: { type: "string", enum: ["Low", "Normal", "High"], default: "Normal" },
      },
    },
  },
  paths: {
    "/{connectionId}/v2/Mail": {
      parameters: [{ name: "connectionId", in: "path", required: true, type: "string", "x-ms-visibility": "internal" }],
      post: {
        operationId: "SendEmailV2",
        summary: "Send an email (V2)",
        parameters: [{ name: "emailMessage", in: "body", required: true, schema: { $ref: "#/definitions/ClientSendHtmlMessage" } }],
      },
    },
    "/{connectionId}/Mail": {
      post: { operationId: "SendEmail", summary: "Send an email", deprecated: true, parameters: [] },
    },
    "/{connectionId}/Mail/OnNewEmail": {
      get: {
        operationId: "OnNewEmailV3",
        summary: "When a new email arrives (V3)",
        "x-ms-trigger": "batch",
        "x-ms-notification-content": {},
        parameters: [{ name: "folderPath", in: "query", required: false, type: "string", "x-ms-dynamic-values": { operationId: "GetFolders" } }],
      },
    },
  },
};

function context(answer: (path: string) => unknown) {
  const call = vi.fn(async (_conn: ResolvedConnection, _api: string, _method: string, path: string) => answer(path));
  const powerPlatform: PowerPlatformCaller = { environmentId: async () => "env", call, firstPartySignIn: async () => false };
  const ctx: AgentToolContext = {
    resolveConnection: async () => conn,
    callSidecar: async () => null,
    listConnections: () => [],
    signal: new AbortController().signal,
    powerPlatform,
  };
  return { ctx, call };
}

function data(result: Awaited<ReturnType<typeof connectorInspect.run>>): Record<string, unknown> {
  return result.structuredContent as Record<string, unknown>;
}

const office = (path: string) =>
  path.includes("/apis/shared_office365")
    ? { name: "shared_office365", properties: { displayName: "Office 365 Outlook", swagger } }
    : { value: [{ name: "shared_office365", properties: { displayName: "Office 365 Outlook", tier: "Standard" } }, { name: "shared_sharepointonline", properties: { displayName: "SharePoint" } }] };

describe("connector_inspect", () => {
  beforeEach(() => clearConnectorCache());

  it("search finds connectors by display name words", async () => {
    const { ctx } = context(office);

    const result = data(await connectorInspect.run({ mode: "search", filter: "outlook" }, ctx));

    expect(result.connectors).toEqual([{ name: "shared_office365", displayName: "Office 365 Outlook", tier: "Standard", custom: false }]);
  });

  it("operations hides deprecated ones by default and filters by words and kind", async () => {
    const { ctx } = context(office);

    const actions = data(await connectorInspect.run({ mode: "operations", connector: "shared_office365", filter: "send email" }, ctx));
    const triggers = data(await connectorInspect.run({ mode: "operations", connector: "shared_office365", kind: "trigger" }, ctx));
    const all = data(await connectorInspect.run({ mode: "operations", connector: "shared_office365", filter: "send", includeDeprecated: true }, ctx));

    expect((actions.operations as Array<{ operationId: string }>).map((o) => o.operationId)).toEqual(["SendEmailV2"]);
    expect((triggers.operations as Array<{ operationId: string }>).map((o) => o.operationId)).toEqual(["OnNewEmailV3"]);
    expect((all.operations as Array<{ operationId: string }>).map((o) => o.operationId).sort()).toEqual(["SendEmail", "SendEmailV2"]);
  });

  it("operation gives flow-style keys, required flags and a ready action block", async () => {
    const { ctx } = context(office);

    const result = data(await connectorInspect.run({ mode: "operation", connector: "/providers/Microsoft.PowerApps/apis/shared_office365", operation: "SendEmailV2" }, ctx));

    const parameters = result.parameters as Array<{ key: string; required: boolean; enum?: string[] }>;
    expect(parameters.map((p) => [p.key, p.required])).toEqual([
      ["connectionId", true],
      ["emailMessage/To", true],
      ["emailMessage/Subject", true],
      ["emailMessage/Body", true],
      ["emailMessage/Importance", false],
    ]);
    expect(parameters.find((p) => p.key === "emailMessage/Importance")!.enum).toEqual(["Low", "Normal", "High"]);
    expect(result.action).toEqual({
      type: "OpenApiConnection",
      runAfter: {},
      inputs: {
        host: { connectionName: "shared_office365", operationId: "SendEmailV2", apiId: "/providers/Microsoft.PowerApps/apis/shared_office365" },
        parameters: { "emailMessage/To": "<string>", "emailMessage/Subject": "<string>", "emailMessage/Body": "<string>" },
        authentication: "@parameters('$authentication')",
      },
    });
  });

  it("marks a webhook trigger and its dynamic parameters", async () => {
    const { ctx } = context(office);

    const result = data(await connectorInspect.run({ mode: "operation", connector: "shared_office365", operation: "OnNewEmailV3" }, ctx));

    expect(result.kind).toBe("webhookTrigger");
    expect((result.action as { type: string }).type).toBe("OpenApiConnectionWebhook");
    expect((result.parameters as Array<{ key: string; dynamic?: boolean }>).find((p) => p.key === "folderPath")!.dynamic).toBe(true);
  });

  it("reads each connector definition once per session", async () => {
    const { ctx, call } = context(office);

    await connectorInspect.run({ mode: "operations", connector: "shared_office365" }, ctx);
    await connectorInspect.run({ mode: "operation", connector: "shared_office365", operation: "SendEmailV2" }, ctx);

    expect(call).toHaveBeenCalledTimes(1);
  });

  it("names similar operations when one is not found, and refuses names that are not connectors", async () => {
    const { ctx } = context(office);

    await expect(connectorInspect.run({ mode: "operation", connector: "shared_office365", operation: "SendEmail3" }, ctx)).rejects.toMatchObject({ code: "InvalidRequest" });
    await expect(connectorInspect.run({ mode: "operation", connector: "shared_office365", operation: "sendemail" }, ctx)).rejects.toMatchObject({ hint: expect.stringContaining("SendEmailV2") });
    expect(() => connectorName("../../evil")).not.toThrow();
    expect(connectorName("../../evil")).toBe("evil");
    expect(() => connectorName("a b")).toThrow();
  });

  it("returns its results as untrusted data", async () => {
    const { ctx } = context(office);

    const result = await connectorInspect.run({ mode: "search" }, ctx);

    expect(result._meta).toEqual({ "dyno/untrusted": true });
  });
});

describe("flow_apply connector checks", () => {
  beforeEach(() => clearConnectorCache());

  const send = (parameters: Record<string, unknown>, operationId = "SendEmailV2") => ({
    type: "OpenApiConnection",
    inputs: { host: { connectionName: "mail", operationId, apiId: "/providers/Microsoft.PowerApps/apis/shared_office365" }, parameters },
  });
  const spec = (actions: Record<string, unknown>, triggers: Record<string, unknown> = { manual: { type: "Request", kind: "Button" } }) => ({
    name: "Mailer",
    connectionReferences: { mail: { logicalName: "dyt_mail", connector: "shared_office365" } },
    definition: { triggers, actions },
  });

  it("passes a definition whose connector actions match the live connector", async () => {
    const { ctx } = context(office);

    const warnings = await checkFlowOperations(spec({ Send: send({ "emailMessage/To": "a@b.c", "emailMessage/Subject": "s", "emailMessage/Body": "b" }) }), ctx, conn);

    expect(warnings).toEqual([]);
  });

  it("names missing and unknown parameters, unknown operations and actions used as triggers, all at once", async () => {
    const { ctx } = context(office);
    const bad = spec(
      {
        Send: send({ "emailMessage/To": "a@b.c", "emailMessage/Subj": "s" }),
        Scope: { type: "Scope", actions: { Nested: send({}, "SendMail9") } },
      },
      { Arrives: send({}, "SendEmailV2") },
    );

    const error = await checkFlowOperations(bad, ctx, conn).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "InvalidRequest" });
    const message = (error as Error).message;
    expect(message).toContain("4 connector problem(s)");
    expect(message).toContain('Trigger "Arrives": SendEmailV2 is an action of shared_office365; it belongs under actions');
    expect(message).toContain('Action "Send": SendEmailV2 needs emailMessage/Subject, emailMessage/Body');
    expect(message).toContain('Action "Send": SendEmailV2 has no parameter emailMessage/Subj');
    expect(message).toContain('Action "Nested" (Scope.actions): shared_office365 has no operation SendMail9');
  });

  it("reports what it could not check as a warning instead of passing silently", async () => {
    const { ctx } = context(() => {
      throw new Error("no consent");
    });

    const warnings = await checkFlowOperations(spec({ Send: send({}) }), ctx, conn);

    expect(warnings).toEqual(['Action "Send" was not checked against shared_office365: no consent.']);
  });

  it("skips on-premises connections and definitions without connector calls", async () => {
    const { ctx, call } = context(office);
    const onPremises = { ...conn, auth: { id: "c2", envUrl: "https://crm.local/org", crmType: "onpremise" as const } };

    expect(await checkFlowOperations(spec({ Send: send({}) }), ctx, onPremises)).toEqual([]);
    expect(await checkFlowOperations(spec({ Compose: { type: "Compose", inputs: 1 } }), ctx, conn)).toEqual([]);
    expect(call).not.toHaveBeenCalled();
  });
});

describe("flow_apply ready-to-turn-on check", () => {
  const spec = (state: string) => ({ name: "Mailer", state, connectionReferences: { mail: { logicalName: "dyt_Mail", connector: "shared_office365" } } });

  function readiness(status: unknown, reference: unknown = { connectionid: "shared-office365-1", connectorid: "/providers/Microsoft.PowerApps/apis/shared_office365" }) {
    const { ctx, call } = context(() => ({ properties: { statuses: status } }));
    const sidecar = vi.fn(async () => {
      if (reference instanceof Error) throw reference;
      return reference;
    });
    return { ctx: { ...ctx, callSidecar: sidecar }, call, sidecar };
  }

  it("says the flow is not ready to turn on when a connection is in error", async () => {
    const { ctx, call, sidecar } = readiness([{ status: "Error", error: { code: "Unauthenticated" } }]);

    const warnings = await checkFlowReadiness(spec("on"), ctx, conn);

    expect(sidecar).toHaveBeenCalledWith(conn, "POST", "/api/agent/inspect/solution", { kind: "connectionreference", name: "dyt_mail" }, expect.anything());
    expect(call.mock.calls[0][3]).toContain("/apis/shared_office365/connections/shared-office365-1?");
    expect(warnings).toEqual([expect.stringContaining("Not ready to turn on: connection reference dyt_mail uses connection shared-office365-1, whose status is Error (Unauthenticated)")]);
  });

  it("is quiet when every connection is Connected, when the flow stays off, and for references that do not exist yet", async () => {
    expect(await checkFlowReadiness(spec("on"), readiness([{ status: "Connected" }]).ctx, conn)).toEqual([]);
    expect(await checkFlowReadiness(spec("off"), readiness([{ status: "Error" }]).ctx, conn)).toEqual([]);
    expect(await checkFlowReadiness(spec("on"), readiness([{ status: "Error" }], new Error("NotFound")).ctx, conn)).toEqual([]);
  });
});
