import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));

vi.mock("electron", () => ({ app: { getAppPath: () => "/repo/desktop" } }));
vi.mock("child_process", () => ({ spawn: spawnMock }));

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  exitCode: number | null = null;
  kill = vi.fn(() => {
    this.exitCode = 1;
    this.emit("exit", 1, null);
    return true;
  });
}

async function loadSidecar() {
  vi.resetModules();
  return import("../../src/electron/sidecar.js");
}

describe("sidecar", () => {
  const originalEnv = process.env.NODE_ENV;
  let child: FakeChild;

  beforeEach(() => {
    child = new FakeChild();
    spawnMock.mockReturnValue(child);
    vi.spyOn(process.stdout, "write").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    vi.useRealTimers();
  });

  it("allows dotnet run in development longer to build than the packaged executable", async () => {
    const { readyTimeoutMs } = await loadSidecar();
    expect(readyTimeoutMs(false)).toBe(30_000);
    expect(readyTimeoutMs(true)).toBeGreaterThanOrEqual(120_000);
  });

  it("says the API may still be building only in development", async () => {
    const { readyTimeoutMessage } = await loadSidecar();
    expect(readyTimeoutMessage(30_000, false)).toBe("Sidecar did not become ready within 30000ms.");
    expect(readyTimeoutMessage(180_000, true)).toMatch(/may still have been building/);
  });

  it("resolves once the sidecar prints LISTENING", async () => {
    process.env.NODE_ENV = "development";
    const sidecar = await loadSidecar();
    const started = sidecar.start();
    await vi.waitFor(() => expect(spawnMock).toHaveBeenCalled());
    child.stdout.emit("data", Buffer.from("LISTENING 1234\n"));

    const handle = await started;
    expect(handle.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(child.kill).not.toHaveBeenCalled();
  });

  it("kills the process when it does not become ready in time", async () => {
    process.env.NODE_ENV = "development";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sidecar = await loadSidecar();
    const started = sidecar.start();
    const failed = expect(started).rejects.toThrow(/did not become ready within 180000ms/);
    await vi.waitFor(() => expect(spawnMock).toHaveBeenCalled());

    await vi.advanceTimersByTimeAsync(sidecar.readyTimeoutMs(true));
    await failed;

    expect(child.kill).toHaveBeenCalledOnce();
  });

  it("kills the process when it fails before becoming ready", async () => {
    process.env.NODE_ENV = "development";
    const sidecar = await loadSidecar();
    const started = sidecar.start();
    await vi.waitFor(() => expect(spawnMock).toHaveBeenCalled());

    child.emit("error", new Error("spawn failed"));
    await expect(started).rejects.toThrow("spawn failed");
    expect(child.kill).toHaveBeenCalledOnce();
  });
});
