import type { ReactNode } from "react";

/** What a tool was opened to show, such as a table from a dyno:// link. Read with useToolLaunch. */
export type ToolLaunch = Readonly<{
  table?: string;
  view?: { id: string; kind: "system" | "personal" };
}>;

export interface TabData {
  /** Unique instance id (e.g. "data-migration-1718000000000"). */
  id: string;
  /** Display label shown in the tab header. */
  title: string;
  /**
   * Registry key resolved at render time to the tool component.
   * Use "welcome" (or any other reserved id) for static, non-registry tabs.
   */
  toolId: string;
  /**
   * Environment bound to this tab. Copied from the active connection when the
   * tab opens. Welcome and other static tabs leave this unset.
   */
  connectionId?: string | null;
  /** What the tool was opened to show. Read once when the tool mounts. */
  launch?: ToolLaunch;
  /**
   * Optional static content used for special tabs (e.g. Welcome) that are
   * not backed by a tool in the registry.
   */
  content?: ReactNode;
}