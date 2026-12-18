// IPC for Find in tab (Ctrl+F). The renderer asks; Chromium's own find highlights the matches,
// and each result goes back to the renderer for the "n of m" count. Only the main window may ask.
import type { IpcMain, IpcMainInvokeEvent, WebContents } from "electron";

export const FIND_IN_PAGE_CHANNEL = "find-in-page";
export const STOP_FIND_IN_PAGE_CHANNEL = "stop-find-in-page";
export const FOUND_IN_PAGE_CHANNEL = "found-in-page-result";

/** Longest text the find bar may search for. */
export const FIND_TEXT_MAX_LENGTH = 1000;

const STOP_ACTIONS = ["clearSelection", "keepSelection", "activateSelection"] as const;
export type StopFindAction = (typeof STOP_ACTIONS)[number];

export interface FindInPageOptions {
  /** False searches backwards. */
  forward: boolean;
  /** True starts a new search; false moves to the next or previous match of the current one. */
  findNext: boolean;
}

/** What the renderer receives. Mirrors FindInPageResult in src/ui/platform/desktopBridge.ts. */
export interface FindInPageResult {
  requestId: number;
  activeMatchOrdinal: number;
  matches: number;
  finalUpdate: boolean;
}

type FindWebContents = Pick<WebContents, "findInPage" | "stopFindInPage" | "send" | "isDestroyed" | "on">;

export interface FindInPageIpcDeps {
  ipcMain: Pick<IpcMain, "handle">;
  getMainWindow: () => { webContents: unknown } | null;
}

export function parseFindText(value: unknown): string {
  if (typeof value !== "string") throw new Error("Find text must be a string");
  if (value.length === 0) throw new Error("Find text must not be empty");
  if (value.length > FIND_TEXT_MAX_LENGTH) {
    throw new Error(`Find text must be at most ${FIND_TEXT_MAX_LENGTH} characters`);
  }
  return value;
}

export function parseFindOptions(value: unknown): FindInPageOptions {
  if (typeof value !== "object" || value === null) throw new Error("Find options must be an object");
  const { forward, findNext } = value as Record<string, unknown>;
  if (typeof forward !== "boolean" || typeof findNext !== "boolean") {
    throw new Error("Find options forward and findNext must be true or false");
  }
  return { forward, findNext };
}

export function parseStopAction(value: unknown): StopFindAction {
  if (typeof value !== "string" || !(STOP_ACTIONS as readonly string[]).includes(value)) {
    throw new Error("Stop action must be clearSelection, keepSelection, or activateSelection");
  }
  return value as StopFindAction;
}

export function registerFindInPageIpc(deps: FindInPageIpcDeps) {
  const { ipcMain } = deps;

  function mainContents(event: IpcMainInvokeEvent): FindWebContents {
    const window = deps.getMainWindow();
    if (!window || event.sender !== window.webContents) {
      throw new Error("Find in tab is only available from the main window");
    }
    return event.sender as FindWebContents;
  }

  ipcMain.handle(FIND_IN_PAGE_CHANNEL, (event, text: unknown, options: unknown) => {
    const contents = mainContents(event);
    const parsedText = parseFindText(text);
    const parsedOptions = parseFindOptions(options);
    // Matching is always case-insensitive in v1.
    return contents.findInPage(parsedText, { ...parsedOptions, matchCase: false });
  });

  ipcMain.handle(STOP_FIND_IN_PAGE_CHANNEL, (event, action: unknown) => {
    const contents = mainContents(event);
    contents.stopFindInPage(parseStopAction(action));
  });

  return {
    /** Forwards Chromium's find results from the main window to its renderer. */
    attach(contents: FindWebContents): void {
      contents.on("found-in-page", (_event, result) => {
        if (contents.isDestroyed()) return;
        const forwarded: FindInPageResult = {
          requestId: result.requestId,
          activeMatchOrdinal: result.activeMatchOrdinal,
          matches: result.matches,
          finalUpdate: result.finalUpdate,
        };
        contents.send(FOUND_IN_PAGE_CHANNEL, forwarded);
      });
    },
  };
}
