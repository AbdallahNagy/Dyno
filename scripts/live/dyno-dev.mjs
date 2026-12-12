#!/usr/bin/env node
// Runs this worktree's dev Dyno beside any other worktree's, and calls its MCP tools against PL400 · dev.
// See docs/live-verification.md.
//
//   node scripts/live/dyno-dev.mjs start           build and start this worktree's Dyno, wait for its MCP server
//   node scripts/live/dyno-dev.mjs status          is it running, and on which ports
//   node scripts/live/dyno-dev.mjs tools           list the MCP tools
//   node scripts/live/dyno-dev.mjs call <tool> [json-arguments]
//   node scripts/live/dyno-dev.mjs stop
//
// Each worktree gets its own profile under %APPDATA%\dyno-dev-worktrees\<worktree>, seeded once from the main dev
// profile (connections, the encrypted MSAL cache and the key that opens it), so no sign-in is needed. Its own
// profile gives it its own single-instance lock; DYNO_DEV_PORT gives it its own Vite port.
//
// Calls only ever reach PL400 · dev. Any argument that names a connection must name it, and tools that take a
// connection get it when none is given.

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const SANDBOX = "PL400 · dev";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const desktop = join(root, "desktop");
const appData = process.env.APPDATA ?? join(process.env.HOME ?? "", "AppData", "Roaming");
// No spaces: a split --user-data-dir would land in %APPDATA%Dyno, the installed app's own folder.
const profile = join(appData, "dyno-dev-worktrees", basename(root));
const stateFile = join(profile, "dyno-dev.json");
const endpointFile = join(profile, "mcp-endpoint.json");
const seedFiles = ["Local State", "msal-cache.bin", "connections.json", "settings.json"];

/** "PL400 · dev", "PL400 dev" and "pl400-dev" are the same name to Dyno; compare them the same way. */
export function sameConnection(name) {
  const key = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
  return key(name) === key(SANDBOX);
}

/** Why these arguments may not be sent, or null. Every string under a key that mentions "connection" is checked. */
export function connectionProblem(args) {
  const bad = [];
  const walk = (value, path) => {
    if (Array.isArray(value)) value.forEach((item, i) => walk(item, `${path}[${i}]`));
    else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        if (/connection/i.test(key) && typeof item === "string" && !sameConnection(item)) bad.push(`${path}.${key} = "${item}"`);
        else walk(item, `${path}.${key}`);
      }
    }
  };
  walk(args, "$");
  return bad.length ? `Only ${SANDBOX} may be used for live checks. Refused: ${bad.join(", ")}.` : null;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function devProfile() {
  for (const name of ["Dyno Dev", "Power Tools Dev"]) {
    const path = join(appData, name);
    if (existsSync(join(path, "connections.json"))) return path;
  }
  return null;
}

function seedProfile() {
  mkdirSync(profile, { recursive: true });
  if (!existsSync(join(profile, "connections.json"))) {
    const source = devProfile();
    if (!source) throw new Error("No dev Dyno profile with saved connections. Run `npm run dev` in desktop/ once and connect to PL400 · dev.");
    for (const file of seedFiles) if (existsSync(join(source, file))) copyFileSync(join(source, file), join(profile, file));
  }
  const connections = readJson(join(profile, "connections.json"));
  const list = Array.isArray(connections) ? connections : (connections.connections ?? Object.values(connections));
  if (!list.some((c) => c && sameConnection(`${c.organization} · ${c.environment}`))) {
    throw new Error(`The dev profile has no ${SANDBOX} connection. Add it in a dev Dyno, then delete ${profile} and start again.`);
  }
  const settingsPath = join(profile, "settings.json");
  const settings = existsSync(settingsPath) ? readJson(settingsPath) : {};
  settings.mcp = { ...settings.mcp, enabled: true };
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killTree(pid) {
  if (!pid || !alive(pid)) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  else process.kill(-pid, "SIGTERM");
}

function readState() {
  return existsSync(stateFile) ? readJson(stateFile) : null;
}

function launch(command, args, env, log) {
  const out = openSync(join(profile, log), "a");
  const child = spawn(command, args, { cwd: desktop, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", out, out], windowsHide: true });
  child.unref();
  return child.pid;
}

async function waitFor(check, what, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for ${what}. Logs are in ${profile}.`);
}

async function start() {
  const state = readState();
  if (state && alive(state.electronPid)) {
    console.log(`Already running: Vite on ${state.vitePort}, MCP endpoint ${endpointFile}.`);
    return;
  }
  if (!existsSync(join(desktop, "node_modules"))) throw new Error("Run `npm ci` in desktop/ first.");
  seedProfile();
  rmSync(endpointFile, { force: true });

  console.log("Transpiling the Electron main process...");
  const transpile = spawnSync("npm", ["run", "transpile:electron"], { cwd: desktop, shell: true, stdio: "inherit" });
  if (transpile.status !== 0) throw new Error("transpile:electron failed.");

  const vitePort = await freePort();
  const env = { DYNO_DEV_PORT: String(vitePort) };
  const vitePid = launch(process.execPath, [join(desktop, "node_modules", "vite", "bin", "vite.js")], env, "vite.log");
  await waitFor(() => fetch(`http://localhost:${vitePort}/`).then((r) => r.ok, () => false), `Vite on ${vitePort}`, 60_000);

  const electronPid = launch(
    process.execPath,
    [join(desktop, "node_modules", "electron", "cli.js"), ".", `--user-data-dir=${profile}`],
    { ...env, NODE_ENV: "development" },
    "electron.log",
  );
  writeFileSync(stateFile, JSON.stringify({ vitePid, electronPid, vitePort, startedAt: new Date().toISOString() }, null, 2));
  console.log("Waiting for the sidecar build and the MCP server (the first start compiles Dyno.Api)...");
  await waitFor(() => {
    if (!alive(electronPid)) throw new Error(`Electron exited. See ${join(profile, "electron.log")}.`);
    return existsSync(endpointFile);
  }, "the MCP server", 5 * 60_000);
  await waitFor(() => callTool("connections_list", {}, { quiet: true }).then(() => true, () => false), "MCP to answer", 60_000);
  console.log(`Dyno from ${root} is running. Vite ${vitePort}. MCP endpoint ${endpointFile}.`);
}

function stop() {
  const state = readState();
  if (!state) return console.log("Not running.");
  killTree(state.electronPid);
  killTree(state.vitePid);
  rmSync(stateFile, { force: true });
  rmSync(endpointFile, { force: true });
  console.log("Stopped.");
}

function status() {
  const state = readState();
  const running = state && alive(state.electronPid);
  console.log(running ? `Running since ${state.startedAt}. Vite ${state.vitePort}. MCP endpoint ${endpointFile}.` : "Not running.");
}

async function mcp() {
  if (!existsSync(endpointFile)) throw new Error("This worktree's Dyno is not running. Run `node scripts/live/dyno-dev.mjs start`.");
  const { port, token } = readJson(endpointFile);
  const url = `http://127.0.0.1:${port}/mcp`;
  let session;
  let id = 0;
  const rpc = async (method, params, notify = false) => {
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (session) headers["mcp-session-id"] = session;
    const body = notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: ++id, method, params };
    const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    session = res.headers.get("mcp-session-id") ?? session;
    const text = await res.text();
    if (notify) return null;
    const json = text.trimStart().startsWith("{") ? text : text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).pop();
    const message = JSON.parse(json);
    if (message.error) throw new Error(`${method}: ${message.error.message}`);
    return message.result;
  };
  await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "dyno-dev", version: "1" } });
  await rpc("notifications/initialized", {}, true);
  return rpc;
}

async function callTool(name, args, { quiet = false } = {}) {
  const rpc = await mcp();
  const { tools } = await rpc("tools/list", {});
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`No tool "${name}". Tools: ${tools.map((t) => t.name).join(", ")}.`);
  if (tool.inputSchema?.properties?.connection && args.connection === undefined) args = { ...args, connection: SANDBOX };
  const problem = connectionProblem(args);
  if (problem) throw new Error(problem);
  const result = await rpc("tools/call", { name, arguments: args });
  if (!quiet) {
    if (result.structuredContent) console.log(JSON.stringify(result.structuredContent, null, 2));
    else for (const part of result.content ?? []) console.log(part.text ?? JSON.stringify(part));
  }
  if (result.isError) process.exitCode = 1;
  return result;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "start") return start();
  if (command === "stop") return stop();
  if (command === "status") return status();
  if (command === "tools") {
    const rpc = await mcp();
    const { tools } = await rpc("tools/list", {});
    for (const tool of tools) console.log(`${tool.name}: ${(tool.description ?? "").split("\n")[0]}`);
    return;
  }
  if (command === "call" && rest[0]) return callTool(rest[0], rest[1] ? JSON.parse(rest[1]) : {});
  console.log("Usage: node scripts/live/dyno-dev.mjs start | status | tools | call <tool> [json] | stop");
  process.exitCode = 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
