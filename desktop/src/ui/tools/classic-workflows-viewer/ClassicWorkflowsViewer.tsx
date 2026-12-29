import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useTabConnection } from "../../shared/connections";
import { useToolStatus } from "../../shared/status";
import { EmptyState, ToastProvider, ToolSurface } from "../../shared/ui";
import { useProcess, useProcesses, useTables } from "./api/classicWorkflowsApi";
import { classicWorkflowKeys } from "./api/queryKeys";
import { ProcessList } from "./components/ProcessList";
import { ProcessToolbar } from "./components/ProcessToolbar";
import { ProcessView } from "./components/ProcessView";
import { isGone, toClassicWorkflowsError } from "./model/apiError";
import { createLabels } from "./model/labels";
import { countText, DEFAULT_FILTERS, DEFAULT_SORT, filterProcesses, nextSort, sortProcesses, tableOptions, type Filters, type Sort } from "./model/list";
import { countLabel, summarize } from "./model/steps";
import type { ClassicProcess } from "./model/types";

export default function ClassicWorkflowsViewer() {
  const { connectionId } = useTabConnection();
  return (
    <ToastProvider>
      {/* Another environment starts over: search, filters, open process and history belong to the one before. */}
      <ClassicWorkflowsPage key={connectionId ?? ""} connectionId={connectionId ?? ""} />
    </ToastProvider>
  );
}

interface OpenProcess {
  id: string;
  name: string;
  /** Where its steps are scrolled to when it is shown again. */
  scrollTop: number;
}

const NO_PROCESSES: ClassicProcess[] = [];

function ClassicWorkflowsPage({ connectionId }: { connectionId: string }) {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT);
  /** The open process is the last one. Those before it are what the user came from, through child workflows. */
  const [path, setPath] = useState<OpenProcess[]>([]);
  const [showDetails, setShowDetails] = useState(true);
  const scrollTop = useRef(0);

  const open = path[path.length - 1] ?? null;
  const previous = path[path.length - 2] ?? null;
  const listQuery = useProcesses(connectionId);
  const tablesQuery = useTables(connectionId);
  const processQuery = useProcess(connectionId, open?.id ?? null);

  const processes = listQuery.data?.items ?? NO_PROCESSES;
  const truncated = listQuery.data?.truncated ?? false;
  const labels = useMemo(() => createLabels(tablesQuery.data ?? [], new Map()), [tablesQuery.data]);
  const tables = useMemo(() => tableOptions(processes, labels), [processes, labels]);
  const list = useMemo(() => {
    if (!listQuery.data) return null;
    const filtered = filterProcesses(listQuery.data.items, filters);
    return { ...filtered, rows: sortProcesses(filtered.rows, sort, labels) };
  }, [listQuery.data, filters, sort, labels]);
  const summary = useMemo(() => (processQuery.data ? summarize(processQuery.data.steps) : null), [processQuery.data]);

  useToolStatus(statusText());

  function statusText(): string {
    if (!connectionId) return "No environment selected";
    if (open) {
      const name = processQuery.data?.process.name ?? open.name;
      if (processQuery.isFetching) return `Loading ${name}…`;
      if (processQuery.isError) return isGone(processQuery.error) ? `${name} no longer exists` : `Could not load ${name}`;
      if (!summary) return name;
      return `${name}: ${countLabel(summary.count)}${summary.unread.length > 0 ? `, ${summary.unread.length} could not be read` : ""}`;
    }

    if (listQuery.isFetching) return "Loading processes…";
    if (listQuery.isError || !list) return "Could not load processes";
    return countText(list.rows.length, list.total, truncated);
  }

  const show = (next: OpenProcess[]) => {
    scrollTop.current = next[next.length - 1]?.scrollTop ?? 0;
    setPath(next);
  };

  if (!connectionId) {
    return (
      <ToolSurface bleed toolbar={<ProcessToolbar filters={filters} onChange={setFilters} tables={tables} enabled={false} refreshing={false} onRefresh={() => {}} />}>
        <EmptyState
          className="flex-1"
          title="Select an environment"
          description="Choose an environment in the connection control at the bottom of the sidebar."
        />
      </ToolSurface>
    );
  }

  return (
    <ToolSurface
      bleed
      toolbar={
        <ProcessToolbar
          filters={filters}
          onChange={setFilters}
          tables={tables}
          enabled
          refreshing={listQuery.isFetching || processQuery.isFetching}
          onRefresh={() => void queryClient.invalidateQueries({ queryKey: classicWorkflowKeys.all(connectionId) })}
        />
      }
    >
      <Group orientation="horizontal" className="flex min-h-0 flex-1">
        <Panel defaultSize="38%" minSize="22%" className="flex min-h-0 min-w-0 flex-col">
          <ProcessList
            list={list}
            loaded={processes.length}
            truncated={truncated}
            loading={listQuery.isFetching}
            errorText={listQuery.isError ? toClassicWorkflowsError(listQuery.error) : null}
            labels={labels}
            sort={sort}
            onSort={(key) => setSort(nextSort(sort, key))}
            selectedId={open?.id ?? null}
            onOpen={(process) => {
              if (path.length === 1 && open?.id === process.id) return;
              show([{ id: process.id, name: process.name, scrollTop: 0 }]);
            }}
            onShowAllSources={() => setFilters({ ...filters, source: "both" })}
            onClearFilters={() => setFilters(DEFAULT_FILTERS)}
            onRetry={() => void listQuery.refetch()}
          />
        </Panel>
        <Separator
          aria-label="Resize panes"
          className="w-1 cursor-col-resize bg-raised hover:bg-accent active:bg-accent"
        />
        <Panel minSize="38%" className="flex min-h-0 min-w-0 flex-col">
          {open ? (
            <ProcessView
              // The same process can be in the path twice, so its place is part of the key.
              key={`${path.length}:${open.id}`}
              connectionId={connectionId}
              processId={open.id}
              known={processes.find((process) => process.id === open.id) ?? null}
              name={open.name}
              query={processQuery}
              tables={tablesQuery.data}
              backTo={previous?.name ?? null}
              onBack={() => show(path.slice(0, -1))}
              onOpenChild={(child) =>
                show([
                  ...path.slice(0, -1),
                  { ...open, scrollTop: scrollTop.current },
                  { id: child.id, name: child.name ?? child.id, scrollTop: 0 },
                ])
              }
              scrollTop={scrollTop}
              showDetails={showDetails}
              onShowDetailsChange={setShowDetails}
            />
          ) : (
            <EmptyState
              className="flex-1"
              title="Select a workflow or action"
              description="Its trigger, settings and steps appear here."
            />
          )}
        </Panel>
      </Group>
    </ToolSurface>
  );
}
