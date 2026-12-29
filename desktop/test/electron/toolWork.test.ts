import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createToolWorkStore, registerToolWorkIpc } from "../../src/electron/toolWork";

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const mainContents = { id: 1 };
const handlers = new Map<string, Handler>();
const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: mainContents }, ...args);
let folder: string;
let time: number;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "dyno-tool-work-"));
  time = 0;
  registerToolWorkIpc({
    ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) } as never,
    getMainWindow: () => ({ webContents: mainContents }) as never,
    toolIds: ["sql-query", "translator"],
    store: createToolWorkStore(folder, () => ++time),
  });
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("saved work of tools", () => {
  it("keeps the work of each tab, newest first, for each tool", () => {
    expect(call("tool-work-list", "sql-query")).toEqual([]);
    call("tool-work-save", "sql-query", A, "c1", { text: "عميل" });
    call("tool-work-save", "sql-query", B, null, { text: "b" });
    call("tool-work-save", "translator", A, "c1", "other");

    expect(call("tool-work-list", "sql-query")).toEqual([
      { id: B, savedAt: 2, connectionId: null, data: { text: "b" } },
      { id: A, savedAt: 1, connectionId: "c1", data: { text: "عميل" } },
    ]);
    call("tool-work-save", "sql-query", A, "c2", { text: "a2" });
    call("tool-work-remove", "sql-query", B);
    call("tool-work-remove", "sql-query", B);
    expect(call("tool-work-list", "sql-query")).toEqual([{ id: A, savedAt: 4, connectionId: "c2", data: { text: "a2" } }]);
    // Nothing half written stays behind.
    expect(readdirSync(join(folder, "sql-query"))).toEqual([`${A}.json`]);
  });

  it("leaves out files it cannot read, without touching them", () => {
    call("tool-work-save", "sql-query", A, null, 1);
    writeFileSync(join(folder, "sql-query", `${B}.json`), "{ half");
    writeFileSync(join(folder, "sql-query", "notes.json"), "{}");

    expect(call("tool-work-list", "sql-query")).toHaveLength(1);
    expect(readdirSync(join(folder, "sql-query"))).toHaveLength(3);
  });

  it("refuses more than 20 MB, and keeps what was there", () => {
    call("tool-work-save", "sql-query", A, null, "small");
    expect(() => call("tool-work-save", "sql-query", A, null, "x".repeat(20_000_001))).toThrow(/20 MB/);
    expect(call("tool-work-list", "sql-query")).toMatchObject([{ data: "small" }]);
  });

  it("names no folders when the disk refuses", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Folders are in the way of the files.
    mkdirSync(join(folder, "sql-query", `${A}.json`), { recursive: true });
    for (const change of [() => call("tool-work-save", "sql-query", A, null, 1), () => call("tool-work-remove", "sql-query", A)]) {
      expect(change).toThrow(/^Dyno's data folder /);
      expect(change).not.toThrow(folder);
    }
  });

  it("takes only known tools and ids, from the main window", () => {
    expect(() => call("tool-work-list", "../..")).toThrow("Unknown tool");
    expect(() => call("tool-work-save", "sql-query", "../connections", null, {})).toThrow("Unknown saved work");
    expect(() => call("tool-work-remove", "sql-query", 1)).toThrow("Unknown saved work");
    for (const handler of handlers.values()) expect(() => handler({ sender: { id: 2 } }, "sql-query", A)).toThrow(/main window/);
  });
});
