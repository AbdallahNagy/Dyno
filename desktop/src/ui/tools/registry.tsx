import { attributeExplorerTool } from "./attribute-explorer/tool";
import { bulkDataUpdaterTool } from "./bulk-data-updater/tool";
import { bulkWorkflowExecutionTool } from "./bulk-workflow-execution/tool";
import { classicWorkflowsTool } from "./classic-workflows-viewer/tool";
import { dataMigrationTool } from "./data-migration/tool";
import { earlyBoundGeneratorTool } from "./early-bound-generator/tool";
import { environmentVariablesManagerTool } from "./environment-variables-manager/tool";
import { fetchXmlBuilderTool } from "./fetchxml-builder/tool";
import { fetchXmlTesterTool } from "./fetchxml-tester/tool";
import { manyToManyMigrationTool } from "./many-to-many-migration/tool";
import { pluginRegistrationTool } from "./plugin-registration/tool";
import { polymorphicLookupTool } from "./polymorphic-lookup-creator/tool";
import { solutionComponentsMoverTool } from "./solution-components-mover/tool";
import { solutionLayersExplorerTool } from "./solution-layers-explorer/tool";
import { sqlQueryTool } from "./sql-query/tool";
import { translatorTool } from "./translator/tool";
import { workflowActivitiesTool } from "./workflow-activities-viewer/tool";
import { createToolRegistry } from "./defineTool";

export const BUILT_IN_TOOLS = [
  attributeExplorerTool,
  bulkDataUpdaterTool,
  bulkWorkflowExecutionTool,
  classicWorkflowsTool,
  dataMigrationTool,
  earlyBoundGeneratorTool,
  environmentVariablesManagerTool,
  fetchXmlBuilderTool,
  fetchXmlTesterTool,
  manyToManyMigrationTool,
  pluginRegistrationTool,
  polymorphicLookupTool,
  solutionComponentsMoverTool,
  solutionLayersExplorerTool,
  sqlQueryTool,
  translatorTool,
  workflowActivitiesTool,
] as const;

const registry = createToolRegistry(BUILT_IN_TOOLS);

export const TOOL_REGISTRY = registry.toolsById;
export const ACTIVITY_BAR_TOOLS = registry.activityBarTools;

export type { ToolDefinition } from "./defineTool";
