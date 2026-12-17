import { describe, expect, it, vi } from "vitest";
import { registerDialogIpc } from "../../src/electron/dialogIpc";

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

function setup(result: { canceled: boolean; filePaths: string[] }) {
  const handlers = new Map<string, Handler>();
  const mainContents = { id: 1 };
  const showOpenDialog = vi.fn(async () => result);
  registerDialogIpc({
    ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) } as never,
    getMainWindow: () => ({ webContents: mainContents }) as never,
    showOpenDialog,
  });
  const call = (sender: unknown, ...args: unknown[]) => handlers.get("dialog-choose-folder")!({ sender }, ...args);
  return { call, mainContents, showOpenDialog };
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
