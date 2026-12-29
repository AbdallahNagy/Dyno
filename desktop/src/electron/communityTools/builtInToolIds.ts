// Mirrors the ids of BUILT_IN_TOOLS in src/ui/tools/registry.tsx so a community
// tool cannot take one. The Electron build cannot import renderer modules; a test
// keeps the two lists equal.
export const BUILT_IN_TOOL_IDS: readonly string[] = [
  "attribute-explorer",
  "bulk-data-updater",
  "bulk-workflow-execution",
  "classic-workflows-viewer",
  "data-migration",
  "early-bound-generator",
  "environment-variables-manager",
  "fetchxml-builder",
  "fetchxml-tester",
  "many-to-many-migration",
  "plugin-registration",
  "polymorphic-lookup-creator",
  "solution-components-mover",
  "solution-layers-explorer",
  "sql-query",
  "translator",
  "workflow-activities-viewer",
];
