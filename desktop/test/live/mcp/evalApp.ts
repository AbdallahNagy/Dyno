/**
 * An isolated Dyno built from this checkout, so the evals measure the code being changed and never touch the
 * person's own Dyno. Its profile, %APPDATA%\dyno-evals, holds only the sandboxes' connections: an agent under test
 * can not reach anything else. It is seeded once from the dev profile, encrypted sign-ins included.
 */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { appDataDir, DESKTOP_DIR, endpointFile, evalProfileDir, REPO_DIR, type LiveConfig, type Sandbox } from "./config.ts";

interface AppState {
  vitePid: number;
  electronPid: number;
  devToolsPort: number;
  commit: string;
}

const profile = evalProfileDir();
const stateFile = join(profile, "eval-app.json");
const SEED_FILES = ["Local State", "msal-cache.bin", "settings.json"];
/**
 * Development builds skip every dialog on some connections (devAutoAllow.ts). Not in the evals: the approver answers
 * just as unattended, but keeps agents to the evals' own components and records what was asked. A comma lists no
 * connection; an empty value could reach Electron as unset on Windows, which means the default list.
 */
export const ALWAYS_ASK = { DYNO_MCP_AUTO_ALLOW: "," };
export const CONNECTOR = join(REPO_DIR, "api", "Dyno", "Dyno.McpConnector", "bin", "Debug", "eval", "Dyno.McpConnector.exe");

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf-8")) as T;

interface StoredConnection {
  organization?: string | null;
  environment?: string | null;
  legacyName?: string | null;
  agentChangesWithoutAsking?: boolean;
}
type StoredFile = StoredConnection[] | { connections: StoredConnection[]; [key: string]: unknown };

const listOf = (file: StoredFile): StoredConnection[] => (Array.isArray(file) ? file : file.connections);
const nameOf = (c: StoredConnection) => (c.organization && c.environment ? `${c.organization} · ${c.environment}` : (c.legacyName ?? ""));

/** Only the sandboxes' connections, with every change asking: the approver decides, so out-of-scope changes stop. */
export function sandboxConnections(file: StoredFile, sandboxes: Array<Pick<Sandbox, "connection">>): StoredFile {
  const kept = listOf(file)
    .filter((c) => sandboxes.some((s) => s.connection === nameOf(c)))
    .map((c) => ({ ...c, agentChangesWithoutAsking: false }));
  return Array.isArray(file) ? kept : { ...file, connections: kept };
}

/** The sandboxes where Dyno no longer asks before an ordinary change, so the approver never sees it. */
export function notAsking(file: StoredFile, sandboxes: Array<Pick<Sandbox, "connection" | "autoApprove" | "app">>): string[] {
  const free = listOf(file).filter((c) => c.agentChangesWithoutAsking === true).map(nameOf);
  return sandboxes.filter((s) => s.autoApprove && s.app === "eval" && free.includes(s.connection)).map((s) => s.connection);
}

/** Someone can switch asking off in the eval app's window at any time, so this is checked before every trial. */
export function requireAsking(sandboxes: Sandbox[]) {
  const path = join(profile, "connections.json");
  if (existsSync(path) && notAsking(readJson<StoredFile>(path), sandboxes).length > 0) {
    throw new Error("The eval Dyno no longer asks before ordinary changes, so the approver cannot keep agents to the evals' own components. Switch asking on again in its settings, or restart it: `app stop`, then `app start`.");
  }
}

function seedProfile(sandboxes: Sandbox[]) {
  mkdirSync(profile, { recursive: true });
  const connectionsPath = join(profile, "connections.json");
  if (!existsSync(connectionsPath)) {
    const source = ["Dyno Dev", "Power Tools Dev"].map((name) => join(appDataDir(), name)).find((path) => existsSync(join(path, "connections.json")));
    if (source) {
      for (const file of SEED_FILES) if (existsSync(join(source, file))) copyFileSync(join(source, file), join(profile, file));
      writeFileSync(connectionsPath, JSON.stringify(sandboxConnections(readJson(join(source, "connections.json")), sandboxes), null, 2));
    }
  } else {
    // Connections added in the eval app stay, as long as they are sandboxes.
    writeFileSync(connectionsPath, JSON.stringify(sandboxConnections(readJson(connectionsPath), sandboxes), null, 2));
  }
  const settingsPath = join(profile, "settings.json");
  const settings = existsSync(settingsPath) ? readJson<Record<string, unknown>>(settingsPath) : {};
  // Every tool on, whatever the person switched off in their own app.
  writeFileSync(settingsPath, JSON.stringify({ ...settings, mcp: { enabled: true } }, null, 2));
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
}

function alive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killTree(pid: number | undefined) {
  if (alive(pid)) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
}

export function appState(): AppState | null {
  if (!existsSync(stateFile)) return null;
  const state = readJson<AppState>(stateFile);
  return alive(state.electronPid) ? state : null;
}

function run(what: string, command: string, args: string[], cwd: string) {
  console.log(`${what}...`);
  const result = spawnSync(command, args, { cwd, shell: command === "npm", encoding: "utf-8", maxBuffer: 1 << 26 });
  if (result.status !== 0) throw new Error(`${what} failed:\n${`${result.stdout}${result.stderr}`.slice(-3000)}`);
}

function launch(command: string, args: string[], env: Record<string, string>, log: string): number {
  const out = openSync(join(profile, log), "w");
  const child = spawn(command, args, { cwd: DESKTOP_DIR, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", out, out], windowsHide: true });
  child.unref();
  return child.pid!;
}

async function waitFor(what: string, seconds: number, check: () => Promise<boolean> | boolean) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((wait) => setTimeout(wait, 500));
  }
  throw new Error(`Timed out waiting for ${what}. Logs are in ${profile}.`);
}

export const currentCommit = () => spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO_DIR, encoding: "utf-8" }).stdout.trim();

export async function startApp(config: LiveConfig): Promise<AppState> {
  const running = appState();
  if (running) return running;
  const sandboxes = config.sandboxes.filter((s) => s.app === "eval");
  seedProfile(sandboxes);
  const endpoint = endpointFile({ app: "eval" });
  rmSync(endpoint, { force: true });

  run("Building the Electron main process", "npm", ["run", "transpile:electron"], DESKTOP_DIR);
  // Built first, so `dotnet run` answers within the sidecar's readiness timeout.
  run("Building the sidecar", "dotnet", ["build", join(REPO_DIR, "api", "Dyno", "Dyno.Api"), "-v", "q", "--nologo"], REPO_DIR);
  run("Building the connector", "dotnet", ["build", join(REPO_DIR, "api", "Dyno", "Dyno.McpConnector"), "-v", "q", "--nologo", "-o", join(CONNECTOR, "..")], REPO_DIR);

  // The renderer keeps its address, http://localhost:5123, and Chromium maps it to a free port, so a `npm run dev`
  // in another checkout can run at the same time.
  const vitePort = await freePort();
  const devToolsPort = await freePort();
  const vitePid = launch(process.execPath, [join(DESKTOP_DIR, "node_modules", "vite", "bin", "vite.js"), "--port", String(vitePort), "--host", "127.0.0.1"], {}, "vite.log");
  await waitFor("the renderer", 60, () => fetch(`http://127.0.0.1:${vitePort}/`).then((r) => r.ok, () => false));

  const electronPid = launch(
    join(DESKTOP_DIR, "node_modules", "electron", "dist", "electron.exe"),
    [`--user-data-dir=${profile}`, `--remote-debugging-port=${devToolsPort}`, `--host-resolver-rules=MAP localhost:5123 127.0.0.1:${vitePort}`, "."],
    { NODE_ENV: "development", SENTRY_DSN: "", ...ALWAYS_ASK },
    "electron.log",
  );
  const state: AppState = { vitePid, electronPid, devToolsPort, commit: currentCommit() };
  writeFileSync(stateFile, JSON.stringify(state, null, 2));
  try {
    await waitFor("the MCP server", 120, () => {
      if (!alive(electronPid)) throw new Error(`The eval Dyno exited. See ${join(profile, "electron.log")}.`);
      return existsSync(endpoint);
    });
    await waitFor("the window", 60, async () => {
      const targets = await fetch(`http://127.0.0.1:${devToolsPort}/json`).then((r) => r.json() as Promise<Array<{ url: string }>>, () => []);
      return targets.some((t) => t.url.startsWith("http://localhost:5123"));
    });
  } catch (error) {
    stopApp();
    throw error;
  }
  return state;
}

export function stopApp() {
  if (!existsSync(stateFile)) return;
  const state = readJson<AppState>(stateFile);
  killTree(state.electronPid);
  killTree(state.vitePid);
  rmSync(stateFile, { force: true });
  rmSync(endpointFile({ app: "eval" }), { force: true });
}
