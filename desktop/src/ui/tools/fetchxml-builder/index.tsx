import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { usePrimaryAction } from "../../shared/keyboard";
import { useToolStatus } from "../../shared/status";
import { Button, Combobox, Field, Spinner, ToastProvider, ToolSurface, useToast, type ComboboxOption } from "../../shared/ui";
import type { EntityInfo } from "../../shared/contracts/dataverse";
import { useConnections, useTabConnection } from "../../shared/connections";
import { useToolLaunch } from "../../shared/workspace";
import type { EntityView, FetchResult } from "./model/types";
import { FilterTree } from "./components/filter-builder/FilterTree";
import { ResultsGrid } from "./components/ResultsGrid";
import { FetchXmlView } from "./components/FetchXmlView";
import { ColumnsBar } from "./components/ColumnsBar";
import { ColumnPickerModal } from "./components/ColumnPickerModal";
import { FetchXmlBuilderProvider } from "./context/FetchXmlBuilderProvider";
import { useFilterTree } from "./hooks/useFilterTree";
import { useTables } from "./hooks/useTables";
import { useTableMetadata } from "./hooks/useTableMetadata";
import { useEntityRelationships } from "./hooks/useEntityRelationships";
import { useRunFetch } from "./hooks/useRunFetch";
import { useEntityViews } from "./hooks/useEntityViews";
import { knownColumns } from "./model/columns";
import { planConnectionSwitch } from "./model/connectionSwitch";
import { parseViewFilters } from "./model/viewFilters";
import { buildFetchXml } from "./model/fetchxml";
import { formatFetchResultSummary } from "./model/resultSummary";
import { validateTree } from "./model/validation";

type RightView = "results" | "fetchxml";

export { default as FetchXmlBuilderIcon } from "./fetchxml-builder-icon.svg";

export default function FetchXmlBuilder() {
  return (
    <ToastProvider>
      <FetchXmlBuilderPage />
    </ToastProvider>
  );
}

function FetchXmlBuilderPage() {
  const { connectionId } = useTabConnection();
  const [selectedEntity, setSelectedEntity] = useState<EntityInfo | null>(null);
  const [page, setPage] = useState(1);
  const [pagingCookies, setPagingCookies] = useState<Record<number, string>>({});
  const [lastFetchXml, setLastFetchXml] = useState("");
  const [validationErrors, setValidationErrors] = useState<ReturnType<typeof validateTree>>([]);
  const [rightView, setRightView] = useState<RightView>("results");
  // null means the table's default view columns.
  const [chosenColumns, setChosenColumns] = useState<string[] | null>(null);
  const [selectedViewId, setSelectedViewId] = useState("");
  const [runColumns, setRunColumns] = useState<string[]>([]);
  const [columnPickerOpen, setColumnPickerOpen] = useState(false);
  // The table's logical name while a connection change waits for the new environment.
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const { showToast } = useToast();
  const { connections } = useConnections();
  const tree = useFilterTree();
  const { data: tables, isLoading: tablesLoading, error: tablesError } = useTables(connectionId || null);
  const { data: fields, isLoading: fieldsLoading, error: fieldsError } = useTableMetadata(
    selectedEntity?.logicalName ?? null,
    connectionId || null,
  );
  const { data: relationships, isLoading: relationshipsLoading, isError: relationshipsError } = useEntityRelationships(
    selectedEntity?.logicalName ?? null,
    connectionId || null,
  );
  const {
    data: views,
    isLoading: viewsLoading,
    error: viewsError,
  } = useEntityViews(selectedEntity?.logicalName ?? null, connectionId || null);
  const { mutate: runFetch, data: result, isPending, reset: resetResult } = useRunFetch(connectionId || null);
  const launch = useToolLaunch();
  const launchTable = launch.table ?? null;
  const launchView = launch.view;
  const appliedLaunchTable = useRef(false);
  const appliedLaunchView = useRef(false);
  const selectLaunchEntity = useRef<(entity: EntityInfo) => void>(() => undefined);
  const selectLaunchView = useRef<(view: EntityView) => void>(() => undefined);

  const sortedTables = useMemo(
    () => [...(tables ?? [])].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [tables],
  );
  const tableOptions = useMemo<ComboboxOption[]>(
    () =>
      sortedTables.map((table) => ({
        value: table.logicalName,
        label: table.displayName,
        description: table.logicalName,
      })),
    [sortedTables],
  );

  const defaultViewFields = useMemo(
    () => (fields ?? []).filter((field) => field.isInDefaultView).map((field) => field.logicalName),
    [fields],
  );
  const columns = chosenColumns ?? defaultViewFields;
  const selectedConnection = useMemo(
    () => connections.find((connection) => connection.id === connectionId) ?? null,
    [connections, connectionId],
  );

  // Results, paging, and the selected view belong to one environment.
  const clearRunState = () => {
    resetResult();
    setPage(1);
    setPagingCookies({});
    setValidationErrors([]);
    setLastFetchXml("");
    setSelectedViewId("");
    setRunColumns([]);
  };

  const handleSelectEntity = (entity: EntityInfo | null) => {
    setPendingSwitch(null);
    setSelectedEntity(entity);
    tree.reset();
    clearRunState();
    setChosenColumns(null);
  };
  selectLaunchEntity.current = (entity) => handleSelectEntity(entity);

  // A connection change keeps the query: the table and columns are checked
  // against the new environment once its tables and fields load.
  const handleConnectionChange = () => {
    if (!connectionId || !selectedEntity) {
      handleSelectEntity(null);
      return;
    }
    clearRunState();
    setPendingSwitch(selectedEntity.logicalName);
  };
  const switchConnection = useRef(handleConnectionChange);
  switchConnection.current = handleConnectionChange;
  const appliedConnection = useRef(connectionId);

  useEffect(() => {
    if (appliedConnection.current === connectionId) return;
    appliedConnection.current = connectionId;
    switchConnection.current();
  }, [connectionId]);

  const resolveConnectionSwitch = () => {
    if (!pendingSwitch || !tables) return;
    const plan = planConnectionSwitch({ tableName: pendingSwitch, chosenColumns, tables, fields });
    if (plan.kind === "reset") {
      handleSelectEntity(null);
      showToast(`Table ${plan.tableName} isn't in this environment. The query was cleared.`, "info");
      return;
    }
    if (selectedEntity !== plan.entity) setSelectedEntity(plan.entity);
    // If the fields can't load, keep the columns and let the run report the problem.
    if (!plan.columnsReady && !fieldsError) return;
    if (plan.droppedColumns.length > 0) {
      setChosenColumns(plan.columns);
      const names = plan.droppedColumns.join(", ");
      showToast(
        plan.droppedColumns.length === 1
          ? `Column ${names} isn't in this environment and was removed.`
          : `Columns ${names} aren't in this environment and were removed.`,
        "info",
      );
    }
    setPendingSwitch(null);
  };
  const resolveSwitch = useRef(resolveConnectionSwitch);
  resolveSwitch.current = resolveConnectionSwitch;

  useEffect(() => {
    resolveSwitch.current();
  }, [pendingSwitch, tables, fields, fieldsError]);

  const handleEntityChange = (logicalName: string) => {
    const entity = sortedTables.find((e) => e.logicalName === logicalName) ?? null;
    handleSelectEntity(entity);
  };

  const handleRun = (targetPage = 1, runWith = columns, filterRoot = tree.root) => {
    const errors = validateTree(filterRoot);
    setValidationErrors(errors);
    if (errors.length > 0) {
      showToast("Fix validation errors before running.", "error");
      return;
    }
    if (!selectedEntity) return;

    const fetchXml = buildFetchXml(selectedEntity.logicalName, filterRoot, runWith);
    setLastFetchXml(fetchXml);
    setRunColumns(runWith);
    setPage(targetPage);

    runFetch(
      {
        fetchXml,
        page: targetPage,
        pageSize: 50,
        pagingCookie: pagingCookies[targetPage - 1],
        returnTotalRecordCount: true,
      },
      {
        onSuccess: (res: FetchResult) => {
          if (res.pagingCookie) {
            setPagingCookies((prev) => ({ ...prev, [targetPage]: res.pagingCookie! }));
          }
        },
        onError: (err) => showToast((err as Error).message, "error"),
      },
    );
  };

  const handlePageChange = (nextPage: number) => {
    if (nextPage < 1) return;
    handleRun(nextPage);
  };

  // Changing columns reruns a query that already has results, so the grid shows them at once.
  const applyColumns = (next: string[], filterRoot = tree.root) => {
    setChosenColumns(next);
    setPagingCookies({});
    if (result && !isPending) handleRun(1, next, filterRoot);
  };

  // A view replaces both the columns and the filters; the filters stay editable.
  const handleSelectView = (view: EntityView) => {
    const { root, skipped } = parseViewFilters(view.fetchXml, {
      fields: fields ?? [],
      relationships: relationships ?? [],
      tables: tables ?? [],
    });
    tree.load(root);
    setValidationErrors([]);
    setSelectedViewId(view.id);
    applyColumns(knownColumns(view.columns, fields ?? []), root);
    if (skipped.length > 0) {
      showToast(`Some of the view's filters could not be loaded: ${skipped.join("; ")}.`, "info");
    }
  };
  selectLaunchView.current = handleSelectView;

  useEffect(() => {
    if (appliedLaunchTable.current || !launchTable || !tables) return;
    appliedLaunchTable.current = true;
    const entity = tables.find((table) => table.logicalName === launchTable) ?? null;
    if (entity) selectLaunchEntity.current(entity);
  }, [launchTable, tables]);

  useEffect(() => {
    if (appliedLaunchView.current || !launchView || !launchTable) return;
    if (selectedEntity?.logicalName !== launchTable) return;
    if (fieldsLoading || relationshipsLoading || viewsLoading) return;
    if (!fields && !fieldsError) return;
    if (!relationships && !relationshipsError) return;
    if (!views && !viewsError) return;
    appliedLaunchView.current = true;
    const match = (views ?? []).find(
      (view) => view.id.toLowerCase() === launchView.id.toLowerCase() && view.kind === launchView.kind,
    );
    if (!match) {
      showToast("The view could not be found.", "info");
      return;
    }
    selectLaunchView.current(match);
  }, [
    fields,
    fieldsError,
    fieldsLoading,
    launchTable,
    launchView,
    relationships,
    relationshipsError,
    relationshipsLoading,
    selectedEntity,
    showToast,
    views,
    viewsError,
    viewsLoading,
  ]);

  const handleRemoveColumn = (column: string) => {
    applyColumns(columns.filter((name) => name !== column));
  };

  const handleClearAll = () => {
    tree.reset();
    resetResult();
    setPage(1);
    setPagingCookies({});
    setValidationErrors([]);
    setLastFetchXml("");
    setChosenColumns(null);
    setSelectedViewId("");
    setRunColumns([]);
  };

  const canRun = !!selectedEntity && !!connectionId && !pendingSwitch && !fieldsLoading && !isPending;
  usePrimaryAction({
    label: "Run",
    enabled: canRun,
    run: () => handleRun(1),
  });
  const resultData: FetchResult | null = result ?? null;
  useToolStatus(
    isPending
      ? "Running FetchXML…"
      : resultData
        ? formatFetchResultSummary({
            fetchedCount: resultData.records.length,
            totalEstimate: resultData.totalEstimate,
          })
        : null,
  );

  return (
    <FetchXmlBuilderProvider connectionId={connectionId || null} tables={tables ?? []}>
      <ToolSurface bleed className="gap-4">
      {/* Top bar */}
      <div className="flex items-end gap-4 flex-wrap">
        <div className="ml-auto flex items-center gap-2">
          <Button variant="primary" onClick={() => handleRun(1)} disabled={!canRun} className="text-sm py-1.5">
            {isPending ? "Running…" : "Run"}
          </Button>
        </div>
      </div>

      {/* Main layout: 50/50 split */}
      <Group className="flex flex-1 min-h-0">
        {/* Left: entity selector + filters */}
        <Panel defaultSize="50%" minSize="30%" className="flex flex-col min-h-0 min-w-0 gap-3 overflow-hidden">
          {/* Entity selection */}
          <Field label="Table" className="shrink-0 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <Combobox
                value={selectedEntity?.logicalName ?? ""}
                options={tableOptions}
                onChange={handleEntityChange}
                disabled={!connectionId || tablesLoading}
                placeholder={
                  !connectionId
                    ? "— select a connection first —"
                    : tablesLoading
                      ? "Loading tables…"
                      : "— select a table —"
                }
                emptyMessage="No tables match."
                className="w-72 shrink-0 [&>input]:bg-raised"
              />
              {tablesLoading && <Spinner size={14} />}
              <Button variant="ghost" onClick={handleClearAll} className="text-xs py-1 px-2 shrink-0 ml-auto">
                Clear all
              </Button>
            </div>
            {tablesError && (
              <p className="text-xs text-danger mt-1">{(tablesError as Error).message}</p>
            )}
          </Field>

          {selectedEntity && (
            <ColumnsBar
              columns={columns}
              fields={fields ?? []}
              views={views ?? []}
              viewsLoading={viewsLoading}
              viewsError={viewsError ? (viewsError as Error).message : null}
              selectedViewId={selectedViewId}
              onSelectView={handleSelectView}
              onEditColumns={() => setColumnPickerOpen(true)}
            />
          )}

          {/* Filters */}
          <div className="flex flex-col gap-2 flex-1 min-h-0">
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-fg-muted tracking-wider">Filters</span>
              {fieldsLoading && <span className="text-xs text-fg-muted">Loading fields…</span>}
              {validationErrors.length > 0 && (
                <span className="text-xs text-danger">
                  {validationErrors.length} error{validationErrors.length > 1 ? "s" : ""}
                </span>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-auto">
              {selectedEntity ? (
                <FilterTree
                  root={tree.root}
                  fields={fields ?? []}
                  rootEntity={selectedEntity}
                  connectionId={connectionId || null}
                  tables={tables ?? []}
                  relationships={relationships ?? []}
                  errors={validationErrors}
                  actions={tree}
                />
              ) : (
                <p className="text-xs text-fg-muted italic">Select a table to build filters.</p>
              )}
            </div>
          </div>
        </Panel>

        <Separator className="w-1 mx-1 cursor-col-resize bg-raised hover:bg-accent active:bg-accent transition-colors" />

        {/* Right: results / fetchxml toggle */}
        <Panel defaultSize="50%" minSize="30%" className="flex flex-col min-h-0 min-w-0 gap-2 overflow-hidden">
          <div className="flex items-center gap-1 border-b border-line shrink-0">
            <ViewTab active={rightView === "results"} onClick={() => setRightView("results")}>
              Results
            </ViewTab>
            <ViewTab active={rightView === "fetchxml"} onClick={() => setRightView("fetchxml")}>
              FetchXML
            </ViewTab>
          </div>

          <div className="flex flex-col flex-1 min-h-0">
            {rightView === "results" ? (
              <ResultsGrid
                result={resultData}
                isLoading={isPending}
                error={null}
                page={page}
                onPageChange={handlePageChange}
                fieldMeta={fields ?? []}
                entityLogicalName={selectedEntity?.logicalName ?? null}
                envUrl={selectedConnection?.envUrl ?? null}
                requestedColumns={runColumns}
                onAddColumn={() => setColumnPickerOpen(true)}
                onRemoveColumn={handleRemoveColumn}
              />
            ) : (
              <FetchXmlView fetchXml={lastFetchXml} />
            )}
          </div>
        </Panel>
      </Group>
      </ToolSurface>
      <ColumnPickerModal
        open={columnPickerOpen}
        fields={fields ?? []}
        columns={columns}
        onClose={() => setColumnPickerOpen(false)}
        onApply={(next) => {
          setColumnPickerOpen(false);
          applyColumns(next);
        }}
      />
    </FetchXmlBuilderProvider>
  );
}

interface ViewTabProps {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function ViewTab({ active, onClick, children }: ViewTabProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text tracking-wider px-3 py-1.5 border-b-2 transition-colors -mb-px ${
        active
          ? "border-accent-text text-fg"
          : "border-transparent text-fg-muted hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}
