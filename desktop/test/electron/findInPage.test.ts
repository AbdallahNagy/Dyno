import { describe, expect, it, vi } from "vitest";
import {
  FIND_TEXT_MAX_LENGTH,
  FOUND_IN_PAGE_CHANNEL,
  registerFindInPageIpc,
} from "../../src/electron/findInPage";

type Handler = (event: unknown, ...args: unknown[]) => unknown;

function fakeWebContents() {
  const listeners = new Map<string, (event: unknown, result: unknown) => void>();
  let destroyed = false;
  return {
    findInPage: vi.fn(() => 7),
    stopFindInPage: vi.fn(),
    send: vi.fn(),
    isDestroyed: () => destroyed,
    destroy: () => {
      destroyed = true;
    },
    on: vi.fn((event: string, listener: (event: unknown, result: unknown) => void) => {
      listeners.set(event, listener);
    }),
    emit: (event: string, result: unknown) => listeners.get(event)?.({}, result),
  };
}

function setup() {
  const handlers = new Map<string, Handler>();
  const contents = fakeWebContents();
  const service = registerFindInPageIpc({
    ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) } as never,
    getMainWindow: () => ({ webContents: contents }),
  });
  const call = async (channel: string, sender: unknown, ...args: unknown[]) =>
    handlers.get(channel)!({ sender }, ...args);
  return { call, contents, service, handlers };
}

describe("find in page IPC", () => {
  it("starts a case-insensitive search in the main window and returns the request id", async () => {
    const { call, contents } = setup();
    await expect(call("find-in-page", contents, "Account", { forward: true, findNext: true })).resolves.toBe(7);
    expect(contents.findInPage).toHaveBeenCalledWith("Account", {
      forward: true,
      findNext: true,
      matchCase: false,
    });
  });

  it("continues a search backwards", async () => {
    const { call, contents } = setup();
    await call("find-in-page", contents, "account", { forward: false, findNext: false });
    expect(contents.findInPage).toHaveBeenCalledWith("account", {
      forward: false,
      findNext: false,
      matchCase: false,
    });
  });

  it("stops the search and clears the highlights", async () => {
    const { call, contents } = setup();
    await call("stop-find-in-page", contents, "clearSelection");
    expect(contents.stopFindInPage).toHaveBeenCalledWith("clearSelection");
  });

  it("rejects a sender other than the main window on every channel", async () => {
    const { call, contents, handlers } = setup();
    for (const channel of handlers.keys()) {
      await expect(call(channel, { id: 2 }, "account", { forward: true, findNext: true })).rejects.toThrow(
        /main window/,
      );
    }
    expect(contents.findInPage).not.toHaveBeenCalled();
    expect(contents.stopFindInPage).not.toHaveBeenCalled();
  });

  it.each([
    ["a number", 42],
    ["empty text", ""],
    ["text over the limit", "x".repeat(FIND_TEXT_MAX_LENGTH + 1)],
  ])("refuses %s as find text", async (_label, text) => {
    const { call, contents } = setup();
    await expect(call("find-in-page", contents, text, { forward: true, findNext: true })).rejects.toThrow(
      /Find text/,
    );
    expect(contents.findInPage).not.toHaveBeenCalled();
  });

  it.each([
    ["missing options", undefined],
    ["a non-boolean direction", { forward: "yes", findNext: true }],
    ["a missing findNext", { forward: true }],
  ])("refuses %s", async (_label, options) => {
    const { call, contents } = setup();
    await expect(call("find-in-page", contents, "account", options)).rejects.toThrow(/Find options/);
    expect(contents.findInPage).not.toHaveBeenCalled();
  });

  it("accepts text at the length limit", async () => {
    const { call, contents } = setup();
    await call("find-in-page", contents, "x".repeat(FIND_TEXT_MAX_LENGTH), { forward: true, findNext: true });
    expect(contents.findInPage).toHaveBeenCalledOnce();
  });

  it("refuses an unknown stop action", async () => {
    const { call, contents } = setup();
    await expect(call("stop-find-in-page", contents, "selectAll")).rejects.toThrow(/Stop action/);
    expect(contents.stopFindInPage).not.toHaveBeenCalled();
  });

  it("forwards each found-in-page result to the renderer without the selection area", () => {
    const { contents, service } = setup();
    service.attach(contents as never);
    contents.emit("found-in-page", {
      requestId: 7,
      activeMatchOrdinal: 2,
      matches: 5,
      selectionArea: { x: 1, y: 2, width: 3, height: 4 },
      finalUpdate: true,
    });
    expect(contents.send).toHaveBeenCalledWith(FOUND_IN_PAGE_CHANNEL, {
      requestId: 7,
      activeMatchOrdinal: 2,
      matches: 5,
      finalUpdate: true,
    });
  });

  it("does not forward results to a destroyed window", () => {
    const { contents, service } = setup();
    service.attach(contents as never);
    contents.destroy();
    contents.emit("found-in-page", { requestId: 1, activeMatchOrdinal: 1, matches: 1, finalUpdate: true });
    expect(contents.send).not.toHaveBeenCalled();
  });
});
