// IPC to open a text file and save it again, such as a .sql script. Only the main window may ask.
// Paths stay here. The renderer gets a name to show and an id that only ever means the file the user picked.
import { createHash, randomUUID } from "node:crypto";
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
  /** The files of earlier sessions, so that saved work can go on with them. Newest last. */
  known: { load(): unknown; save(files: KnownFile[]): void };
}

type Encoding = "utf8" | "utf8-bom" | "utf16le" | "utf16be";

const MOST_KNOWN_FILES = 500;

export interface KnownFile {
  id: string;
  path: string;
  encoding: Encoding;
  lineEnd: "\n" | "\r\n";
  /** What Dyno last read or wrote. Something else on disk is a change made elsewhere, which must not be lost. */
  hash: string;
}

const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function isKnownFile(value: unknown): value is KnownFile {
  const file = value as Partial<KnownFile> | null;
  return (
    typeof file?.id === "string" &&
    typeof file.path === "string" &&
    typeof file.hash === "string" &&
    ["utf8", "utf8-bom", "utf16le", "utf16be"].includes(file.encoding as string) &&
    ["\n", "\r\n"].includes(file.lineEnd as string)
  );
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
  const loaded = deps.known.load();
  const files = new Map((Array.isArray(loaded) ? loaded : []).filter(isKnownFile).map((file) => [file.id, file]));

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
  const remember = ({ path, encoding, lineEnd }: Omit<KnownFile, "id" | "hash">, bytes: Buffer) => {
    const known = [...files.values()].find((file) => file.path.toLowerCase() === path.toLowerCase());
    const file = { id: known?.id ?? randomUUID(), path, encoding, lineEnd, hash: hashOf(bytes) };
    files.delete(file.id);
    files.set(file.id, file);
    try {
      deps.known.save([...files.values()].slice(-MOST_KNOWN_FILES));
    } catch (error) {
      // The file itself is fine. Only the next session will not know it.
      console.error("Failed to remember an opened file:", error);
    }
    return file.id;
  };
  const read = async (path: string): Promise<OpenedTextFile> => {
    if ((await deps.sizeOf(path)) > MAX_BYTES) throw new Error("This file is larger than 5 MB.");
    const bytes = await deps.read(path);
    const { text, encoding } = decode(bytes);
    const id = remember({ path, encoding, lineEnd: text.includes("\n") && !text.includes("\r\n") ? "\n" : "\r\n" }, bytes);
    return { id, name: basename(path), content: text.replace(/\r\n?/g, "\n") };
  };
  const write = async (file: Omit<KnownFile, "id" | "hash">, content: string) => {
    const bytes = encode(content.replace(/\r\n?|\n/g, file.lineEnd), file.encoding);
    await deps.write(file.path, bytes);
    return remember(file, bytes);
  };

  deps.ipcMain.handle("text-file-open", async (event, kind: unknown): Promise<OpenedTextFile | null> => {
    const window = mainWindowFor(event);
    const filter = filterFor(kind);
    const result = await deps.showOpenDialog(window, {
      properties: ["openFile"],
      filters: [filter, { name: "All files", extensions: ["*"] }],
    });
    const path = result.filePaths[0];
    if (result.canceled || !path) return null;
    return read(path);
  });

  // For work that goes on in a later session. Null when the file is gone or was never picked.
  deps.ipcMain.handle("text-file-reopen", async (event, id: unknown): Promise<OpenedTextFile | null> => {
    mainWindowFor(event);
    const file = typeof id === "string" ? files.get(id) : undefined;
    if (!file) return null;
    try {
      return await read(file.path);
    } catch {
      return null;
    }
  });

  deps.ipcMain.handle("text-file-save", async (event, id: unknown, content: unknown): Promise<void> => {
    mainWindowFor(event);
    const file = typeof id === "string" ? files.get(id) : undefined;
    if (!file || typeof content !== "string") throw new Error("This file is not open. Use Save as… instead.");
    const onDisk = await deps.read(file.path).catch(() => null);
    if (onDisk && hashOf(onDisk) !== file.hash) {
      throw new Error(`${basename(file.path)} was changed outside Dyno. Use Save as… to keep both versions.`);
    }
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
      return { id: await write({ path, encoding: "utf8", lineEnd: "\r\n" }, content), name: basename(path) };
    },
  );
}
