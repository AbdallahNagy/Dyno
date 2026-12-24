/**
 * Where the evals run: evals/mcp/sandboxes.json, or the file in DYNO_LIVE_CONFIG. See evals/mcp/README.md.
 * Connection names stay in that file, which is not committed; everything written out uses the sandbox's label.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const REPO_DIR = resolve(import.meta.dirname, "..", "..", "..", "..");
export const DESKTOP_DIR = join(REPO_DIR, "desktop");
export const EVALS_DIR = join(REPO_DIR, "evals", "mcp");
export const RESULTS_DIR = join(EVALS_DIR, "results");

export type SandboxKind = "online" | "onpremise";

export interface Sandbox {
  /** The label results are grouped by, such as "online" or "onprem". Never the connection's name. */
  name: string;
  kind: SandboxKind;
  /** The display name of the saved Dyno connection. */
  connection: string;
  /** The unmanaged solution everything is built in, and its publisher. `eval:mcp prepare` creates both. */
  solution: string;
  publisher: string;
  prefix: string;
  /**
   * Answer Dyno's approval dialogs without a person, for changes to the evals' own components only (approver.ts).
   * Off unless the environment's owner agreed to it. When off, a person answers every dialog.
   */
  autoApprove: boolean;
  /**
   * The environment is ours alone, so a test may link to its own tables (account, contact) and import solutions,
   * which publishes everything in it. Off by default: where others work, the evals use nothing but their own components.
   */
  exclusive: boolean;
  /**
   * Which Dyno holds the connection. "eval" is the isolated app `eval:mcp app start` runs from this checkout.
   * "installed" is the person's own Dyno: only the matrix may use it, since an agent there could reach every
   * saved connection.
   */
  app: "eval" | "installed";
}

export interface ServerConfig {
  /** The label in results. "dyno" is this repository's server. */
  name: string;
  /** For other servers: a Claude Code MCP config file that adds the server, with its sign-in. */
  mcpConfig?: string;
  /** The server's key in that file. Default: `name`. */
  serverKey?: string;
  /** Which sandboxes it can work on. Default: all. */
  sandboxes?: string[];
  /** How a prompt names the environment. {connection} and {url} are filled in. */
  target?: string;
}

export interface LiveConfig {
  sandboxes: Sandbox[];
  servers: ServerConfig[];
  claudeCommand: string;
}

const NAME = /^[a-z0-9-]+$/;
const DEFAULTS = { solution: "DynoMcpEvals", publisher: "DynoMcpTest", prefix: "dynot", autoApprove: false, exclusive: false, app: "eval" as const };
export const DYNO_SERVER: ServerConfig = { name: "dyno", target: 'the Dyno connection "{connection}"' };

/** Reads and checks the config. Answers why it is unusable instead of throwing. */
export function parseLiveConfig(raw: unknown): { config?: LiveConfig; problem?: string } {
  const value = raw as { sandboxes?: Array<Partial<Sandbox>>; servers?: Array<Partial<ServerConfig>>; claudeCommand?: string } | null;
  if (!value || !Array.isArray(value.sandboxes) || value.sandboxes.length === 0) {
    return { problem: 'sandboxes.json needs a non-empty "sandboxes" list' };
  }
  const sandboxes: Sandbox[] = [];
  for (const item of value.sandboxes) {
    if (typeof item?.name !== "string" || !NAME.test(item.name) || typeof item.connection !== "string" || !item.connection) {
      return { problem: 'each sandbox needs a kebab-case "name" and a "connection"' };
    }
    if (item.kind !== "online" && item.kind !== "onpremise") {
      return { problem: `sandbox "${item.name}" needs "kind": "online" or "onpremise"` };
    }
    const sandbox = { ...DEFAULTS, ...item } as Sandbox;
    if (!/^[a-z][a-z0-9]{1,7}$/.test(sandbox.prefix)) return { problem: `sandbox "${item.name}" has a "prefix" Dataverse does not allow` };
    if (sandbox.app !== "eval" && sandbox.app !== "installed") return { problem: `sandbox "${item.name}" needs "app": "eval" or "installed"` };
    if (typeof sandbox.exclusive !== "boolean") return { problem: `sandbox "${item.name}": "exclusive" is true or false` };
    if (sandbox.autoApprove && sandbox.app !== "eval") return { problem: `sandbox "${item.name}": only the eval app can approve on its own` };
    sandboxes.push(sandbox);
  }
  if (new Set(sandboxes.map((s) => s.name)).size !== sandboxes.length) return { problem: "sandbox names must be unique" };

  const servers: ServerConfig[] = [DYNO_SERVER];
  for (const server of value.servers ?? []) {
    if (typeof server?.name !== "string" || !NAME.test(server.name)) return { problem: 'each server needs a kebab-case "name"' };
    if (server.name === "dyno") continue;
    if (!server.mcpConfig) return { problem: `server "${server.name}" needs "mcpConfig"` };
    servers.push(server as ServerConfig);
  }
  return { config: { sandboxes, servers, claudeCommand: value.claudeCommand ?? "claude" } };
}

export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.DYNO_LIVE_CONFIG ?? join(EVALS_DIR, "sandboxes.json");
}

export function loadLiveConfig(env: NodeJS.ProcessEnv = process.env): { config?: LiveConfig; problem?: string } {
  const path = configPath(env);
  if (!existsSync(path)) return { problem: `no sandbox config at ${path}; copy evals/mcp/sandboxes.example.json` };
  return parseLiveConfig(JSON.parse(readFileSync(path, "utf-8")));
}

export function appDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.APPDATA ?? join(homedir(), "AppData", "Roaming");
}

/** The profile of the isolated eval app. No spaces: Electron would split --user-data-dir. */
export function evalProfileDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(appDataDir(env), "dyno-evals");
}

/** The installed app's discovery file. An install from before the rename keeps its Power Tools folder (userDataFolder.ts). */
export function installedEndpointFile(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): string {
  const appData = appDataDir(env);
  const legacy = !exists(join(appData, "Dyno")) && exists(join(appData, "Power Tools"));
  return join(appData, legacy ? "Power Tools" : "Dyno", "mcp-endpoint.json");
}

export function endpointFile(sandbox: Pick<Sandbox, "app">): string {
  return sandbox.app === "installed" ? installedEndpointFile() : join(evalProfileDir(), "mcp-endpoint.json");
}
