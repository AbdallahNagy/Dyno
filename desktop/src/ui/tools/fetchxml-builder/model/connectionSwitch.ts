import type { EntityInfo } from "../../../shared/contracts/dataverse.ts";
import { knownColumns } from "./columns.ts";
import type { FieldMetadata } from "./types.ts";

export interface ConnectionSwitchInput {
  /** Logical name of the table selected before the connection changed. */
  tableName: string;
  /** The chosen columns, or null for the table's default-view columns. */
  chosenColumns: string[] | null;
  /** The new connection's tables. */
  tables: EntityInfo[];
  /** The new connection's fields for the table, or undefined while they load. */
  fields: FieldMetadata[] | undefined;
}

export type ConnectionSwitchPlan =
  /** The table isn't in the new environment, so the query is cleared. */
  | { kind: "reset"; tableName: string }
  /**
   * The table exists: keep the query on the new connection's table.
   * `columnsReady` is false until the new fields load; until then `columns`
   * is unchanged and `droppedColumns` is empty.
   */
  | {
      kind: "keep";
      entity: EntityInfo;
      columns: string[] | null;
      droppedColumns: string[];
      columnsReady: boolean;
    };

/**
 * Decides what a FetchXML Builder query keeps when its tab moves to another
 * connection. The filter tree is always kept as is; only the table and the
 * chosen columns are checked against the new environment.
 */
export function planConnectionSwitch(input: ConnectionSwitchInput): ConnectionSwitchPlan {
  const entity = input.tables.find((table) => table.logicalName === input.tableName);
  if (!entity) return { kind: "reset", tableName: input.tableName };

  if (!input.fields || input.chosenColumns === null) {
    return {
      kind: "keep",
      entity,
      columns: input.chosenColumns,
      droppedColumns: [],
      columnsReady: !!input.fields,
    };
  }

  const columns = knownColumns(input.chosenColumns, input.fields);
  const kept = new Set(columns);
  const droppedColumns = [...new Set(input.chosenColumns)].filter((column) => !kept.has(column));
  return { kind: "keep", entity, columns, droppedColumns, columnsReady: true };
}
