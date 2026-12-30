import { createContext } from "react";
import type { ConnectionManagerAction, DesktopOperationResult } from "../../platform/desktopBridge";
import type { ConnectionInfo } from "./types";

export interface ConnectionsContextValue {
  connections: ConnectionInfo[];
  /** False until the saved connections are read, so an empty list is not taken for "none saved". */
  isConnectionListLoaded: boolean;
  activeConnectionId: string | null;
  isActiveConnectionLoaded: boolean;
  createConnectionWindow: () => Promise<void>;
  /** Opens the Manage connections window, optionally with a connection selected. */
  openConnectionManager: (id?: string | null, action?: ConnectionManagerAction) => Promise<void>;
  deleteConnection: (id: string) => Promise<DesktopOperationResult>;
  setActiveConnection: (id: string) => Promise<DesktopOperationResult>;
}

export const ConnectionsContext = createContext<ConnectionsContextValue | null>(null);
