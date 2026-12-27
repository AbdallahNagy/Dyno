export interface FetchResult {
  records: Record<string, unknown>[];
  columns: string[];
  columnTypes: Record<string, string>;
  /** Display names by column. A total or a linked column has none. */
  columnLabels?: Record<string, string> | null;
  moreRecords: boolean;
  pagingCookie: string | null;
  totalEstimate: number | null;
  /** Logical name of the returned (root) entity, or null when no rows came back. */
  entityLogicalName?: string | null;
  /** One ID per record, in the same order; null when the row has no record (aggregates). */
  recordIds?: (string | null)[];
  /** False when the rows are totals or distinct values. */
  returnsRecords?: boolean;
  /** Records the query matches in all, when this page already tells; otherwise they have to be counted. */
  totalMatches?: number | null;
}

/** The last query that ran, and what it returned. */
export interface ExecutedQuery {
  runId: string;
  connectionId: string;
  fetchXml: string;
  result: FetchResult;
}

/** Every record a query matches; `more` when counting stopped at `total`. */
export type MatchCount = { total: number; more: boolean } | "counting" | "unknown";

export interface ExecuteFetchRequest {
  fetchXml: string;
  preserveFetchXml: true;
  /** Return only the primary column, the ID and Created On of each record. */
  keyColumnsOnly: true;
  /** Dates, choices, lookups and money as people see them in Dynamics. */
  valueMode: "formatted";
}

export interface EntityView {
  id: string;
  name: string;
  kind: "system" | "personal";
  isDefault: boolean;
  columns: string[];
  fetchXml: string;
}

export interface SavedQuery {
  id: string;
  /** Short label shown first in the library. */
  name: string;
  table: string;
  description: string;
  /** Connection display name when saved; empty for an imported query that belongs to no environment. */
  environment: string;
  /** Connection the query was saved from; empty for an imported query, which shows in every environment. */
  connectionId: string;
  fetchXml: string;
  savedAt: string;
  /** Collection the query belongs to, or null for Ungrouped. */
  collectionId: string | null;
  /** Position inside its collection, from 0. Ungrouped queries are listed newest first instead. */
  order: number;
}

export interface QueryCollection {
  id: string;
  name: string;
  createdAt: string;
}

export interface QueryLibraryState {
  collections: QueryCollection[];
  queries: SavedQuery[];
}
