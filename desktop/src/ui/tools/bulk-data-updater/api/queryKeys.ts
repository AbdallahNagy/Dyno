export const bulkDataUpdaterKeys = {
  entities: (connectionId: string) => ["bulk-data-updater", connectionId, "entities"] as const,
  views: (connectionId: string, entity: string) => ["bulk-data-updater", connectionId, "views", entity] as const,
  attributes: (connectionId: string, entity: string) =>
    ["bulk-data-updater", connectionId, "attributes", entity] as const,
  capabilities: (connectionId: string, entity: string) =>
    ["bulk-data-updater", connectionId, "capabilities", entity] as const,
  lookup: (connectionId: string, entity: string, search: string) =>
    ["bulk-data-updater", connectionId, "lookup", entity, search] as const,
};
