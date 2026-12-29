export const classicWorkflowKeys = {
  /** Everything the tool read from one environment. */
  all: (connectionId: string) => ["classic-workflows-viewer", connectionId] as const,
  list: (connectionId: string) => ["classic-workflows-viewer", connectionId, "list"] as const,
  process: (connectionId: string, id: string) => ["classic-workflows-viewer", connectionId, "process", id] as const,
  definition: (connectionId: string, id: string) =>
    ["classic-workflows-viewer", connectionId, "definition", id] as const,
  tables: (connectionId: string) => ["classic-workflows-viewer", connectionId, "tables"] as const,
  columns: (connectionId: string, table: string) =>
    ["classic-workflows-viewer", connectionId, "columns", table] as const,
};
