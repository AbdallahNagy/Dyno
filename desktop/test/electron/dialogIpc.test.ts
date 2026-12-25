import { describe, expect, it, vi } from "vitest";
import { registerDialogIpc } from "../../src/electron/dialogIpc";

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

function setup(options: {
  open?: { canceled: boolean; filePaths: string[] };
  save?: { canceled: boolean; filePath?: string };
  size?: number;
  content?: string;
} = {}) {
  const handlers = new Map<string, Handler>();
  const mainContents = { id: 1 };
  const showOpenDialog = vi.fn(async () => options.open ?? { canceled: true, filePaths: [] });
  const showSaveDialog = vi.fn(async () => options.save ?? { canceled: true });
  const files = {
    size: vi.fn(async () => options.size ?? 12),
    readText: vi.fn(async () => options.content ?? "{}"),
    writeText: vi.fn(async () => undefined),
  };
  registerDialogIpc({
    ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) } as never,
    getMainWindow: () => ({ webContents: mainContents }) as never,
    showOpenDialog,
    showSaveDialog,
    files,
  });
  const call = (channel: string, sender: unknown, ...args: unknown[]) =>
    handlers.get(channel)!({ sender }, ...args);
  return { call, mainContents, showOpenDialog, showSaveDialog, files };
}

describe("dialog IPC", () => {
  it("returns the folder the user picked", async () => {
    const { call, mainContents, showOpenDialog } = setup({
      open: { canceled: false, filePaths: ["C:\\src\\Model"] },
    });

    await expect(call("dialog-choose-folder", mainContents, "Choose the project folder")).resolves.toBe("C:\\src\\Model");
    expect(showOpenDialog).toHaveBeenCalledWith(expect.anything(), {
      title: "Choose the project folder",
      properties: ["openDirectory", "createDirectory"],
    });
  });

  it("returns null when the user cancels", async () => {
    const { call, mainContents } = setup({ open: { canceled: true, filePaths: [] } });

    await expect(call("dialog-choose-folder", mainContents, "Choose")).resolves.toBeNull();
  });

  it("uses a default title for a missing or odd one", async () => {
    const { call, mainContents, showOpenDialog } = setup({ open: { canceled: true, filePaths: [] } });

    await call("dialog-choose-folder", mainContents, 42);

    expect(showOpenDialog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ title: "Choose a folder" }));
  });

  it("rejects a foreign sender", async () => {
    const { call, showOpenDialog } = setup({ open: { canceled: false, filePaths: ["C:\\x"] } });

    await expect(call("dialog-choose-folder", { id: 2 }, "Choose")).rejects.toThrow(/main window/);
    expect(showOpenDialog).not.toHaveBeenCalled();
  });

  it("opens a text file and returns its name and content", async () => {
    const { call, mainContents, showOpenDialog, files } = setup({
      open: { canceled: false, filePaths: ["C:\\queries\\library.json"] },
      content: "{\"format\":\"dyno.fetchxml-collection\"}",
    });

    await expect(call("dialog-open-text-file", mainContents, {
      title: "Import FetchXML collection",
      filters: [{ name: "JSON", extensions: ["json"] }],
    })).resolves.toEqual({
      name: "library.json",
      content: "{\"format\":\"dyno.fetchxml-collection\"}",
    });
    expect(showOpenDialog).toHaveBeenCalledWith(expect.anything(), {
      title: "Import FetchXML collection",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    expect(files.readText).toHaveBeenCalledWith("C:\\queries\\library.json");
  });

  it("saves text to the path the user picked", async () => {
    const { call, mainContents, showSaveDialog, files } = setup({
      save: { canceled: false, filePath: "C:\\queries\\library.json" },
    });

    await expect(call("dialog-save-text-file", mainContents, {
      title: "Export query library",
      suggestedName: "library.json",
      content: "{}\n",
      filters: [{ name: "JSON", extensions: ["json"] }],
    })).resolves.toBe(true);
    expect(showSaveDialog).toHaveBeenCalledWith(expect.anything(), {
      title: "Export query library",
      defaultPath: "library.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    expect(files.writeText).toHaveBeenCalledWith("C:\\queries\\library.json", "{}\n");
  });
});
