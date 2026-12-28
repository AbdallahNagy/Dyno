import { memo, useMemo } from "react";
import { DataTable } from "../../../shared/ui";
import { columnWidth } from "../model/text";
import type { SqlCell, SqlColumn, SqlRow } from "../model/types";

interface ResultGridProps {
  columns: SqlColumn[];
  rows: SqlRow[];
  /** Null when the environment's address is unknown, so records cannot be opened. */
  onOpenRecord: ((table: string, id: string) => void) | null;
}

/** The rows as the query returned them. No sorting: the shown rows may be only the first ones. */
export const ResultGrid = memo(function ResultGrid({ columns, rows, onOpenRecord }: ResultGridProps) {
  const numbered = useMemo(() => rows.map((cells, index) => ({ number: index + 1, cells })), [rows]);
  const gridColumns = useMemo(
    () => [
      {
        key: "number",
        header: <span className="sr-only">Row</span>,
        // Room for the digits, and for the padding on both sides.
        width: `${String(rows.length).length * 8 + 20}px`,
        render: (row: { number: number }) => <span className="block select-none text-right text-fg-muted">{row.number}</span>,
      },
      ...columns.map((column, index) => ({
        // Names can repeat or be empty.
        key: String(index),
        header: column.name || "(No name)",
        width: `${columnWidth(column, index, rows) * 7.5 + 20}px`,
        render: (row: { cells: SqlRow }) => <Cell value={row.cells[index] ?? null} onOpenRecord={onOpenRecord} />,
      })),
    ],
    [columns, rows, onOpenRecord],
  );

  return (
    <DataTable
      layout="fixed"
      stretch={false}
      className="rounded-none border-0 font-mono [&_table]:text-xs [&_td]:border-r [&_td]:border-line [&_td]:px-2 [&_td]:py-0.5 [&_th]:border-r [&_th]:px-2 [&_th]:py-1 [&_th]:tracking-normal"
      columns={gridColumns}
      rows={numbered}
      getRowKey={(row) => String(row.number)}
      emptyMessage="No rows returned"
    />
  );
});

function Cell({ value, onOpenRecord }: { value: SqlCell; onOpenRecord: ResultGridProps["onOpenRecord"] }) {
  if (value === null) return <span className="italic text-fg-muted">NULL</span>;
  if (typeof value === "string") return <span title={value} className="block truncate">{value}</span>;

  const { id, table } = value;
  if (!table || !onOpenRecord) return <span title={id} className="block truncate">{id}</span>;
  return (
    <button
      type="button"
      title={`Open this ${table} record in the browser`}
      className="block max-w-full truncate text-accent-text underline underline-offset-2"
      onClick={() => onOpenRecord(table, id)}
    >
      {id}
    </button>
  );
}
