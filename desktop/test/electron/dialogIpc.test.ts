import { describe, expect, it, vi } from "vitest";
import { registerDialogIpc } from "../../src/electron/dialogIpc";

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

function setup(result: { canceled: boolean; filePaths: string[] }, saved: { canceled: boolean; filePath?: string } = { canceled: true }) {
  const handlers = new Map<string, Handler>();
  const mainContents = { id: 1 };
  const showOpenDialog = vi.fn(async () => result);
  const showSaveDialog = vi.fn(async () => saved);
  const writeText = vi.fn(async () => undefined);
  registerDialogIpc({
    ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) } as never,
    getMainWindow: () => ({ webContents: mainContents }) as never,
    showOpenDialog,
    showSaveDialog,
    writeText,
  });
  const call = (sender: unknown, ...args: unknown[]) => handlers.get("dialog-choose-folder")!({ sender }, ...args);
  const save = (sender: unknown, ...args: unknown[]) => handlers.get("dialog-save-text-file")!({ sender }, ...args);
  return { call, save, mainContents, showOpenDialog, showSaveDialog, writeText };
}

describe("dialog IPC", () => {
  it("returns the folder the user picked", async () => {
    const { call, mainContents, showOpenDialog } = setup({ canceled: false, filePaths: ["C:\\src\\Model"] });

    await expect(call(mainContents, "Choose the project folder")).resolves.toBe("C:\\src\\Model");
    expect(showOpenDialog).toHaveBeenCalledWith(expect.anything(), {
      title: "Choose the project folder",
      properties: ["openDirectory", "createDirectory"],
    });
  });

  it("returns null when the user cancels", async () => {
    const { call, mainContents } = setup({ canceled: true, filePaths: [] });

    await expect(call(mainContents, "Choose")).resolves.toBeNull();
  });

  it("uses a default title for a missing or odd one", async () => {
    const { call, mainContents, showOpenDialog } = setup({ canceled: true, filePaths: [] });

    await call(mainContents, 42);

    expect(showOpenDialog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ title: "Choose a folder" }));
  });

  it("rejects a foreign sender", async () => {
    const { call, showOpenDialog } = setup({ canceled: false, filePaths: ["C:\\x"] });

    await expect(call({ id: 2 }, "Choose")).rejects.toThrow(/main window/);
    expect(showOpenDialog).not.toHaveBeenCalled();
  });
});

describe("saving text", () => {
  const nothing = { canceled: true, filePaths: [] };

  it("writes the text where the user chose", async () => {
    const { save, mainContents, showSaveDialog, writeText } = setup(nothing, { canceled: false, filePath: "D:\\out.csv" });

    await expect(save(mainContents, "results.csv", "a,b")).resolves.toBe(true);

    expect(showSaveDialog).toHaveBeenCalledWith(expect.anything(), {
      defaultPath: "results.csv",
      filters: [{ name: "CSV files", extensions: ["csv"] }],
    });
    expect(writeText).toHaveBeenCalledWith("D:\\out.csv", "a,b");
  });

  it("writes nothing when the user cancels", async () => {
    const { save, mainContents, writeText } = setup(nothing);

    await expect(save(mainContents, "results.csv", "a,b")).resolves.toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("does not let the caller choose the folder", async () => {
    const { save, mainContents, showSaveDialog } = setup(nothing);

    await save(mainContents, "..\\..\\Startup\\a:b.csv", "x");
    expect(showSaveDialog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ defaultPath: "a_b.csv" }));
  });

  it("rejects a foreign sender and anything that is not text", async () => {
    const { save, mainContents, showSaveDialog } = setup(nothing);

    await expect(save({ id: 2 }, "a.csv", "x")).rejects.toThrow(/main window/);
    await expect(save(mainContents, "a.csv", { a: 1 })).rejects.toThrow(/name and text/);
    expect(showSaveDialog).not.toHaveBeenCalled();
  });
});
