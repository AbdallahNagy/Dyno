/**
 * `dyno://` links. Dyno Lens opens `dyno://open?org=<https org url>&table=<logical name>`
 * to show a table in Attribute Explorer, or the same with `tool`, `view` and `viewType`
 * to open FetchXML Builder or FetchXML Tester on a view. Anything else is ignored:
 * a link can come from any web page.
 */

export const DEEP_LINK_SCHEME = "dyno";

/** The renderer channel that announces a waiting request. The renderer takes it with "take-deep-link-request". */
export const DEEP_LINK_REQUEST_CHANNEL = "deep-link-request";

const MAX_LINK_LENGTH = 2048;
// Dataverse logical names are lowercase letters, digits and underscores, and start with a letter.
const LOGICAL_NAME = /^[a-z][a-z0-9_]{0,127}$/;
// An online org has no path. An on-premises org may have one segment: https://crm.contoso.com/contoso.
const ORG_PATH = /^(\/[A-Za-z0-9._~-]+)?\/?$/;
const VIEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_KEYS = new Set(["org", "table", "tool", "view", "viewType"]);
const FETCHXML_TOOLS = new Set(["fetchxml-builder", "fetchxml-tester"]);

export type DeepLinkToolId = "attribute-explorer" | "fetchxml-builder" | "fetchxml-tester";
export type DeepLinkViewKind = "system" | "personal";

export interface DeepLinkView {
  id: string;
  kind: DeepLinkViewKind;
}

export interface OpenTableLink {
  /** The org URL, normalized: lowercase origin, plus the on-premises org segment if any, no trailing slash. */
  org: string;
  table: string;
  toolId: DeepLinkToolId;
  view?: DeepLinkView;
}

/** What the main window should open. Mirrors DeepLinkRequest in src/ui/platform/desktopBridge.ts. */
export interface DeepLinkRequest {
  toolId: DeepLinkToolId;
  connectionId: string;
  table: string;
  view?: DeepLinkView;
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

function parseViewId(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim().replace(/^\{|\}$/g, "").toLowerCase();
  return VIEW_ID.test(trimmed) ? trimmed : null;
}

function parseView(view: string | null, viewType: string | null): DeepLinkView | null | undefined {
  if (view === null && viewType === null) return undefined;
  if (view === null || viewType === null) return null;
  const id = parseViewId(view);
  if (!id) return null;
  if (viewType === "savedquery") return { id, kind: "system" };
  if (viewType === "userquery") return { id, kind: "personal" };
  return null;
}

/** Logs a rejected link with only the scheme and host, never the query. */
export function logRejectedDeepLink(raw: unknown): void {
  if (typeof raw !== "string") {
    console.warn("Rejected dyno:// link");
    return;
  }
  try {
    const url = new URL(raw);
    if (url.protocol === `${DEEP_LINK_SCHEME}:`) {
      console.warn(`Rejected ${url.protocol}//${url.host} link`);
      return;
    }
  } catch {
    // Fall through when the value is not a URL.
  }
  if (raw.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}:`)) console.warn("Rejected dyno:// link");
}

/** Reads `dyno://open?org=…&table=…`, with optional `tool`, `view` and `viewType`. Returns null for anything else. */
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

  const keys = [...url.searchParams.keys()];
  if (new Set(keys).size !== keys.length) return null;
  if (keys.some((key) => !ALLOWED_KEYS.has(key))) return null;
  if (!url.searchParams.has("org") || !url.searchParams.has("table")) return null;

  const org = parseOrg(url.searchParams.get("org"));
  const table = url.searchParams.get("table");
  if (!org || !table || !LOGICAL_NAME.test(table)) return null;

  const tool = url.searchParams.get("tool");
  let toolId: DeepLinkToolId = "attribute-explorer";
  if (tool !== null) {
    if (!FETCHXML_TOOLS.has(tool)) return null;
    toolId = tool as DeepLinkToolId;
  }

  const view = parseView(url.searchParams.get("view"), url.searchParams.get("viewType"));
  if (view === null) return null;
  if (view && !FETCHXML_TOOLS.has(toolId)) return null;

  return view ? { org, table, toolId, view } : { org, table, toolId };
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
    if (!link) {
      logRejectedDeepLink(raw);
      return false;
    }
    deps.focusMainWindow();

    const connectionId = findConnectionForOrg(deps.listConnections(), link.org, deps.activeConnectionId());
    if (!connectionId) {
      deps.openAddConnection(link.org);
      return true;
    }
    if (deps.activeConnectionId() !== connectionId) deps.setActiveConnection(connectionId);
    pending = link.view
      ? { toolId: link.toolId, connectionId, table: link.table, view: link.view }
      : { toolId: link.toolId, connectionId, table: link.table };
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
