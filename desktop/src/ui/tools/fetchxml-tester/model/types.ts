export interface FetchResult {
  records: Record<string, unknown>[];
  columns: string[];
  columnTypes: Record<string, string>;
  moreRecords: boolean;
  pagingCookie: string | null;
  totalEstimate: number | null;
  /** Logical name of the returned (root) entity, or null when no rows came back. */
  entityLogicalName?: string | null;
  /** One ID per record, in the same order; null when the row has no record (aggregates). */
  recordIds?: (string | null)[];
}

export type FetchValueMode = "formatted" | "raw";

export interface ExecuteFetchRequest {
  fetchXml: string;
  preserveFetchXml: true;
  valueMode: FetchValueMode;
}

export interface EntityView {
  id: string;
  name: string;
  kind: "system" | "personal";
  isDefault: boolean;
  columns: string[];
  fetchXml: string;
}

export interface QueryCollection {
  id: string;
  name: string;
}

export interface SavedQuery {
  id: string;
  name: string;
  table: string;
  description: string;
  environment: string;
  connectionId: string;
  fetchXml: string;
  savedAt: string;
  /** `null` when the query is ungrouped. */
  collectionId: string | null;
  /** Position inside its collection, or among ungrouped queries. */
  order: number;
}

export interface QueryLibrary {
  collections: QueryCollection[];
  queries: SavedQuery[];
}
