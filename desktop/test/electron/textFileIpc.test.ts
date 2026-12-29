import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerTextFileIpc, type OpenedTextFile } from "../../src/electron/textFileIpc";

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

const handlers = new Map<string, Handler>();
const disk = new Map<string, Buffer>();
const mainContents = { id: 1 };
let picked: string | null;
let known: unknown;
const showOpenDialog = vi.fn(async () => ({ canceled: picked === null, filePaths: picked === null ? [] : [picked] }));
const showSaveDialog = vi.fn(async () => (picked === null ? { canceled: true } : { canceled: false, filePath: picked }));
const failure = (code: string) => Object.assign(new Error(`${code}: failed, open 'D:\\secret folder\\a.sql'`), { code });
const sizeOf = vi.fn(async (path: string) => disk.get(path)?.length ?? Promise.reject(failure("ENOENT")));
const read = vi.fn(async (path: string) => disk.get(path) ?? Promise.reject(failure("ENOENT")));
const write = vi.fn(async (path: string, content: Buffer) => void disk.set(path, content));

const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: mainContents }, ...args);
const open = async (path: string) => {
  picked = path;
  return (await call("text-file-open", "sql")) as OpenedTextFile;
};

beforeEach(() => {
  handlers.clear();
  disk.clear();
  vi.clearAllMocks();
  picked = null;
  known = undefined;
  start();
});

/** Also how a later session starts: only what was saved is left. */
function start() {
  registerTextFileIpc({
    ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) } as never,
    getMainWindow: () => ({ webContents: mainContents }) as never,
    showOpenDialog,
    showSaveDialog,
    sizeOf,
    read,
    write,
    known: { load: () => known, save: (files) => void (known = JSON.parse(JSON.stringify(files))) },
  });
}

describe("text files", () => {
  it("opens a file by name, without its path, and saves it back", async () => {
    disk.set("D:\\sql\\accounts.sql", Buffer.from("SELECT 1\r\nSELECT 2"));

    const file = await open("D:\\sql\\accounts.sql");
    expect(file).toEqual({ id: expect.any(String), name: "accounts.sql", version: expect.any(String), content: "SELECT 1\nSELECT 2" });
    expect(JSON.stringify(file)).not.toContain("D:");
    expect(showOpenDialog).toHaveBeenCalledWith(expect.anything(), {
      properties: ["openFile"],
      filters: [{ name: "SQL files", extensions: ["sql"] }, { name: "All files", extensions: ["*"] }],
    });

    await call("text-file-save", file.id, "SELECT 3\nSELECT 4", file.version);
    expect(disk.get("D:\\sql\\accounts.sql")!.toString()).toBe("SELECT 3\r\nSELECT 4");
    expect(showSaveDialog).not.toHaveBeenCalled();
  });

  it.each([
    ["UTF-8 with a mark", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("-- عميل\n")])],
    ["UTF-8 without one", Buffer.from("-- عميل\n")],
    ["UTF-16, as older SQL tools write", Buffer.from("\uFEFF-- عميل\r\n", "utf16le")],
    ["UTF-16 the other way round", Buffer.from("\uFEFF-- عميل\r\n", "utf16le").swap16()],
  ])("reads %s and writes it the same way", async (_name, bytes) => {
    disk.set("a.sql", Buffer.from(bytes));

    const file = await open("a.sql");
    expect(file.content).toBe("-- عميل\n");
    const version = await call("text-file-save", file.id, "-- 1", file.version);
    await call("text-file-save", file.id, file.content, version);

    expect(disk.get("a.sql")).toEqual(Buffer.from(bytes));
  });

  it("refuses text it would have to guess at, and very large files", async () => {
    disk.set("old.sql", Buffer.from([0x2d, 0x2d, 0xc7, 0xe1]));
    await expect(open("old.sql")).rejects.toThrow(/not saved as Unicode/);

    sizeOf.mockResolvedValueOnce(6 * 1024 * 1024);
    await expect(open("old.sql")).rejects.toThrow(/larger than 5 MB/);
  });

  it("saves under a new name with Windows line ends, and marks text that is not plain English", async () => {
    picked = "D:\\new.sql";
    const saved = (await call("text-file-save-as", "sql", "..\\Query 1.sql", "SELECT 1\nSELECT 2")) as OpenedTextFile;

    expect(showSaveDialog).toHaveBeenCalledWith(expect.anything(), { defaultPath: "Query 1.sql", filters: [{ name: "SQL files", extensions: ["sql"] }] });
    expect(saved.name).toBe("new.sql");
    expect(disk.get("D:\\new.sql")!.toString()).toBe("SELECT 1\r\nSELECT 2");

    await call("text-file-save", saved.id, "-- عميل", saved.version);
    expect(disk.get("D:\\new.sql")!.toString()).toBe("\uFEFF-- عميل");
  });

  it("gives a file the same id each time", async () => {
    disk.set("a.sql", Buffer.from("SELECT 1"));
    const first = await open("a.sql");
    expect((await open("a.sql")).id).toBe(first.id);
  });

  it("goes on with a file in a later session", async () => {
    disk.set("a.sql", Buffer.from("\uFEFFSELECT 1\n", "utf16le"));
    const { id, version } = await open("a.sql");

    start();
    await expect(call("text-file-reopen", id)).resolves.toEqual({ id, name: "a.sql", version, content: "SELECT 1\n" });
    await call("text-file-save", id, "SELECT 2\n", version);
    expect(disk.get("a.sql")!.toString("utf16le")).toBe("\uFEFFSELECT 2\n");

    disk.delete("a.sql");
    await expect(call("text-file-reopen", id)).resolves.toBeNull();
    await expect(call("text-file-reopen", "a.sql")).resolves.toBeNull();
  });

  it("does not write over a change that something else made, even after the file was read again", async () => {
    disk.set("a.sql", Buffer.from("SELECT 1"));
    const { id, version } = await open("a.sql");
    disk.set("a.sql", Buffer.from("SELECT 'theirs'"));

    const refused = "a.sql was changed since it was opened here. Use Save as… to keep both versions.";
    await expect(call("text-file-save", id, "SELECT 'mine'", version)).rejects.toThrow(refused);
    // Another tab opens the same file. That tab may save, this one still may not.
    const theirs = await open("a.sql");
    expect(theirs.id).toBe(id);
    await expect(call("text-file-save", id, "SELECT 'mine'", version)).rejects.toThrow(refused);
    await expect(call("text-file-save", id, "SELECT 'mine'")).rejects.toThrow(refused);
    expect(disk.get("a.sql")!.toString()).toBe("SELECT 'theirs'");
    await call("text-file-save", id, "SELECT 'theirs 2'", theirs.version);
    expect(disk.get("a.sql")!.toString()).toBe("SELECT 'theirs 2'");

    // The same text is no change, and a file that is gone holds nothing to lose.
    await call("text-file-save", id, "SELECT 'theirs 2'", version);
    disk.delete("a.sql");
    await call("text-file-save", id, "SELECT 'mine'", version);
    expect(disk.get("a.sql")!.toString()).toBe("SELECT 'mine'");
  });

  it("writes one version at a time", async () => {
    disk.set("a.sql", Buffer.from("SELECT 1"));
    const { id, version } = await open("a.sql");
    let finish!: () => void;
    write.mockImplementationOnce(async (path, content) => {
      await new Promise<void>((resolve) => (finish = resolve));
      disk.set(path, content);
    });

    const first = call("text-file-save", id, "SELECT 'first'", version);
    const second = call("text-file-save", id, "SELECT 'second'", version);
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
    finish();
    await first;
    // It is based on what was there before the first one.
    await expect(second).rejects.toThrow(/was changed/);
    expect(disk.get("a.sql")!.toString()).toBe("SELECT 'first'");
  });

  it("reads a file again only after a save of it ended", async () => {
    disk.set("a.sql", Buffer.from("SELECT 1"));
    const { id, version } = await open("a.sql");
    let finish!: () => void;
    write.mockImplementationOnce(async (path, content) => {
      await new Promise<void>((resolve) => (finish = resolve));
      disk.set(path, content);
    });
    const saving = call("text-file-save", id, "SELECT 2", version);
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
    const opened = open("a.sql");
    const reopened = call("text-file-reopen", id);
    finish();

    const saved = await saving;
    expect(await opened).toMatchObject({ content: "SELECT 2", version: saved });
    expect(await reopened).toMatchObject({ content: "SELECT 2", version: saved });
  });

  it("keeps a file it cannot reach now, and names no folders in errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    disk.set("D:\\secret folder\\a.sql", Buffer.from("SELECT 1"));
    const { id, version } = await open("D:\\secret folder\\a.sql");

    sizeOf.mockRejectedValueOnce(failure("ETIMEDOUT"));
    await expect(call("text-file-reopen", id)).rejects.toThrow("a.sql could not be reached (ETIMEDOUT).");
    // Not knowing what it holds is no reason to write over it.
    read.mockRejectedValueOnce(failure("EBUSY"));
    await expect(call("text-file-save", id, "x", version)).rejects.toThrow("Another program is using a.sql.");
    write.mockRejectedValueOnce(failure("EPERM"));
    await expect(call("text-file-save", id, "x", version)).rejects.toThrow("a.sql is read-only, or you have no access to it.");
    write.mockRejectedValueOnce(failure("ENOSPC"));
    await expect(call("text-file-save-as", "sql", "a.sql", "x")).rejects.toThrow("The disk is full.");
    expect(disk.get("D:\\secret folder\\a.sql")!.toString()).toBe("SELECT 1");
  });

  it("starts without files when what it remembered is damaged", async () => {
    known = [{ id: "x", path: 1 }, null, { id: "y", path: "a.sql", encoding: "latin1", lineEnd: "\n" }];
    start();
    for (const id of ["x", "y"]) await expect(call("text-file-save", id, "x")).rejects.toThrow(/not open/);
  });

  it("does nothing when the user cancels", async () => {
    await expect(call("text-file-open", "sql")).resolves.toBeNull();
    await expect(call("text-file-save-as", "sql", "a.sql", "x")).resolves.toBeNull();
    expect(disk.size).toBe(0);
  });

  it("writes only to files the user picked, and only for the main window", async () => {
    await expect(call("text-file-save", "D:\\other.sql", "x")).rejects.toThrow(/not open/);
    await expect(call("text-file-open", "exe")).rejects.toThrow(/Unknown kind/);
    await expect(call("text-file-open", "constructor")).rejects.toThrow(/Unknown kind/);
    for (const channel of handlers.keys()) {
      await expect(handlers.get(channel)!({ sender: { id: 2 } }, "sql", "a", "b")).rejects.toThrow(/main window/);
    }
    expect(disk.size).toBe(0);
  });
});
