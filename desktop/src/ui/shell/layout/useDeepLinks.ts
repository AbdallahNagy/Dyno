import { useEffect, useRef } from "react";
import { desktopBridge, getDesktopBridge } from "../../platform/desktopBridge";
import type { OpenToolOptions } from "../tabs/TabProviderContext";

/** Opens the tool a dyno:// link asked for: when the window loads, and whenever another link arrives. */
export function useDeepLinks(openTool: (toolId: string, options?: OpenToolOptions) => void) {
  // openTool changes every render; subscribe once and call the latest one.
  const openToolRef = useRef(openTool);
  useEffect(() => {
    openToolRef.current = openTool;
  });

  useEffect(() => {
    if (!getDesktopBridge()) return;
    let disposed = false;
    const take = () => {
      void desktopBridge.takeDeepLinkRequest().then((request) => {
        if (disposed || !request) return;
        openToolRef.current(request.toolId, {
          connectionId: request.connectionId,
          launch: request.view ? { table: request.table, view: request.view } : { table: request.table },
        });
      });
    };
    const unsubscribe = desktopBridge.onDeepLinkRequest(take);
    take();
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, []);
}
