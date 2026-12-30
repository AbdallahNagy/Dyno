import { useContext } from "react";
import { TabProviderContext } from "../../shell/tabs/TabProviderContext";
import { useToolRuntime } from "../../shell/tool-runtime/useToolRuntime";

/**
 * Whether the user sees this tab. A hidden tab stays mounted, but its dialogs would open over the tab that shows, so
 * hold those back.
 */
export function useIsShownTab(): boolean {
  const { instanceId } = useToolRuntime();
  const tabs = useContext(TabProviderContext);
  // Outside a tab provider there is no other tab to be hidden behind.
  return tabs === undefined || tabs.activeTabId === instanceId;
}
