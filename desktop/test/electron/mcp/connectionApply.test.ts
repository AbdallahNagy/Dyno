import { describe, expect, it, vi } from "vitest";
import { connectionApply, connectionProperties, connectionStatus } from "../../../src/electron/mcp/tools/powerConnections.js";
import type { PowerPlatformCaller } from "../../../src/electron/mcp/powerPlatform.js";
import type { AgentToolContext, ResolvedConnection } from "../../../src/electron/mcp/types.js";

const conn: ResolvedConnection = {
  displayName: "PL400 · dev",
  auth: { id: "c1", envUrl: "https://org.crm4.dynamics.com", crmType: "online", token: "t" },
  allowsChanges: true,
};

const connected = { name: "abc", properties: { apiId: "/providers/Microsoft.PowerApps/apis/shared_office365", statuses: [{ status: "Connected" }] } };
const unauthenticated = { name: "abc", properties: { statuses: [{ status: "Error", error: { code: "Unauthenticated" } }] } };

function context(handle: (method: string, path: string, body?: unknown) => unknown, firstParty = true) {
  const call = vi.fn(async (_c: ResolvedConnection, _api: string, method: string, path: string, body?: unknown) => handle(method, path, body));
  const firstPartySignIn = vi.fn(async () => firstParty);
  const powerPlatform: PowerPlatformCaller = { environmentId: async () => "env-1", call, firstPartySignIn };
  const ctx: AgentToolContext = { resolveConnection: async () => conn, callSidecar: async () => null, listConnections: () => [], signal: new AbortController().signal, powerPlatform };
  return { ctx, call, firstPartySignIn };
}

const data = (result: Awaited<ReturnType<typeof connectionApply.run>>) => result.structuredContent as Record<string, unknown>;

describe("connection_apply", () => {
  it("always asks: a create is a change even on a connection that allows changes without asking", async () => {
    expect(connectionApply.alwaysAsks).toBe(true);
    const effect = connectionApply.effect as (args: Record<string, unknown>) => string;
    expect(effect({ mode: "list" })).toBe("read");
    expect(effect({ mode: "create" })).toBe("change");
    expect(connectionApply.describe!({ mode: "create", connector: "shared_office365" }).summary).toBe("create a shared_office365 connection signed in as you");
  });

  it("lists connections with their status", async () => {
    const { ctx } = context(() => ({ value: [connected, unauthenticated] }));

    const result = data(await connectionApply.run({ mode: "list" }, ctx));

    expect((result.connections as Array<{ status: string }>).map((c) => c.status)).toEqual(["Connected", "Error: Unauthenticated"]);
  });

  it("creates a Microsoft connection and signs it in silently", async () => {
    let signedIn = false;
    const { ctx, call, firstPartySignIn } = context((method, path) => {
      if (method === "GET" && path.startsWith("/providers/Microsoft.PowerApps/apis/shared_office365?")) return { properties: { displayName: "Office 365 Outlook" } };
      if (method === "PUT") return unauthenticated;
      if (path.includes("/getConsentLink")) return { firstPartyLoginUri: "https://x.consent.azure-apihub.net/login", consentLink: "https://consent" };
      return signedIn ? connected : ((signedIn = true), connected);
    });

    const result = data(await connectionApply.run({ mode: "create", connector: "shared_office365" }, ctx));

    const put = call.mock.calls.find((c) => c[2] === "PUT")!;
    expect(put[4]).toMatchObject({ properties: { environment: { name: "env-1" }, displayName: "Office 365 Outlook", connectionParameters: {} } });
    expect(firstPartySignIn).toHaveBeenCalledWith(conn, "https://x.consent.azure-apihub.net/login", expect.anything());
    expect(result).toMatchObject({ connector: "shared_office365", status: "Connected", signedIn: "silently, as the user" });
  });

  it("returns the consent link when the connector needs the user to sign in", async () => {
    const { ctx } = context((_method, path) => {
      if (path.includes("/getConsentLink")) return { consentLink: "https://consent.example" };
      return unauthenticated;
    });

    const result = data(await connectionApply.run({ mode: "signIn", connector: "shared_salesforce", connectionId: "abc" }, ctx));

    expect(result).toMatchObject({ status: "Error: Unauthenticated", consentLink: "https://consent.example" });
  });

  it("checks connection parameters against the connector's authentication types", () => {
    const connector = {
      connectionParameterSets: {
        values: [
          { name: "Oauth", parameters: { token: { type: "oauthSetting" } } },
          { name: "ServicePrincipal", parameters: { "token:clientId": { type: "string", uiDefinition: { constraints: { required: "true" } } } } },
        ],
      },
    };

    expect(() => connectionProperties(connector, undefined, {})).toThrow(/several authentication types/);
    expect(() => connectionProperties(connector, "ServicePrincipal", {})).toThrow(/token:clientId/);
    expect(() => connectionProperties(connector, "Oauth", { token: "x" })).toThrow(/set by signing in/);
    expect(connectionProperties(connector, "serviceprincipal", { "token:clientId": "id" })).toEqual({
      connectionParametersSet: { name: "ServicePrincipal", values: { "token:clientId": { value: "id" } } },
    });
  });

  it("reads a status without statuses as Unknown", () => {
    expect(connectionStatus({ properties: {} })).toBe("Unknown");
  });
});
