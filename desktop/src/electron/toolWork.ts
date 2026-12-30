// Unfinished work of the built-in tools, so that it is there again the next time a tool opens. One file for each tool
// tab, in <data folder>/tool-work/<tool id>/. What is in it is the tool's own business. See docs/saved-work.md.
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import { plainFileError } from "./fileErrors.js";
import { readJsonFile, writeJsonFile } from "./jsonFile.js";

const MAX_CHARACTERS = 20_000_000;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const EXTENSION = ".json";

export interface ToolWork {
  id: string;
  /** Milliseconds since 1970. */
  savedAt: number;
  /** The environment the tab worked against. */
  connectionId: string | null;
  data: unknown;
}

function inDataFolder(change: () => void): void {
  try {
    change();
  } catch (error) {
    throw plainFileError(error, "Dyno's data folder");
  }
}

export function createToolWorkStore(folder: string, now: () => number = Date.now) {
  const pathOf = (toolId: string, id: string) => join(folder, toolId, id + EXTENSION);

  return {
    /** Newest first. A file that cannot be read is left alone and left out. */
    list(toolId: string): ToolWork[] {
      let names: string[];
      try {
        names = readdirSync(join(folder, toolId));
      } catch {
        return [];
      }
      const works: ToolWork[] = [];
      for (const name of names) {
        const id = name.endsWith(EXTENSION) ? name.slice(0, -EXTENSION.length) : "";
        if (!ID.test(id)) continue;
        const file = readJsonFile(pathOf(toolId, id)) as Partial<ToolWork> | null | undefined;
        if (typeof file?.savedAt !== "number") continue;
        works.push({ id, savedAt: file.savedAt, connectionId: typeof file.connectionId === "string" ? file.connectionId : null, data: file.data });
      }
      return works.sort((a, b) => b.savedAt - a.savedAt);
    },

    save(toolId: string, id: string, connectionId: string | null, data: unknown): void {
      if ((JSON.stringify(data) ?? "").length > MAX_CHARACTERS) throw new Error("This is larger than 20 MB.");
      inDataFolder(() => writeJsonFile(pathOf(toolId, id), { savedAt: now(), connectionId, data }));
    },

    remove(toolId: string, id: string): void {
      inDataFolder(() => rmSync(pathOf(toolId, id), { force: true }));
    },
  };
}

export interface ToolWorkIpcDeps {
  ipcMain: Pick<IpcMain, "handle">;
  getMainWindow: () => BrowserWindow | null;
  toolIds: readonly string[];
  store: ReturnType<typeof createToolWorkStore>;
}

export function registerToolWorkIpc({ ipcMain, getMainWindow, toolIds, store }: ToolWorkIpcDeps) {
  const toolFor = (event: IpcMainInvokeEvent, toolId: unknown): string => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) throw new Error("Saved work is only available from the main window");
    if (typeof toolId !== "string" || !toolIds.includes(toolId)) throw new Error("Unknown tool");
    return toolId;
  };
  // Both ids become part of a path.
  const checkedId = (id: unknown): string => {
    if (typeof id !== "string" || !ID.test(id)) throw new Error("Unknown saved work");
    return id;
  };

  ipcMain.handle("tool-work-list", (event, toolId: unknown) => store.list(toolFor(event, toolId)));
  ipcMain.handle("tool-work-save", (event, toolId: unknown, id: unknown, connectionId: unknown, data: unknown) =>
    store.save(toolFor(event, toolId), checkedId(id), typeof connectionId === "string" ? connectionId : null, data));
  ipcMain.handle("tool-work-remove", (event, toolId: unknown, id: unknown) => store.remove(toolFor(event, toolId), checkedId(id)));
}
