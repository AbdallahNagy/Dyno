import { describe, expect, it, vi } from "vitest";
import { createApprovalWindow } from "../../../src/electron/mcp/approvalWindow";
import type { ApprovalRequest } from "../../../src/electron/mcp/approval";
import type { ApprovalNotice } from "../../../src/electron/mcp/approvalNotification";

const REQUEST: ApprovalRequest = {
  id: "r1",
  tool: "records_delete",
  title: "Delete record",
  connection: "A · Dev",
  effect: "destructive",
  summary: "delete a record",
  removes: "record account 1",
  args: {},
};

function setup(options: { focused?: boolean; gone?: boolean; minimized?: boolean } = {}) {
  const send = vi.fn();
  const flashFrame = vi.fn();
  const focus = vi.fn();
  const restore = vi.fn();
  const window = {
    isDestroyed: () => false,
    isFocused: () => options.focused ?? true,
    isMinimized: () => options.minimized ?? false,
    restore,
    focus,
    flashFrame,
    webContents: { send },
  };
  const closes: string[] = [];
  const notify = vi.fn<(request: ApprovalRequest, onClick: () => void) => ApprovalNotice>((request) => ({
    close: () => void closes.push(request.id),
  }));
  const onUnavailable = vi.fn();
  const ui = createApprovalWindow({
    getWindow: () => (options.gone ? null : window),
    notify,
    onUnavailable,
  });
  return { ui, send, flashFrame, focus, restore, notify, onUnavailable, closes };
}

describe("approval window", () => {
  it("sends the request and the dismissal to the main window", () => {
    const { ui, send } = setup();
    ui.present(REQUEST);
    ui.dismiss("r1");
    expect(send).toHaveBeenNthCalledWith(1, "mcp-approval-present", REQUEST);
    expect(send).toHaveBeenNthCalledWith(2, "mcp-approval-dismiss", "r1");
  });

  it("does not notify when the window is focused", () => {
    const { ui, notify, flashFrame } = setup({ focused: true });
    ui.present(REQUEST);
    ui.attention();
    expect(notify).not.toHaveBeenCalled();
    expect(flashFrame).not.toHaveBeenCalled();
  });

  it("notifies with the request and flashes when the window is not focused, and focuses it on click", () => {
    const { ui, notify, flashFrame, focus } = setup({ focused: false });
    ui.present(REQUEST);
    ui.attention();
    expect(flashFrame).toHaveBeenCalledWith(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toBe(REQUEST);
    notify.mock.calls[0][1]();
    expect(focus).toHaveBeenCalled();
    expect(flashFrame).toHaveBeenLastCalledWith(false);
  });

  it("restores a minimized window when the notification is clicked", () => {
    const { ui, notify, focus, restore } = setup({ focused: false, minimized: true });
    ui.present(REQUEST);
    ui.attention();
    notify.mock.calls[0][1]();
    expect(restore).toHaveBeenCalled();
    expect(focus).toHaveBeenCalled();
  });

  it("closes the notification when its request is dismissed", () => {
    const { ui, closes } = setup({ focused: false });
    ui.present(REQUEST);
    ui.attention();
    ui.dismiss("other");
    expect(closes).toEqual([]);
    ui.dismiss("r1");
    expect(closes).toEqual(["r1"]);
    ui.dismiss("r1");
    expect(closes).toEqual(["r1"]);
  });

  it("closes the previous notification when the next request is presented", () => {
    const { ui, closes, notify } = setup({ focused: false });
    ui.present(REQUEST);
    ui.attention();
    ui.present({ ...REQUEST, id: "r2" });
    expect(closes).toEqual(["r1"]);
    ui.attention();
    expect(notify.mock.calls[1][0].id).toBe("r2");
  });

  it("does not notify when no request is on screen", () => {
    const { ui, notify, flashFrame } = setup({ focused: false });
    ui.present(REQUEST);
    ui.dismiss("r1");
    ui.attention();
    expect(flashFrame).toHaveBeenCalledWith(true);
    expect(notify).not.toHaveBeenCalled();
  });

  it("reports unavailable when there is no window", () => {
    const { ui, onUnavailable, send } = setup({ gone: true });
    ui.present(REQUEST);
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });
});
