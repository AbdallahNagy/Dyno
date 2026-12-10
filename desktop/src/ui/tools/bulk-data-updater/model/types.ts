export type ColumnKind =
  | "text"
  | "memo"
  | "integer"
  | "bigint"
  | "decimal"
  | "double"
  | "money"
  | "boolean"
  | "choice"
  | "choices"
  | "datetime"
  | "lookup"
  | "state"
  | "status"
  | "other";

export type DateBehavior = "UserLocal" | "DateOnly" | "TimeZoneIndependent";

export interface OptionInfo {
  value: number;
  label: string;
}

/** One column of the loaded table, as the sidecar describes it. */
export interface ColumnInfo {
  logicalName: string;
  displayName: string;
  kind: ColumnKind;
  updatable: boolean;
  isSecured: boolean;
  maxLength?: number | null;
  minValue?: number | null;
  maxValue?: number | null;
  precision?: number | null;
  options?: OptionInfo[] | null;
  optionSetName?: string | null;
  targets?: string[] | null;
  dateBehavior?: DateBehavior | null;
  dateFormat?: "DateOnly" | "DateAndTime" | null;
}

export interface StateInfo {
  value: number;
  label: string;
  /** Needs a close or qualify message the tool does not send. */
  blocked: boolean;
  reasons: OptionInfo[];
}

export interface Capabilities {
  entity: string;
  primaryIdAttribute: string;
  primaryNameAttribute: string | null;
  updateMultiple: boolean;
  blockedReason: string | null;
  columns: ColumnInfo[];
  states: StateInfo[];
}

export interface ViewInfo {
  id: string;
  name: string;
  kind: "system" | "personal";
  isDefault: boolean;
  fetchXml: string;
}

/** Shape of one page from /api/fetch/execute with valueMode "formatted". */
export interface FetchPage {
  records: Record<string, unknown>[];
  moreRecords: boolean;
  pagingCookie: string | null;
}

export interface AttributeSummary {
  logicalName: string;
  displayName: string;
}

export interface RecordRow {
  id: string;
  values: Record<string, string>;
}

export type ChangeAction = "set" | "clear" | "copy" | "template";

export interface LookupValue {
  id: string;
  logicalName: string;
  name: string;
}

/** A change row as the user edits it. Values stay text until the run is built. */
export interface ChangeDraft {
  key: string;
  column: string;
  action: ChangeAction;
  text: string;
  choices: number[];
  lookup: LookupValue | null;
  sourceColumn: string;
  template: string;
  onlyIfChanged: boolean;
}

export interface ChangeRequest {
  column: string;
  action: ChangeAction;
  value?: unknown;
  sourceColumn?: string;
  template?: string;
  onlyIfChanged: boolean;
}

export interface RunOptions {
  batchSize: number;
  delaySeconds: number;
  useUpdateMultiple: boolean;
  stopOnFirstError: boolean;
}

export interface StartRunRequest {
  entity: string;
  ids: string[];
  changes?: ChangeRequest[];
  status?: { statecode: number; statuscode: number };
  options: RunOptions;
}

export interface StartRunResponse {
  jobId: string;
}

export type RunStatus = "running" | "cancelling" | "cancelled" | "completed" | "stopped" | "failed";

export type RunResult = "updated" | "skipped" | "failed";

export interface RunLogEntry {
  id: string;
  result: RunResult;
  message: string;
}

export interface RunState {
  status: RunStatus;
  total: number;
  processed: number;
  succeeded: number;
  skipped: number;
  failed: number;
  startedAt: string;
  estimatedSecondsRemaining: number | null;
  secondsPerRecord: number | null;
  pauseSecondsLeft: number | null;
  message: string | null;
  logOffset: number;
  logCount: number;
  log: RunLogEntry[];
}

export type SortDirection = "asc" | "desc";

export interface SortState {
  key: string;
  direction: SortDirection;
}
