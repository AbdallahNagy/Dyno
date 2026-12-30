/**
 * "sql": the SQL or the answer to it is wrong. "changesOff": it changes data and the user has not allowed that.
 * "notAllowed": the tool never does this. "connection": trying again can work.
 */
export type SqlProblemCode = "sql" | "changesOff" | "notAllowed" | "limit" | "connection";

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

export type SqlOperation = "INSERT" | "UPDATE" | "DELETE";

/** The one question of a run: whether it may change data. It names the first change, with its exact rows. */
export interface SqlConfirmation {
  id: string;
  operation: SqlOperation;
  table: string;
  displayName: string | null;
  rows: number;
  /** Null when several statements of the script do the same to the same table. */
  line: number | null;
  /** Where the change would be made. */
  environmentUrl: string;
  /** Other statements of the script that change data. The answer is for them too, and their rows are not known yet. */
  others: { operation: SqlOperation; table: string; statements: number }[];
  /** The script has a loop, so its statements may run more than once. */
  canRepeat: boolean;
}

/** What became of the rows of the statement that runs now, or of all ended ones that did the same to the same table. */
export interface SqlChange {
  operation: SqlOperation;
  table: string;
  displayName: string | null;
  rows: number;
  changed: number;
  /** Records that were gone before their turn. */
  missing: number;
  /** Rows that were sent and never answered. */
  unknown: number;
  ended: boolean;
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
  confirmation: SqlConfirmation | null;
  changes: SqlChange[];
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
