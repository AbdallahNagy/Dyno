import type { EntityInfo } from "../../../shared/contracts/dataverse";
import type { ColumnInfo } from "./types";

/** Display names from the environment. Each lookup falls back to the logical name. */
export interface Labels {
  table: (name: string) => string;
  column: (table: string | undefined, column: string) => string;
  /** The label of a choice, status or yes/no value, or null when there is none. */
  option: (table: string | undefined, column: string, value: string) => string | null;
}

export function createLabels(tables: readonly EntityInfo[], columns: ReadonlyMap<string, ColumnInfo[]>): Labels {
  const tableNames = new Map(tables.map((table) => [table.logicalName, table.displayName]));
  const byTable = new Map(
    [...columns].map(([table, items]) => [table, new Map(items.map((item) => [item.logicalName, item]))]),
  );
  const find = (table: string | undefined, column: string) => (table ? byTable.get(table)?.get(column) : undefined);
  return {
    table: (name) => tableNames.get(name) ?? name,
    column: (table, column) => find(table, column)?.displayName ?? column,
    option: (table, column, value) => {
      const number = value === "true" ? 1 : value === "false" ? 0 : Number(value);
      return find(table, column)?.optionSet?.find((option) => option.value === number)?.label ?? null;
    },
  };
}

export const NO_LABELS = createLabels([], new Map());
