// IPC to open a text file and save it again, such as a .sql script. Only the main window may ask.
// Paths stay here. The renderer gets a name to show and an id that only ever means the file the user picked.
import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";
import type { BrowserWindow, FileFilter, IpcMain, IpcMainInvokeEvent, OpenDialogOptions, SaveDialogOptions } from "electron";
import { plainFileError } from "./fileErrors.js";
import { plainFileName } from "./fileNames.js";

const MAX_BYTES = 5 * 1024 * 1024;

/** The kinds of file a tool may work with. The renderer names one; it cannot add its own. */
const KINDS: Record<string, FileFilter> = {
  sql: { name: "SQL files", extensions: ["sql"] },
};

export interface OpenedTextFile {
  id: string;
  name: string;
  /**
   * Says what the file held. Whoever saves gives back the version its text came from, so that a change made in the
   * meantime is noticed, even when something else in Dyno has read the file again since.
   */
  version: string;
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

/** "utf8-auto" is a new or plain English file, which gets a mark once it holds other letters. "utf8" never gets one. */
const ENCODINGS = ["utf8-auto", "utf8", "utf8-bom", "utf16le", "utf16be"] as const;
type Encoding = (typeof ENCODINGS)[number];

const MOST_KNOWN_FILES = 500;

export interface KnownFile {
  id: string;
  path: string;
  encoding: Encoding;
  lineEnd: "\n" | "\r\n";
}

const versionOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === "ENOENT";

function isKnownFile(value: unknown): value is KnownFile {
  const file = value as Partial<KnownFile> | null;
  return (
    typeof file?.id === "string" &&
    typeof file.path === "string" &&
    (ENCODINGS as readonly unknown[]).includes(file.encoding) &&
    ["\n", "\r\n"].includes(file.lineEnd as string)
  );
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const isPlainEnglish = (text: string, bytes: Buffer) => bytes.length === text.length;

function decode(bytes: Buffer): { text: string; encoding: Encoding } {
  if (bytes.subarray(0, 3).equals(UTF8_BOM)) return { text: bytes.toString("utf8", 3), encoding: "utf8-bom" };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: bytes.toString("utf16le", 2), encoding: "utf16le" };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf16be" };
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text, encoding: isPlainEnglish(text, bytes) ? "utf8-auto" : "utf8" };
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
    case "utf8":
      return Buffer.from(text, "utf8");
    case "utf8-auto": {
      // Without the mark, SQL Server Management Studio reads letters such as Arabic ones as something else.
      const bytes = Buffer.from(text, "utf8");
      return isPlainEnglish(text, bytes) ? bytes : Buffer.concat([UTF8_BOM, bytes]);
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
  const remember = ({ path, encoding, lineEnd }: Omit<KnownFile, "id">) => {
    const known = [...files.values()].find((file) => file.path.toLowerCase() === path.toLowerCase());
    const file = { id: known?.id ?? randomUUID(), path, encoding, lineEnd };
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
    const id = remember({ path, encoding, lineEnd: text.includes("\n") && !text.includes("\r\n") ? "\n" : "\r\n" });
    return { id, name: basename(path), version: versionOf(bytes), content: text.replace(/\r\n?/g, "\n") };
  };
  const bytesOf = (file: Omit<KnownFile, "id">, content: string) =>
    encode(content.replace(/\r\n?|\n/g, file.lineEnd), file.encoding);

  // Two saves of one file must not run at the same time, or the older text could land last.
  const writing = new Map<string, Promise<unknown>>();
  const inTurn = async <T>(path: string, work: () => Promise<T>): Promise<T> => {
    const key = path.toLowerCase();
    const turn = (writing.get(key) ?? Promise.resolve()).then(work, work);
    writing.set(key, turn);
    try {
      return await turn;
    } catch (error) {
      throw plainFileError(error, basename(path));
    } finally {
      if (writing.get(key) === turn) writing.delete(key);
    }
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
    try {
      return await read(path);
    } catch (error) {
      throw plainFileError(error, basename(path));
    }
  });

  // For work that goes on in a later session. Null when the file is gone or was never picked.
  deps.ipcMain.handle("text-file-reopen", async (event, id: unknown): Promise<OpenedTextFile | null> => {
    mainWindowFor(event);
    const file = typeof id === "string" ? files.get(id) : undefined;
    if (!file) return null;
    try {
      return await read(file.path);
    } catch (error) {
      if (isMissing(error)) return null;
      throw plainFileError(error, basename(file.path));
    }
  });

  // `version` is what the text was based on. Gives back the version it became.
  deps.ipcMain.handle("text-file-save", async (event, id: unknown, content: unknown, version: unknown): Promise<string> => {
    mainWindowFor(event);
    const file = typeof id === "string" ? files.get(id) : undefined;
    if (!file || typeof content !== "string") throw new Error("This file is not open. Use Save as… instead.");
    return inTurn(file.path, async () => {
      const onDisk = await deps.read(file.path).catch((error: unknown) => {
        // A file that is gone holds nothing to lose. One that cannot be read might.
        if (isMissing(error)) return null;
        throw error;
      });
      const bytes = bytesOf(file, content);
      if (onDisk?.equals(bytes)) return versionOf(bytes);
      if (onDisk && versionOf(onDisk) !== version) {
        throw new Error(`${basename(file.path)} was changed since it was opened here. Use Save as… to keep both versions.`);
      }
      await deps.write(file.path, bytes);
      return versionOf(bytes);
    });
  });

  deps.ipcMain.handle(
    "text-file-save-as",
    async (event, kind: unknown, suggestedName: unknown, content: unknown): Promise<Omit<OpenedTextFile, "content"> | null> => {
      const window = mainWindowFor(event);
      const filter = filterFor(kind);
      if (typeof suggestedName !== "string" || typeof content !== "string") throw new Error("A file needs a name and text");
      const result = await deps.showSaveDialog(window, { defaultPath: plainFileName(suggestedName), filters: [filter] });
      if (result.canceled || !result.filePath) return null;
      const file = { path: result.filePath, encoding: "utf8-auto", lineEnd: "\r\n" } as const;
      const bytes = bytesOf(file, content);
      await inTurn(file.path, () => deps.write(file.path, bytes));
      return { id: remember(file), name: basename(file.path), version: versionOf(bytes) };
    },
  );
}
