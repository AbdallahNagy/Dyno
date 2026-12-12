export interface TableSummary {
  logicalName: string;
  schemaName: string;
  displayName: string;
  isCustom: boolean;
}

export interface TablesResponse {
  tables: TableSummary[];
}

export interface GenerateRequest {
  namespace: string;
  tables: string[];
}

export interface GenerateResponse {
  fileName: string;
  code: string;
  tableCount: number;
  /** Requested tables this environment does not have. */
  missingTables: string[];
}

/** What a generated file records about itself, so it can be generated again. */
export interface GeneratedFileHeader {
  namespace: string;
  tables: string[];
}
