import { memo, useMemo } from "react";
import { ExternalLink } from "lucide-react";
import { Button, DataTable } from "../../../shared/ui";
import type { SqlCell, SqlColumn, SqlRow } from "../model/types";

interface ResultGridProps {
  columns: SqlColumn[];
  rows: SqlRow[];
  /** Null when the environment's address is unknown, so records cannot be opened. */
  onOpenRecord: ((table: string, id: string) => void) | null;
}

/** The rows as the query returned them. No sorting: the shown rows may be only the first ones. */
export const ResultGrid = memo(function ResultGrid({ columns, rows, onOpenRecord }: ResultGridProps) {
  const gridColumns = useMemo(
    () =>
      columns.map((column, index) => ({
        // Names can repeat or be empty.
        key: String(index),
        header: column.name || "(No name)",
        width: "160px",
        render: (row: SqlRow) => <Cell value={row[index] ?? null} type={column.type} onOpenRecord={onOpenRecord} />,
      })),
    [columns, onOpenRecord],
  );

  return (
    <DataTable
      layout="fixed"
      columns={gridColumns}
      rows={rows}
      getRowKey={(_row, index) => String(index)}
      emptyMessage="No rows returned"
    />
  );
});

function Cell({ value, type, onOpenRecord }: { value: SqlCell; type: string; onOpenRecord: ResultGridProps["onOpenRecord"] }) {
  if (value === null) return <span className="italic text-fg-muted">NULL</span>;
  if (typeof value === "string") {
    return (
      <span title={value} className={`block truncate ${type === "uniqueidentifier" ? "font-mono" : ""}`}>
        {value}
      </span>
    );
  }

  const { id, table } = value;
  return (
    <span className="flex items-center gap-1">
      <span title={id} className="truncate font-mono">
        {id}
      </span>
      {table && onOpenRecord ? (
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 px-1"
          aria-label={`Open ${table} record`}
          title={`Open ${table} record`}
          onClick={() => onOpenRecord(table, id)}
        >
          <ExternalLink size={12} aria-hidden="true" />
        </Button>
      ) : null}
    </span>
  );
}
