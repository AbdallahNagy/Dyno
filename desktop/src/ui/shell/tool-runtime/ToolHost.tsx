import { useMemo } from "react";
import type { TabData } from "../tabs/types";
import type { ToolDefinition } from "../../tools/defineTool";
import { PrimaryActionScope } from "../../shared/keyboard";
import { ToolSurface } from "../../shared/ui";
import { ToolErrorBoundary } from "./ToolErrorBoundary";
import { ToolRuntimeContext } from "./ToolRuntimeContext";

interface ToolHostProps {
  tab: Pick<TabData, "id" | "toolId" | "title" | "connectionId" | "launch">;
  definition: ToolDefinition;
}

export default function ToolHost({ tab, definition }: ToolHostProps) {
  const runtime = useMemo(
    () => ({
      toolId: tab.toolId,
      instanceId: tab.id,
      connectionId: tab.connectionId ?? null,
      launch: tab.launch,
    }),
    [tab.connectionId, tab.id, tab.launch, tab.toolId],
  );
  const Tool = definition.component;

  return (
    <ToolRuntimeContext.Provider value={runtime}>
      <PrimaryActionScope instanceId={tab.id}>
        {/* The outer surface keeps the tab-matching background even for a tool that forgets its own. */}
        <ToolSurface bleed>
          <ToolErrorBoundary toolTitle={definition.title}>
            <Tool />
          </ToolErrorBoundary>
        </ToolSurface>
      </PrimaryActionScope>
    </ToolRuntimeContext.Provider>
  );
}
