// IPC for native dialogs that built-in tools use. Only the main window may ask.
// Folder picks return a path. File open and save return content, never a path.
import type { BrowserWindow, IpcMain, OpenDialogOptions, SaveDialogOptions } from "electron";

const MAX_TITLE_LENGTH = 200;
const MAX_OPEN_FILE_BYTES = 20 * 1024 * 1024;

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface OpenedTextFile {
  name: string;
  content: string;
}

export interface DialogIpcDeps {
  ipcMain: Pick<IpcMain, "handle">;
  getMainWindow: () => BrowserWindow | null;
  showOpenDialog(window: BrowserWindow, options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
  showSaveDialog(window: BrowserWindow, options: SaveDialogOptions): Promise<{ canceled: boolean; filePath?: string }>;
  files: {
    size(path: string): Promise<number>;
    readText(path: string): Promise<string>;
    writeText(path: string, content: string): Promise<void>;
  };
}

export function registerDialogIpc(deps: DialogIpcDeps) {
  deps.ipcMain.handle("dialog-choose-folder", async (event, title: unknown) => {
    const window = mainWindowFor(deps, event.sender);
    const text = dialogTitle(title, "Choose a folder");
    const result = await deps.showOpenDialog(window, { title: text, properties: ["openDirectory", "createDirectory"] });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  deps.ipcMain.handle("dialog-open-text-file", async (event, request: unknown) => {
    const window = mainWindowFor(deps, event.sender);
    const options = readOpenRequest(request);
    const result = await deps.showOpenDialog(window, {
      title: options.title,
      properties: ["openFile"],
      filters: options.filters,
    });
    const path = result.canceled ? null : result.filePaths[0] ?? null;
    if (!path) return null;
    if ((await deps.files.size(path)) > MAX_OPEN_FILE_BYTES) {
      return { error: "File is larger than 20 MB" };
    }
    return { name: fileNameOf(path), content: await deps.files.readText(path) };
  });

  deps.ipcMain.handle("dialog-save-text-file", async (event, request: unknown) => {
    const window = mainWindowFor(deps, event.sender);
    const options = readSaveRequest(request);
    const result = await deps.showSaveDialog(window, {
      title: options.title,
      defaultPath: options.suggestedName,
      filters: options.filters,
    });
    if (result.canceled || !result.filePath) return false;
    await deps.files.writeText(result.filePath, options.content);
    return true;
  });
}

function mainWindowFor(deps: DialogIpcDeps, sender: unknown): BrowserWindow {
  const window = deps.getMainWindow();
  if (!window || sender !== window.webContents) {
    throw new Error("Dialogs are only available from the main window");
  }
  return window;
}

function dialogTitle(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, MAX_TITLE_LENGTH) : fallback;
}

function readOpenRequest(value: unknown): { title: string; filters: FileFilter[] } {
  const record = isRecord(value) ? value : {};
  return {
    title: dialogTitle(record.title, "Open file"),
    filters: parseFileFilters(record.filters),
  };
}

function readSaveRequest(value: unknown): {
  title: string;
  suggestedName: string;
  content: string;
  filters: FileFilter[];
} {
  if (!isRecord(value) || typeof value.content !== "string") {
    throw new Error("File content must be text");
  }
  return {
    title: dialogTitle(value.title, "Save file"),
    suggestedName: plainFileName(value.suggestedName),
    content: value.content,
    filters: parseFileFilters(value.filters),
  };
}

function parseFileFilters(value: unknown): FileFilter[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): FileFilter[] => {
    if (!isRecord(entry) || typeof entry.name !== "string" || !Array.isArray(entry.extensions)) return [];
    const extensions = entry.extensions.filter(
      (ext): ext is string => typeof ext === "string" && /^([A-Za-z0-9]+|\*)$/.test(ext),
    );
    return extensions.length > 0 ? [{ name: entry.name, extensions }] : [];
  });
}

function plainFileName(value: unknown): string {
  const name = typeof value === "string" ? (value.split(/[\\/]/).pop() ?? "") : "";
  return name.trim() || "untitled.txt";
}

function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
