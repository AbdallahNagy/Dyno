export interface TableSummary {
  logicalName: string;
  schemaName: string;
  displayName: string;
  isCustom: boolean;
}

export interface TablesResponse {
  tables: TableSummary[];
}

/** A table that already has a generated file in the project folder. */
export interface FolderFile {
  table: string;
  fileName: string;
}

export interface FolderResponse {
  folder: string;
  /** The namespace most generated files in the folder use, or null when there are none. */
  namespace: string | null;
  files: FolderFile[];
}

export interface GenerateRequest {
  folder: string;
  namespace: string;
  tables: string[];
}

export type FileStatus = "created" | "updated" | "unchanged";

export interface WrittenFile {
  table: string;
  fileName: string;
  status: FileStatus;
}

export interface GenerateResponse {
  folder: string;
  files: WrittenFile[];
  /** Requested tables this environment does not have. Their files are left alone. */
  missingTables: string[];
}

/** A project folder the user generated into, remembered on this computer. */
export interface Project {
  folder: string;
  namespace: string;
}
