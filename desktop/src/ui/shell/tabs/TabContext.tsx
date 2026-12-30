import { useReducer, type ReactNode } from "react";
import type { TabData, ToolLaunch } from "./types";
import { getActiveConnectionSnapshot } from "../../shared/connections/activeConnectionSnapshot";
import {
  EMPTY_TAB_STATE,
  activateTab,
  addTab as addTabToState,
  closeAllTabs as closeAllTabsInState,
  closeOtherTabs as closeOtherTabsInState,
  closeTab as closeTabInState,
  moveTab as moveTabInState,
  openToolTab,
  setTabConnection as setTabConnectionInState,
  type TabState,
} from "./tabState";
import { leaveTabs } from "../../shared/workspace";
import type { ToolDefinition } from "../../tools/defineTool";
import { useToolRegistry } from "../community-tools/useToolRegistry";
import { TabProviderContext, type OpenToolOptions } from "./TabProviderContext";

type TabAction =
  | {
      type: "open-tool";
      tool: ToolDefinition;
      timestamp: number;
      connectionId: string | null;
      launch?: ToolLaunch;
    }
  | { type: "add-tab"; tab: TabData }
  | { type: "close-tab"; tabId: string }
  | { type: "close-other-tabs"; tabId: string }
  | { type: "close-all-tabs" }
  | { type: "activate-tab"; tabId: string }
  | { type: "move-tab"; tabId: string; toIndex: number }
  | { type: "set-connection"; tabId: string; connectionId: string | null };

function tabReducer(state: TabState, action: TabAction): TabState {
  switch (action.type) {
    case "open-tool":
      return openToolTab(
        state,
        action.tool,
        action.timestamp,
        action.connectionId,
        action.launch,
      );
    case "add-tab":
      return addTabToState(state, action.tab);
    case "close-tab":
      return closeTabInState(state, action.tabId);
    case "close-other-tabs":
      return closeOtherTabsInState(state, action.tabId);
    case "close-all-tabs":
      return closeAllTabsInState(state);
    case "activate-tab":
      return activateTab(state, action.tabId);
    case "move-tab":
      return moveTabInState(state, action.tabId, action.toIndex);
    case "set-connection":
      return setTabConnectionInState(state, action.tabId, action.connectionId);
  }
}

export const TabProvider = ({ children }: { children: ReactNode }) => {
  const [{ tabs, activeTabId }, dispatch] = useReducer(
    tabReducer,
    EMPTY_TAB_STATE,
  );

  const { toolsById } = useToolRegistry();

  const openTool = (toolId: string, options?: OpenToolOptions) => {
    const def = toolsById[toolId];
    if (!def) {
      console.warn(`openTool: unknown toolId "${toolId}"`);
      return;
    }

    const { id, loaded } = getActiveConnectionSnapshot();
    const connectionId =
      options?.connectionId !== undefined
        ? options.connectionId
        : loaded
          ? id
          : null;
    dispatch({
      type: "open-tool",
      tool: def,
      timestamp: Date.now(),
      connectionId,
      launch: options?.launch,
    });
  };

  const setTabConnection = (tabId: string, connectionId: string | null) => {
    // Choosing the same environment again interrupts nothing.
    const moves = tabs.some((tab) => tab.id === tabId && (tab.connectionId ?? null) !== connectionId);
    leaveTabs(moves ? [tabId] : [], () => dispatch({ type: "set-connection", tabId, connectionId }));
  };

  const addTab = (tab: TabData) => {
    dispatch({ type: "add-tab", tab });
  };

  const closeTab = (tabId: string) => {
    leaveTabs([tabId], () => dispatch({ type: "close-tab", tabId }));
  };

  const closeOtherTabs = (tabId: string) => {
    const others = tabs.map((tab) => tab.id).filter((id) => id !== tabId);
    leaveTabs(others, () => dispatch({ type: "close-other-tabs", tabId }));
  };

  const closeAllTabs = () => {
    leaveTabs(null, () => dispatch({ type: "close-all-tabs" }));
  };

  const setActiveTab = (tabId: string) => {
    dispatch({ type: "activate-tab", tabId });
  };

  const moveTab = (tabId: string, toIndex: number) => {
    dispatch({ type: "move-tab", tabId, toIndex });
  };

  return (
    <TabProviderContext.Provider
      value={{
        tabs,
        activeTabId,
        openTool,
        addTab,
        closeTab,
        closeOtherTabs,
        closeAllTabs,
        setActiveTab,
        moveTab,
        setTabConnection,
      }}
    >
      {children}
    </TabProviderContext.Provider>
  );
};
