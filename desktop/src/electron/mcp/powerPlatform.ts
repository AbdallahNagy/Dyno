import { AgentToolError, type ResolvedConnection } from "./types.js";

/** The Power Platform APIs the agent tools call, with the host and the token audience of each. */
export const POWER_PLATFORM_APIS = {
  flow: { host: "https://api.flow.microsoft.com", audience: "https://service.flow.microsoft.com" },
  powerapps: { host: "https://api.powerapps.com", audience: "https://service.powerapps.com" },
} as const;

export type PowerPlatformApi = keyof typeof POWER_PLATFORM_APIS;

/** The audience the connector consent service takes for a Microsoft first-party connector's silent sign-in. */
export const APIHUB_AUDIENCE = "https://apihub.azure.com";
const CONSENT_HOST = /\.consent\.azure-apihub\.net$/i;

/** Tokens for one connection's account, per audience. Online only. */
export type AudienceTokenSource = (connectionId: string, audience: string) => Promise<{ token: string } | { error: string }>;

export interface PowerPlatformCaller {
  /** The Power Platform environment id of a Dataverse connection, read once from the organization. */
  environmentId(conn: ResolvedConnection, signal?: AbortSignal): Promise<string>;
  /**
   * Calls a Power Platform API as the connection's user. `{environment}` in the path becomes the environment id.
   * GET reads; POST and PUT are for connection_apply, which always asks the user first.
   */
  call(conn: ResolvedConnection, api: PowerPlatformApi, method: "GET" | "POST" | "PUT", path: string, body?: unknown, signal?: AbortSignal): Promise<unknown>;
  /**
   * Signs a new connection in as the user, silently, for a Microsoft first-party connector: posts an apihub token
   * to the firstPartyLoginUri that getConsentLink returned. Only https URLs on the consent service's host.
   */
  firstPartySignIn(conn: ResolvedConnection, loginUri: string, signal?: AbortSignal): Promise<boolean>;
}

export interface PowerPlatformCallerDeps {
  tokenFor: AudienceTokenSource;
  fetch?: typeof fetch;
}

const SIGN_IN_PATTERN = /interaction|sign.?in|consent|cancel|AADSTS/i;

function onlineOnly(conn: ResolvedConnection): void {
  if (conn.auth.crmType !== "online") {
    throw new AgentToolError("NotSupported", "Power Automate and Power Apps APIs are online only", "On-premises, use process_apply for automation.");
  }
}

export function createPowerPlatformCaller(deps: PowerPlatformCallerDeps): PowerPlatformCaller {
  const doFetch = deps.fetch ?? fetch;
  const environments = new Map<string, string>();

  async function token(conn: ResolvedConnection, api: PowerPlatformApi | "apihub"): Promise<string> {
    const result = await deps.tokenFor(conn.auth.id, api === "apihub" ? APIHUB_AUDIENCE : POWER_PLATFORM_APIS[api].audience);
    if ("token" in result) return result.token;
    if (SIGN_IN_PATTERN.test(result.error)) {
      throw new AgentToolError(
        "SignInRequired",
        `Dyno could not sign in to the ${api === "flow" ? "Power Automate" : api === "apihub" ? "connector consent" : "Power Apps"} API for "${conn.displayName}"`,
        "Ask the user to finish the sign-in window in Dyno, or to sign in to this connection again.",
      );
    }
    throw new AgentToolError("NoConnection", result.error);
  }

  async function failure(response: Response, what: string): Promise<AgentToolError> {
    const text = await response.text().catch(() => "");
    let message: string | undefined;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: unknown } };
      if (typeof parsed.error?.message === "string") message = parsed.error.message;
    } catch {
      // Not JSON; keep the status only.
    }
    if (response.status === 401 || response.status === 403) {
      return new AgentToolError("SignInRequired", `${what} refused the sign-in (${response.status})`, "The user may need to consent in Dyno, or lacks access.", undefined, message !== undefined);
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get("Retry-After"));
      return new AgentToolError("Throttled", `${what} is throttling requests`, undefined, Number.isFinite(seconds) && seconds > 0 ? { retryAfterSeconds: seconds } : undefined);
    }
    if (response.status === 400 || response.status === 404) {
      return new AgentToolError("InvalidRequest", message ?? `${what} answered ${response.status}`, undefined, undefined, message !== undefined);
    }
    return new AgentToolError("Internal", `${what} answered ${response.status}`);
  }

  async function environmentId(conn: ResolvedConnection, signal?: AbortSignal): Promise<string> {
    onlineOnly(conn);
    const key = conn.auth.envUrl.replace(/\/$/, "").toLowerCase();
    const known = environments.get(key);
    if (known) return known;
    if (!conn.auth.token) throw new AgentToolError("SignInRequired", `Sign-in is required for "${conn.displayName}"`, "Ask the user to sign in to this connection in Dyno.");
    const url = `${conn.auth.envUrl.replace(/\/$/, "")}/api/data/v9.2/RetrieveCurrentOrganization(AccessType=@p)?@p=Microsoft.Dynamics.CRM.EndpointAccessType'Default'`;
    const response = await doFetch(url, { headers: { Authorization: `Bearer ${conn.auth.token}`, Accept: "application/json" }, signal });
    if (!response.ok) throw await failure(response, "Dataverse");
    const body = (await response.json()) as { Detail?: { EnvironmentId?: unknown } };
    const id = body.Detail?.EnvironmentId;
    if (typeof id !== "string" || !id) throw new AgentToolError("NotSupported", "This environment has no Power Platform environment id");
    environments.set(key, id);
    return id;
  }

  return {
    environmentId,
    async call(conn, api, method, path, body, signal) {
      onlineOnly(conn);
      const resolved = path.includes("{environment}") ? path.replace("{environment}", encodeURIComponent(await environmentId(conn, signal))) : path;
      const response = await doFetch(`${POWER_PLATFORM_APIS[api].host}${resolved}`, {
        method,
        headers: {
          Authorization: `Bearer ${await token(conn, api)}`,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
      if (!response.ok) throw await failure(response, api === "flow" ? "Power Automate" : "Power Apps");
      return response.status === 204 ? null : response.json();
    },
    async firstPartySignIn(conn, loginUri, signal) {
      onlineOnly(conn);
      let url: URL;
      try {
        url = new URL(loginUri);
      } catch {
        return false;
      }
      if (url.protocol !== "https:" || url.port !== "" || !CONSENT_HOST.test(url.hostname)) return false;
      const apihub = await token(conn, "apihub");
      const response = await doFetch(url.toString(), {
        method: "POST",
        headers: { Authorization: `Bearer ${apihub}`, "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken: apihub }),
        signal,
      });
      return response.ok;
    },
  };
}
