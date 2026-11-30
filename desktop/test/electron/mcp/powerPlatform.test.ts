import { describe, expect, it, vi } from "vitest";
import { createPowerPlatformCaller, POWER_PLATFORM_APIS } from "../../../src/electron/mcp/powerPlatform.js";
import type { ResolvedConnection } from "../../../src/electron/mcp/types.js";

const conn: ResolvedConnection = {
  displayName: "PL400 · dev",
  auth: { id: "c1", envUrl: "https://org.crm4.dynamics.com/", crmType: "online", token: "dataverse-token" },
  allowsChanges: false,
};

const ENV_ID = "Default-1234";

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function fakeFetch(answer: (url: string, init?: RequestInit) => Response) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("RetrieveCurrentOrganization")) return json({ Detail: { EnvironmentId: ENV_ID } });
    return answer(url, init);
  });
}

describe("Power Platform caller", () => {
  it("reads the environment id once per environment, with the Dataverse token", async () => {
    const fetch = fakeFetch(() => json({}));
    const caller = createPowerPlatformCaller({ tokenFor: async () => ({ token: "t" }), fetch });

    expect(await caller.environmentId(conn)).toBe(ENV_ID);
    expect(await caller.environmentId(conn)).toBe(ENV_ID);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toMatch(/^https:\/\/org\.crm4\.dynamics\.com\/api\/data\/v9\.2\/RetrieveCurrentOrganization/);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer dataverse-token");
  });

  it("calls the flow API with a token for the flow audience and fills in the environment", async () => {
    const tokenFor = vi.fn(async () => ({ token: "flow-token" }));
    const fetch = fakeFetch(() => json({ value: [] }));
    const caller = createPowerPlatformCaller({ tokenFor, fetch });

    const result = await caller.call(conn, "flow", "GET", "/providers/Microsoft.ProcessSimple/environments/{environment}/apis?api-version=2016-11-01");

    expect(result).toEqual({ value: [] });
    expect(tokenFor).toHaveBeenCalledWith("c1", POWER_PLATFORM_APIS.flow.audience);
    const [url, init] = fetch.mock.calls[1];
    expect(String(url)).toBe(`https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple/environments/${ENV_ID}/apis?api-version=2016-11-01`);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer flow-token");
  });

  it("refuses on-premises connections with the route that works", async () => {
    const caller = createPowerPlatformCaller({ tokenFor: async () => ({ token: "t" }), fetch: fakeFetch(() => json({})) });
    const onPremises: ResolvedConnection = { ...conn, auth: { id: "c2", envUrl: "https://crm.local/org", crmType: "onpremise" } };

    await expect(caller.call(onPremises, "flow", "GET", "/x")).rejects.toMatchObject({ code: "NotSupported" });
  });

  it("turns a consent or sign-in failure into SignInRequired", async () => {
    const caller = createPowerPlatformCaller({
      tokenFor: async () => ({ error: "AADSTS65001: The user or administrator has not consented" }),
      fetch: fakeFetch(() => json({})),
    });

    await expect(caller.call(conn, "powerapps", "GET", "/x")).rejects.toMatchObject({ code: "SignInRequired" });
  });

  it("maps throttling and bad requests, and marks API error text as untrusted", async () => {
    const throttled = createPowerPlatformCaller({ tokenFor: async () => ({ token: "t" }), fetch: fakeFetch(() => json({}, 429, { "Retry-After": "7" })) });
    await expect(throttled.call(conn, "flow", "GET", "/x")).rejects.toMatchObject({ code: "Throttled", extra: { retryAfterSeconds: 7 } });

    const bad = createPowerPlatformCaller({ tokenFor: async () => ({ token: "t" }), fetch: fakeFetch(() => json({ error: { message: "No such api" } }, 404)) });
    await expect(bad.call(conn, "flow", "GET", "/x")).rejects.toMatchObject({ code: "InvalidRequest", message: "No such api", untrusted: true });
  });
});
