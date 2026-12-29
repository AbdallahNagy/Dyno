import { useMemo } from "react";
import { Alert, Badge, Button, DataTable, EmptyState, Spinner } from "../../../shared/ui";
import type { Labels } from "../model/labels";
import { countText, KIND_LABELS, STATUS_LABELS, type FilteredList, type Sort, type SortKey } from "../model/list";
import type { ClassicProcess } from "../model/types";

interface ProcessListProps {
  /** Null until the list was read once. */
  list: FilteredList | null;
  /** How many processes were read, whatever the filters. */
  loaded: number;
  truncated: boolean;
  loading: boolean;
  errorText: string | null;
  labels: Labels;
  sort: Sort;
  onSort: (key: SortKey) => void;
  selectedId: string | null;
  onOpen: (process: ClassicProcess) => void;
  onShowAllSources: () => void;
  onClearFilters: () => void;
  onRetry: () => void;
}

export function ProcessList(props: ProcessListProps) {
  const { list, loaded, truncated, loading, errorText, onShowAllSources, onRetry } = props;
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      {errorText ? (
        <Alert
          tone="danger"
          action={
            <Button variant="secondary" size="sm" onClick={onRetry} disabled={loading}>
              Try again
            </Button>
          }
        >
          {errorText}
        </Alert>
      ) : null}
      {list && truncated ? (
        <Alert tone="warn">Only the first {loaded} processes were loaded, so this list is not complete.</Alert>
      ) : null}
      {list && loaded > 0 ? (
        <p role="status" className="shrink-0 text-xs text-fg-muted">
          {countText(list.rows.length, list.total, truncated)}
          {list.hidden > 0 ? (
            <>
              {` · ${list.hidden} ${list.hiddenSource} hidden `}
              <button type="button" className="text-accent-text hover:underline" onClick={onShowAllSources}>
                Show
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {list ? (
        <div className="min-h-0 flex-1">
          <Rows {...props} list={list} />
        </div>
      ) : loading ? (
        <div role="status" aria-label="Loading processes">
          <Spinner />
        </div>
      ) : null}
    </div>
  );
}

function Rows({
  list,
  loaded,
  labels,
  sort,
  onSort,
  selectedId,
  onOpen,
  onShowAllSources,
  onClearFilters,
}: ProcessListProps & { list: FilteredList }) {
  const columns = useMemo(
    () => [
      {
        key: "name",
        header: "Name",
        sortable: true,
        render: (row: ClassicProcess) => (
          <span className="flex min-w-0 items-center gap-2">
            {/* The row opens the process. This button is there for the keyboard, and its click reaches the row. */}
            <button type="button" className="min-w-0 truncate text-left" title={row.name}>
              {row.name}
            </button>
            {row.isManaged ? <Badge className="shrink-0">Managed</Badge> : null}
          </span>
        ),
      },
      { key: "kind", header: "Kind", width: "88px", sortable: true, render: (row: ClassicProcess) => KIND_LABELS[row.kind] },
      {
        key: "table",
        header: "Table",
        width: "21%",
        sortable: true,
        render: (row: ClassicProcess) =>
          row.table ? (
            <span className="block truncate" title={row.table}>
              {labels.table(row.table)}
            </span>
          ) : (
            <span className="text-fg-muted">None</span>
          ),
      },
      {
        key: "status",
        header: "Status",
        width: "100px",
        sortable: true,
        render: (row: ClassicProcess) => <StatusBadge status={row.status} />,
      },
    ],
    [labels],
  );

  if (loaded === 0) {
    return (
      <EmptyState
        title="No classic workflows or actions"
        description="This environment has none that you can read. Your security role may only let you see your own processes. Cloud flows and other kinds of process are not listed here."
      />
    );
  }

  if (list.rows.length === 0 && list.hiddenSource && list.hidden > 0) {
    const shown = list.hiddenSource === "managed" ? "custom" : "managed";
    return (
      <EmptyState
        title={`No ${shown} processes match`}
        description={`${list.hidden} ${list.hiddenSource} ${list.hidden === 1 ? "one does" : "ones do"}.`}
        action={
          <Button variant="secondary" onClick={onShowAllSources}>
            Show {list.hiddenSource}
          </Button>
        }
      />
    );
  }

  if (list.rows.length === 0) {
    return (
      <EmptyState
        title="No processes match"
        action={
          <Button variant="secondary" onClick={onClearFilters}>
            Clear search and filters
          </Button>
        }
      />
    );
  }

  return (
    <DataTable
      layout="fixed"
      // In a narrow pane the table scrolls sideways, so that the name keeps its room.
      className="[&>table]:min-w-[26rem]"
      columns={columns}
      rows={list.rows}
      getRowKey={(row) => row.id}
      selectedKey={selectedId}
      onRowClick={onOpen}
      sortKey={sort.key}
      sortDirection={sort.direction}
      onSort={(key) => onSort(key as SortKey)}
    />
  );
}

export function StatusBadge({ status }: { status: ClassicProcess["status"] }) {
  return <Badge tone={status === "activated" ? "ok" : "neutral"}>{STATUS_LABELS[status]}</Badge>;
}
