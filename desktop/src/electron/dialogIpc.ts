// IPC for native dialogs that built-in tools use. Only the main window may ask.
// The renderer never names a path: it gets back the folder the user picked, or hands over text to save where the
// user says.
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent, OpenDialogOptions, SaveDialogOptions } from "electron";

const MAX_TITLE_LENGTH = 200;
const MAX_FILE_NAME_LENGTH = 150;

export interface DialogIpcDeps {
  ipcMain: Pick<IpcMain, "handle">;
  getMainWindow: () => BrowserWindow | null;
  showOpenDialog(window: BrowserWindow, options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
  showSaveDialog(window: BrowserWindow, options: SaveDialogOptions): Promise<{ canceled: boolean; filePath?: string }>;
  writeText(path: string, content: string): Promise<void>;
}

/** The last segment of a suggested name, without characters Windows refuses. */
function plainFileName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? "";
  return last.replace(/[<>:"|?*\p{Cc}]/gu, "_").trim().slice(0, MAX_FILE_NAME_LENGTH) || "export.txt";
}

export function registerDialogIpc(deps: DialogIpcDeps) {
  const mainWindowFor = (event: IpcMainInvokeEvent) => {
    const window = deps.getMainWindow();
    if (!window || event.sender !== window.webContents) {
      throw new Error("Dialogs are only available from the main window");
    }
    return window;
  };

  deps.ipcMain.handle("dialog-choose-folder", async (event, title: unknown) => {
    const window = mainWindowFor(event);
    const text = typeof title === "string" && title.trim() ? title.trim().slice(0, MAX_TITLE_LENGTH) : "Choose a folder";
    const result = await deps.showOpenDialog(window, { title: text, properties: ["openDirectory", "createDirectory"] });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  deps.ipcMain.handle("dialog-save-text-file", async (event, suggestedName: unknown, content: unknown) => {
    const window = mainWindowFor(event);
    if (typeof suggestedName !== "string" || typeof content !== "string") {
      throw new Error("A file needs a name and text");
    }
    const name = plainFileName(suggestedName);
    const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1];
    const result = await deps.showSaveDialog(window, {
      defaultPath: name,
      ...(extension ? { filters: [{ name: `${extension.toUpperCase()} files`, extensions: [extension] }] } : {}),
    });
    if (result.canceled || !result.filePath) return false;
    await deps.writeText(result.filePath, content);
    return true;
  });
}
