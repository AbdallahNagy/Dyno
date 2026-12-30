import type { ApprovalRequest } from "./approval.js";
import type { ApprovalNotice } from "./approvalNotification.js";

export interface ApprovalWindowLike {
  isDestroyed(): boolean;
  isFocused(): boolean;
  isMinimized(): boolean;
  restore(): void;
  focus(): void;
  flashFrame(flag: boolean): void;
  webContents: { send(channel: string, ...args: unknown[]): void };
}

export interface ApprovalWindowDeps {
  getWindow(): ApprovalWindowLike | null;
  /** Shows a notification describing `request`; `onClick` should bring the window forward. */
  notify(request: ApprovalRequest, onClick: () => void): ApprovalNotice | void;
  /** There is no window to ask in. */
  onUnavailable(): void;
}

/** Connects the approval gate to the main window: shows and clears the dialog, and draws attention. */
export function createApprovalWindow(deps: ApprovalWindowDeps) {
  const live = () => {
    const window = deps.getWindow();
    return window && !window.isDestroyed() ? window : null;
  };
  // The request on screen, and its notification, so the notification goes when the request does.
  let presented: ApprovalRequest | null = null;
  let notice: { id: string; handle: ApprovalNotice } | null = null;

  function closeNotice(id?: string) {
    if (!notice || (id !== undefined && notice.id !== id)) return;
    const { handle } = notice;
    notice = null;
    try {
      handle.close();
    } catch {
      // A notification Windows already removed cannot be closed again.
    }
  }

  return {
    present(request: ApprovalRequest) {
      closeNotice();
      const window = live();
      if (!window) {
        presented = null;
        deps.onUnavailable();
        return;
      }
      presented = request;
      window.webContents.send("mcp-approval-present", request);
    },

    dismiss(id: string) {
      if (presented?.id === id) presented = null;
      closeNotice(id);
      live()?.webContents.send("mcp-approval-dismiss", id);
    },

    attention() {
      const window = live();
      if (!window || window.isFocused()) return;
      window.flashFrame(true);
      const request = presented;
      if (!request) return;
      closeNotice();
      const handle = deps.notify(request, () => {
        const target = live();
        if (!target) return;
        if (target.isMinimized()) target.restore();
        target.focus();
        target.flashFrame(false);
      });
      if (handle) notice = { id: request.id, handle };
    },
  };
}
