import type { ToolLaunch } from "../../shell/tabs/types";
import { useToolRuntime } from "../../shell/tool-runtime/useToolRuntime";

export type { ToolLaunch };

const EMPTY: ToolLaunch = {};

/** What this tab was opened to show, such as a table from a dyno:// link. Empty for a tab opened normally. */
export function useToolLaunch(): ToolLaunch {
  return useToolRuntime().launch ?? EMPTY;
}
