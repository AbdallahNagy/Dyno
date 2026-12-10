import { createContext } from "react";
import type { ToolLaunch } from "../tabs/types";

export interface ToolRuntimeContextValue {
  toolId: string;
  instanceId: string;
  connectionId: string | null;
  launch?: ToolLaunch;
}

export const ToolRuntimeContext = createContext<
  ToolRuntimeContextValue | undefined
>(undefined);
