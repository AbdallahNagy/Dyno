/** Something the tree lists. `sql` is its name as it goes into a query, such as "bin.account" or "[key]". */
export interface ExplorerTable {
  name: string;
  displayName: string | null;
  sql: string;
}

export interface ExplorerColumn {
  name: string;
  displayName: string | null;
  type: string | null;
  sql: string;
}

export interface ExplorerFunction {
  name: string;
  description: string | null;
  /** Without the column it is compared with. */
  parameters: string[];
  sql: string;
}

export interface ExplorerObjects {
  tables: ExplorerTable[];
  /** Tables that keep deleted records. Empty without a recycle bin. */
  recycleBin: ExplorerTable[];
  metadata: ExplorerTable[];
  functions: ExplorerFunction[];
}

export type ExplorerSchema = "dbo" | "bin" | "metadata";

/** What is known of a table's columns: nothing yet, an error, or the columns. */
export interface ColumnsState {
  columns: ExplorerColumn[] | null;
  error: string | null;
}

export type FolderId = "tables" | "bin" | "metadata" | "programmability" | "functions";

interface RowBase {
  id: string;
  level: number;
  label: string;
}

export type ExplorerRow = RowBase &
  (
    | { kind: "root"; expanded: boolean }
    | { kind: "folder"; folder: FolderId; expanded: boolean }
    | { kind: "table"; schema: ExplorerSchema; table: ExplorerTable; expanded: boolean }
    | { kind: "column"; column: ExplorerColumn }
    | { kind: "function"; fn: ExplorerFunction }
    /** Not an object: "Loading…", or what went wrong. */
    | { kind: "note"; error: boolean }
  );

export const ROOT_ID = "root";
export const columnsKey = (schema: ExplorerSchema, table: string) => `${schema}:${table}`;

interface TreeState {
  rootLabel: string;
  objects: ExplorerObjects | null;
  /** Why there are no objects. Null while they load. */
  error: string | null;
  columns: ReadonlyMap<string, ColumnsState>;
  expanded: ReadonlySet<string>;
  filter: string;
}

/**
 * The tree as the rows on screen, top to bottom. A filter searches tables and functions by name and display name,
 * opens the folders with a match and hides the others.
 */
export function explorerRows({ rootLabel, objects, error, columns, expanded, filter }: TreeState): ExplorerRow[] {
  const query = filter.trim().toLowerCase();
  const rows: ExplorerRow[] = [{ id: ROOT_ID, level: 1, label: rootLabel, kind: "root", expanded: query !== "" || expanded.has(ROOT_ID) }];
  const note = (id: string, level: number, label: string, isError = false) =>
    rows.push({ id: `${id}:note`, level, label, kind: "note", error: isError });
  if (query === "" && !expanded.has(ROOT_ID)) return rows;
  if (!objects) {
    note(ROOT_ID, 2, error ?? "Loading…", error !== null);
    return rows;
  }

  const matches = (...texts: (string | null)[]) => query === "" || texts.some((text) => text?.toLowerCase().includes(query));
  /** Adds the folder, and says whether its content shows. */
  const folder = (id: FolderId, label: string, level = 2) => {
    const open = query !== "" || expanded.has(id);
    rows.push({ id, level, label, kind: "folder", folder: id, expanded: open });
    return open;
  };
  const tableFolder = (id: FolderId, label: string, schema: ExplorerSchema, all: ExplorerTable[]) => {
    const tables = all.filter((table) => matches(table.name, table.displayName));
    if (tables.length === 0 || !folder(id, label)) return;
    for (const table of tables) {
      const key = columnsKey(schema, table.name);
      const open = expanded.has(key);
      rows.push({ id: key, level: 3, label: table.name, kind: "table", schema, table, expanded: open });
      if (!open) continue;
      const known = columns.get(key);
      if (!known?.columns) note(key, 4, known?.error ?? "Loading…", Boolean(known?.error));
      else for (const column of known.columns) rows.push({ id: `${key}:${column.name}`, level: 4, label: column.name, kind: "column", column });
    }
  };

  tableFolder("tables", "Tables", "dbo", objects.tables);
  tableFolder("bin", "Recycle Bin", "bin", objects.recycleBin);
  tableFolder("metadata", "Metadata", "metadata", objects.metadata);
  const functions = objects.functions.filter((fn) => matches(fn.name));
  if (functions.length > 0 && folder("programmability", "Programmability") && folder("functions", "Filter Functions", 3)) {
    for (const fn of functions) rows.push({ id: `function:${fn.name}`, level: 4, label: fn.name, kind: "function", fn });
  }

  if (rows.length === 1) note(ROOT_ID, 2, "Nothing has this name.");
  return rows;
}

/** Where each row stands among the rows next to it. Only part of the tree is on the page, so a screen reader must be told. */
export function rowPositions(rows: readonly ExplorerRow[]): { position: number; group: { size: number } }[] {
  const groups: { size: number }[] = [];
  return rows.map(({ level }) => {
    groups.length = Math.min(groups.length, level + 1);
    const group = (groups[level] ??= { size: 0 });
    return { position: ++group.size, group };
  });
}

/** What double-clicking the row puts into the query, or null for a row that is no object. */
export function insertionOf(row: ExplorerRow): { text: string; cursorBack: number } | null {
  switch (row.kind) {
    case "table":
      return { text: row.table.sql, cursorBack: 0 };
    case "column":
      return { text: row.column.sql, cursorBack: 0 };
    case "function":
      // Where there is a value to fill in, the cursor waits between the parentheses.
      return { text: `${row.fn.sql}()`, cursorBack: row.fn.parameters.length > 0 ? 1 : 0 };
    default:
      return null;
  }
}

export function selectTopSql(table: ExplorerTable): string {
  return `SELECT TOP 1000 *\nFROM ${table.sql}`;
}
