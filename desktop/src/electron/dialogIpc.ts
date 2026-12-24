// IPC for native dialogs that built-in tools use. Only the main window may ask.
// The renderer gets back only the path the user picked; nothing here reads or writes files.
import type { BrowserWindow, IpcMain, OpenDialogOptions } from "electron";

const MAX_TITLE_LENGTH = 200;

export interface DialogIpcDeps {
  ipcMain: Pick<IpcMain, "handle">;
  getMainWindow: () => BrowserWindow | null;
  showOpenDialog(window: BrowserWindow, options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
}

export function registerDialogIpc(deps: DialogIpcDeps) {
  deps.ipcMain.handle("dialog-choose-folder", async (event, title: unknown) => {
    const window = deps.getMainWindow();
    if (!window || event.sender !== window.webContents) {
      throw new Error("Dialogs are only available from the main window");
    }
    const text = typeof title === "string" && title.trim() ? title.trim().slice(0, MAX_TITLE_LENGTH) : "Choose a folder";
    const result = await deps.showOpenDialog(window, { title: text, properties: ["openDirectory", "createDirectory"] });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
}
