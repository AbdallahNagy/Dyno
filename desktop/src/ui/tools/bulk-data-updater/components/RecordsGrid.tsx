import { useMemo, useRef } from "react";
import { Alert, Button, Checkbox, DataTable, EmptyState, Spinner } from "../../../shared/ui";
import { formatCount } from "../model/run";
import type { RecordRow, SortState } from "../model/types";

export interface GridColumn {
  key: string;
  header: string;
}

export function RecordsGrid({
  columns,
  rows,
  picked,
  onToggle,
  onToggleAll,
  sort,
  onSort,
  nameOf,
  loaded,
  loading,
  loadingPage,
  onCancelLoading,
  loadCancelled,
  errorText,
  locked,
}: {
  columns: GridColumn[];
  rows: RecordRow[];
  picked: ReadonlySet<string>;
  onToggle: (id: string, shift: boolean) => void;
  onToggleAll: (on: boolean) => void;
  sort: SortState | null;
  onSort: (key: string) => void;
  nameOf: (row: RecordRow) => string;
  loaded: boolean;
  loading: boolean;
  loadingPage: number;
  onCancelLoading: () => void;
  loadCancelled: boolean;
  errorText: string | null;
  /** True during a run: the pick cannot change, but the grid still scrolls and sorts. */
  locked: boolean;
}) {
  const shift = useRef(false);
  const pickedCount = picked.size;
  const allPicked = rows.length > 0 && pickedCount === rows.length;

  const tableColumns = useMemo(
    () => [
      {
        key: "__pick",
        width: "2.5rem",
        header: (
          <Checkbox
            aria-label="Select all records"
            checked={allPicked}
            indeterminate={pickedCount > 0 && !allPicked}
            disabled={locked || rows.length === 0}
            onChange={(on) => onToggleAll(on)}
          />
        ),
        render: (row: RecordRow) => (
          <span onClick={(event) => event.stopPropagation()}>
            <Checkbox
              aria-label={`Select ${nameOf(row)}`}
              checked={picked.has(row.id)}
              disabled={locked}
              onChange={() => onToggle(row.id, shift.current)}
            />
          </span>
        ),
      },
      ...columns.map((column) => ({
        key: column.key,
        header: column.header,
        sortable: true,
        render: (row: RecordRow) => row.values[column.key] ?? "",
      })),
    ],
    [allPicked, columns, locked, nameOf, onToggle, onToggleAll, picked, pickedCount, rows.length],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas">
      <div className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-3 py-1.5">
        <h2 className="text-xs font-medium text-fg-muted">Records</h2>
        {loading ? (
          <span className="flex items-center gap-2 text-xs text-fg-muted">
            <Spinner size={12} />
            {`Loading page ${loadingPage}… ${formatCount(rows.length)} records`}
          </span>
        ) : loaded ? (
          <span className="text-xs text-fg-muted">
            {`${formatCount(rows.length)} records`}
            {pickedCount > 0 ? `, ${formatCount(pickedCount)} selected` : ""}
          </span>
        ) : null}
        {loading ? (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={onCancelLoading}>
            Cancel
          </Button>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        {errorText ? <Alert tone="danger">{errorText}</Alert> : null}
        {loadCancelled ? (
          <Alert tone="warn">{`Loading was cancelled. Only ${formatCount(rows.length)} records are shown.`}</Alert>
        ) : null}
        {!loaded && !loading ? (
          errorText ? null : (
            <EmptyState title="Choose a view or paste FetchXML, then select Load records." />
          )
        ) : loaded && !loading && rows.length === 0 ? (
          <EmptyState title="The query returned no records." />
        ) : (
          <div
            className="flex min-h-0 flex-1 flex-col"
            onMouseDownCapture={(event) => {
              shift.current = event.shiftKey;
            }}
            onKeyDownCapture={() => {
              shift.current = false;
            }}
          >
            <DataTable
              columns={tableColumns}
              rows={rows}
              layout="fixed"
              getRowKey={(row) => row.id}
              selectedKeys={picked}
              onRowClick={locked ? undefined : (row) => onToggle(row.id, shift.current)}
              sortKey={sort?.key ?? null}
              sortDirection={sort?.direction ?? "asc"}
              onSort={onSort}
              className="min-h-0 flex-1"
            />
          </div>
        )}
      </div>
    </div>
  );
}
