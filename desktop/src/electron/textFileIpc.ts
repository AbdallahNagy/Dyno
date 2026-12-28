// IPC to open a text file and save it again, such as a .sql script. Only the main window may ask.
// Paths stay here. The renderer gets a name to show and an id that only ever means the file the user picked.
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import type { BrowserWindow, FileFilter, IpcMain, IpcMainInvokeEvent, OpenDialogOptions, SaveDialogOptions } from "electron";
import { plainFileName } from "./fileNames.js";

const MAX_BYTES = 5 * 1024 * 1024;

/** The kinds of file a tool may work with. The renderer names one; it cannot add its own. */
const KINDS: Record<string, FileFilter> = {
  sql: { name: "SQL files", extensions: ["sql"] },
};

export interface OpenedTextFile {
  id: string;
  name: string;
  /** Lines end with \n here, whatever the file uses. */
  content: string;
}

export interface TextFileIpcDeps {
  ipcMain: Pick<IpcMain, "handle">;
  getMainWindow: () => BrowserWindow | null;
  showOpenDialog(window: BrowserWindow, options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
  showSaveDialog(window: BrowserWindow, options: SaveDialogOptions): Promise<{ canceled: boolean; filePath?: string }>;
  sizeOf(path: string): Promise<number>;
  read(path: string): Promise<Buffer>;
  write(path: string, content: Buffer): Promise<void>;
}

type Encoding = "utf8" | "utf8-bom" | "utf16le" | "utf16be";

interface KnownFile {
  id: string;
  path: string;
  encoding: Encoding;
  lineEnd: "\n" | "\r\n";
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

function decode(bytes: Buffer): { text: string; encoding: Encoding } {
  if (bytes.subarray(0, 3).equals(UTF8_BOM)) return { text: bytes.toString("utf8", 3), encoding: "utf8-bom" };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: bytes.toString("utf16le", 2), encoding: "utf16le" };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf16be" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf8" };
  } catch {
    // Guessing would show the wrong letters, and saving would then write them to the file.
    throw new Error("This file is not saved as Unicode. Save it as UTF-8 in the editor that made it, then open it again.");
  }
}

function encode(text: string, encoding: Encoding): Buffer {
  switch (encoding) {
    case "utf16le":
      return Buffer.from(`\uFEFF${text}`, "utf16le");
    case "utf16be":
      return Buffer.from(`\uFEFF${text}`, "utf16le").swap16();
    case "utf8-bom":
      return Buffer.concat([UTF8_BOM, Buffer.from(text, "utf8")]);
    default: {
      // Without the mark, SQL Server Management Studio reads letters such as Arabic ones as something else.
      const bytes = Buffer.from(text, "utf8");
      return bytes.length === text.length ? bytes : Buffer.concat([UTF8_BOM, bytes]);
    }
  }
}

export function registerTextFileIpc(deps: TextFileIpcDeps) {
  const files = new Map<string, KnownFile>();

  const mainWindowFor = (event: IpcMainInvokeEvent) => {
    const window = deps.getMainWindow();
    if (!window || event.sender !== window.webContents) throw new Error("Files are only available from the main window");
    return window;
  };
  const filterFor = (kind: unknown) => {
    const filter = typeof kind === "string" && Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined;
    if (!filter) throw new Error("Unknown kind of file");
    return filter;
  };
  // One id per file, so that the renderer notices a file it already has open.
  const remember = (path: string, encoding: Encoding, lineEnd: KnownFile["lineEnd"]) => {
    const known = [...files.values()].find((file) => file.path.toLowerCase() === path.toLowerCase());
    const file = { id: known?.id ?? randomUUID(), path, encoding, lineEnd };
    files.set(file.id, file);
    return file.id;
  };
  const write = (file: Omit<KnownFile, "id">, content: string) =>
    deps.write(file.path, encode(content.replace(/\r\n?|\n/g, file.lineEnd), file.encoding));

  deps.ipcMain.handle("text-file-open", async (event, kind: unknown): Promise<OpenedTextFile | null> => {
    const window = mainWindowFor(event);
    const filter = filterFor(kind);
    const result = await deps.showOpenDialog(window, {
      properties: ["openFile"],
      filters: [filter, { name: "All files", extensions: ["*"] }],
    });
    const path = result.filePaths[0];
    if (result.canceled || !path) return null;
    if ((await deps.sizeOf(path)) > MAX_BYTES) throw new Error("This file is larger than 5 MB.");
    const { text, encoding } = decode(await deps.read(path));
    const id = remember(path, encoding, text.includes("\n") && !text.includes("\r\n") ? "\n" : "\r\n");
    return { id, name: basename(path), content: text.replace(/\r\n?/g, "\n") };
  });

  deps.ipcMain.handle("text-file-save", async (event, id: unknown, content: unknown): Promise<void> => {
    mainWindowFor(event);
    const file = typeof id === "string" ? files.get(id) : undefined;
    if (!file || typeof content !== "string") throw new Error("This file is not open");
    await write(file, content);
  });

  deps.ipcMain.handle(
    "text-file-save-as",
    async (event, kind: unknown, suggestedName: unknown, content: unknown): Promise<{ id: string; name: string } | null> => {
      const window = mainWindowFor(event);
      const filter = filterFor(kind);
      if (typeof suggestedName !== "string" || typeof content !== "string") throw new Error("A file needs a name and text");
      const result = await deps.showSaveDialog(window, { defaultPath: plainFileName(suggestedName), filters: [filter] });
      if (result.canceled || !result.filePath) return null;
      const path = result.filePath;
      const file = { path, encoding: "utf8", lineEnd: "\r\n" } as const;
      await write(file, content);
      return { id: remember(path, file.encoding, file.lineEnd), name: basename(path) };
    },
  );
}
