import { readSettings, writeSettings } from "./settings.js";

/** Off by default: only people who ask for betas get them. */
export function loadBetaUpdatesEnabled(): boolean {
  return readSettings().betaUpdates === true;
}

/** Throws when the choice cannot be saved, so Settings shows why instead of forgetting it at the next start. */
export function saveBetaUpdatesEnabled(enabled: boolean): void {
  writeSettings({ betaUpdates: enabled });
}
