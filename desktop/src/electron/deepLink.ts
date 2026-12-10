/**
 * `dyno://` links. Dyno Lens opens `dyno://open?org=<https org url>&table=<logical name>`
 * to show a table in Attribute Explorer. Anything else is ignored: a link can come from any web page.
 */

export const DEEP_LINK_SCHEME = "dyno";

/** The renderer channel that announces a waiting request. The renderer takes it with "take-deep-link-request". */
export const DEEP_LINK_REQUEST_CHANNEL = "deep-link-request";

const MAX_LINK_LENGTH = 2048;
// Dataverse logical names are lowercase letters, digits and underscores, and start with a letter.
const LOGICAL_NAME = /^[a-z][a-z0-9_]{0,127}$/;
// An online org has no path. An on-premises org may have one segment: https://crm.contoso.com/contoso.
const ORG_PATH = /^(\/[A-Za-z0-9._~-]+)?\/?$/;

export interface OpenTableLink {
  /** The org URL, normalized: lowercase origin, plus the on-premises org segment if any, no trailing slash. */
  org: string;
  table: string;
}

/** What the main window should open. Mirrors DeepLinkRequest in src/ui/platform/desktopBridge.ts. */
export interface DeepLinkRequest {
  toolId: "attribute-explorer";
  connectionId: string;
  table: string;
}

/** Normalizes an http(s) URL to compare connections: lowercase origin and path, no trailing slash. */
export function urlKey(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
}

function parseOrg(value: string | null): string | null {
  if (!value || value.length > MAX_LINK_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (!url.hostname.includes(".")) return null;
  if (!ORG_PATH.test(url.pathname)) return null;
  return urlKey(url.href);
}

/** Reads `dyno://open?org=…&table=…`. Returns null for anything else. */
export function parseDeepLink(raw: unknown): OpenTableLink | null {
  if (typeof raw !== "string" || raw.length > MAX_LINK_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== `${DEEP_LINK_SCHEME}:`) return null;
  if (url.host !== "open" || url.username || url.password || url.hash) return null;
  // Browsers and Windows may add a slash after the host.
  if (url.pathname !== "" && url.pathname !== "/") return null;

  const keys = [...url.searchParams.keys()].sort();
  if (keys.length !== 2 || keys[0] !== "org" || keys[1] !== "table") return null;

  const org = parseOrg(url.searchParams.get("org"));
  const table = url.searchParams.get("table");
  if (!org || !table || !LOGICAL_NAME.test(table)) return null;
  return { org, table };
}

/** The `dyno:` link among a process's arguments, if any. Windows passes it as its own argument. */
export function findDeepLinkArgument(argv: readonly string[]): string | null {
  return argv.find((arg) => arg.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}:`)) ?? null;
}

/** The saved connection for `org`. The active connection wins when several match. */
export function findConnectionForOrg(
  connections: ReadonlyArray<{ id: string; envUrl: string }>,
  org: string,
  activeId: string | null,
): string | null {
  const matches = connections.filter((conn) => urlKey(conn.envUrl) === org);
  return (matches.find((conn) => conn.id === activeId) ?? matches[0])?.id ?? null;
}

export interface DeepLinkHandlerDeps {
  listConnections: () => ReadonlyArray<{ id: string; envUrl: string }>;
  activeConnectionId: () => string | null;
  /** Makes a connection active and tells the windows. */
  setActiveConnection: (id: string) => void;
  /** Opens Add connection with the server URL filled in. */
  openAddConnection: (serverUrl: string) => void;
  /** Restores and focuses the main window. */
  focusMainWindow: () => void;
  /** Tells the main window a request is waiting. Lost if the window has not loaded; it takes the request then. */
  notifyMainWindow: () => void;
}

export function createDeepLinkHandler(deps: DeepLinkHandlerDeps) {
  let pending: DeepLinkRequest | null = null;

  /** Handles one link. Returns false when the link is not one Dyno accepts. */
  function handle(raw: unknown): boolean {
    const link = parseDeepLink(raw);
    if (!link) return false;
    deps.focusMainWindow();

    const connectionId = findConnectionForOrg(deps.listConnections(), link.org, deps.activeConnectionId());
    if (!connectionId) {
      deps.openAddConnection(link.org);
      return true;
    }
    if (deps.activeConnectionId() !== connectionId) deps.setActiveConnection(connectionId);
    pending = { toolId: "attribute-explorer", connectionId, table: link.table };
    deps.notifyMainWindow();
    return true;
  }

  /** The waiting request, handed out once. */
  function take(): DeepLinkRequest | null {
    const request = pending;
    pending = null;
    return request;
  }

  return { handle, take };
}

export type DeepLinkHandler = ReturnType<typeof createDeepLinkHandler>;
