import type { BrowserWindow, MessageBoxSyncOptions } from "electron";

const KEEP_OPEN = 0;

const QUESTION: MessageBoxSyncOptions = {
  type: "warning",
  title: "Dyno",
  message: "Dyno is still changing data",
  detail:
    "If you close Dyno now, the change stops partway. Records that are already changed stay changed, and the one Dyno is working on may or may not be.",
  buttons: ["Keep Dyno open", "Close Dyno"],
  defaultId: KEEP_OPEN,
  cancelId: KEEP_OPEN,
  noLink: true,
};

/**
 * The page holds back its closing only while a tab changes data (`useWindowCloseGuard`). Electron then keeps the window
 * open without a word, so ask here. Closing goes on when the event is prevented.
 */
export function askBeforeCutOff(
  window: Pick<BrowserWindow, "webContents">,
  ask: (options: MessageBoxSyncOptions) => number,
) {
  window.webContents.on("will-prevent-unload", (event) => {
    if (ask(QUESTION) !== KEEP_OPEN) event.preventDefault();
  });
}
