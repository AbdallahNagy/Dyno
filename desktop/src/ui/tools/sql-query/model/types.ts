/** "sql": the SQL or the answer to it is wrong. "connection": trying again can work. */
export type SqlProblemCode = "sql" | "notAllowed" | "limit" | "connection";

export interface SqlProblem {
  code: SqlProblemCode;
  message: string;
  line?: number | null;
}

export type SqlRunStatus = "running" | "cancelling" | "completed" | "cancelled" | "failed";

export interface SqlProgress {
  table: string | null;
  records: number;
  /** Seconds left while Dataverse limits requests. */
  waitSeconds: number | null;
}

export interface SqlMessage {
  kind: "info" | "warning" | "error";
  text: string;
  line?: number | null;
}

export interface SqlColumn {
  name: string;
  type: string;
}

export interface SqlResultSet {
  columns: SqlColumn[];
  rowCount: number;
  truncated: boolean;
}

/** A cell that identifies a record. `table` is null when the result does not say which table it is in. */
export interface SqlRecordCell {
  id: string;
  table: string | null;
}

export type SqlCell = string | null | SqlRecordCell;
export type SqlRow = SqlCell[];

/** One answer to a poll. `messages` holds only those from `messageOffset` on. */
export interface SqlRunSnapshot {
  status: SqlRunStatus;
  elapsedMs: number;
  progress: SqlProgress | null;
  messageOffset: number;
  messages: SqlMessage[];
  resultSets: SqlResultSet[];
  error: SqlProblem | null;
  page: { set: number; after: number; rows: SqlRow[] } | null;
}

export interface FetchXmlQuery {
  table: string;
  fetchXml: string;
}

export interface SqlToFetchXml {
  queries: FetchXmlQuery[];
  /** False when the FetchXML covers only part of the query. */
  complete: boolean;
}

export interface FetchXmlToSql {
  sql: string;
  warnings: string[];
}
