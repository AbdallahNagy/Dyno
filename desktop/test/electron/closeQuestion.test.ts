import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { describe, expect, it, vi } from "vitest";

import { askBeforeCutOff } from "../../src/electron/closeQuestion";

describe("closing the window while data changes", () => {
  it.each([
    [0, false],
    [1, true],
  ])("answer %i closes: %s", (answer, closes) => {
    const webContents = new EventEmitter();
    const ask = vi.fn(() => answer);
    askBeforeCutOff({ webContents } as unknown as Pick<BrowserWindow, "webContents">, ask);
    // Electron closes the window after all when this event is prevented.
    const event = { preventDefault: vi.fn() };

    webContents.emit("will-prevent-unload", event);

    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ defaultId: 0, cancelId: 0, buttons: ["Keep Dyno open", "Close Dyno"] }));
    expect(event.preventDefault).toHaveBeenCalledTimes(closes ? 1 : 0);
  });
});
