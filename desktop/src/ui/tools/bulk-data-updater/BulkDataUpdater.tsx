import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Group, Panel, Separator } from "react-resizable-panels";
import {
  buildDynamicsRecordUrl,
  useConnection,
  useOpenInBrowser,
  useTabConnection,
} from "../../shared/connections";
import { useToolStatus } from "../../shared/status";
import { EmptyState, ToastProvider, ToolSurface, useToast } from "../../shared/ui";
import {
  cancelRun,
  fetchAttributes,
  fetchCapabilities,
  fetchEntities,
  fetchRecordsPage,
  fetchRun,
  fetchViews,
  startRun,
} from "./api/bulkDataUpdaterApi";
import { bulkDataUpdaterKeys } from "./api/queryKeys";
import { ChangesPanel, type ChangesTab, type OptionsDraft } from "./components/ChangesPanel";
import { ConfirmModal, type ConfirmSummary } from "./components/ConfirmModal";
import { QueryPanel } from "./components/QueryPanel";
import { RecordsGrid, type GridColumn } from "./components/RecordsGrid";
import { RunView, type RunInfo } from "./components/RunView";
import { toBulkDataUpdaterError } from "./model/apiError";
import {
  changeError,
  describeChange,
  isBlockedState,
  newChange,
  reasonsFor,
  toChangeRequest,
} from "./model/changes";
import { prepareFetchXml, rootEntityName, type PreparedFetch } from "./model/fetchXml";
import { appendRows, nextSort, sortRows, togglePick } from "./model/records";
import {
  clampBatchSize,
  clampDelay,
  DEFAULT_BATCH_SIZE,
  endSummary,
  formatCount,
  isEndStatus,
  runStatusText,
} from "./model/run";
import type { ChangeDraft, RecordRow, RunLogEntry, RunState, SortState, StartRunRequest } from "./model/types";

const PAGE_SIZE = 250;
const POLL_INTERVAL_MS = 1000;
const separatorClass = "bg-raised hover:bg-accent active:bg-accent";

interface Loaded {
  entity: string;
  fetchXml: string;
  prepared: PreparedFetch;
  primaryId: string;
  primaryName: string;
}

const defaultOptions: OptionsDraft = {
  batchSize: String(DEFAULT_BATCH_SIZE),
  delay: "0",
  sendAs: "execute",
  stopOnFirstError: false,
};

export default function BulkDataUpdater() {
  return (
    <ToastProvider>
      <ToolSurface bleed>
        <BulkDataUpdaterPage />
      </ToolSurface>
    </ToastProvider>
  );
}

function BulkDataUpdaterPage() {
  const { connectionId: tabConnectionId } = useTabConnection();
  const connectionId = tabConnectionId ?? "";
  const connection = useConnection(connectionId);
  const { showToast } = useToast();

  const [table, setTable] = useState("");
  const [viewId, setViewId] = useState("");
  const [fetchXml, setFetchXml] = useState("");

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [rows, setRows] = useState<RecordRow[]>([]);
  const [loadingPage, setLoadingPage] = useState<number | null>(null);
  const [loadCancelled, setLoadCancelled] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadToken = useRef<{ cancelled: boolean; controller: AbortController } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const [sort, setSort] = useState<SortState | null>(null);

  const [tab, setTab] = useState<ChangesTab>("columns");
  const [changes, setChanges] = useState<ChangeDraft[]>(() => [newChange()]);
  const [statecode, setStatecode] = useState("");
  const [statuscode, setStatuscode] = useState("");
  const [options, setOptions] = useState<OptionsDraft>(defaultOptions);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const [runInfo, setRunInfo] = useState<RunInfo | null>(null);
  const [run, setRun] = useState<RunState | null>(null);
  const [log, setLog] = useState<RunLogEntry[]>([]);
  const logRef = useRef<RunLogEntry[]>([]);
  const [lostContact, setLostContact] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const runInfoRef = useRef<RunInfo | null>(null);
  runInfoRef.current = runInfo;

  // ------------------------------------------------------------------ metadata

  const entitiesQuery = useQuery({
    queryKey: bulkDataUpdaterKeys.entities(connectionId),
    queryFn: () => fetchEntities(connectionId),
    enabled: !!connectionId,
    staleTime: Infinity,
  });
  const entities = useMemo(() => entitiesQuery.data ?? [], [entitiesQuery.data]);
  const entityMap = useMemo(() => new Map(entities.map((e) => [e.logicalName, e])), [entities]);
  const tableLabel = useCallback((name: string) => entityMap.get(name)?.displayName ?? name, [entityMap]);

  const viewsQuery = useQuery({
    queryKey: bulkDataUpdaterKeys.views(connectionId, table),
    queryFn: () => fetchViews(connectionId, table),
    enabled: !!connectionId && !!table,
  });

  const capabilitiesQuery = useQuery({
    queryKey: bulkDataUpdaterKeys.capabilities(connectionId, loaded?.entity ?? ""),
    queryFn: () => fetchCapabilities(connectionId, loaded!.entity),
    enabled: !!connectionId && !!loaded,
    staleTime: 5 * 60_000,
  });
  const capabilities = capabilitiesQuery.data;

  const linkedEntities = useMemo(
    () => [...new Set((loaded?.prepared.columns ?? []).filter((c) => c.linkAlias).map((c) => c.entity))],
    [loaded],
  );
  const linkedAttributes = useQueries({
    queries: linkedEntities.map((entity) => ({
      queryKey: bulkDataUpdaterKeys.attributes(connectionId, entity),
      queryFn: () => fetchAttributes(connectionId, entity),
      enabled: !!connectionId,
      staleTime: Infinity,
    })),
  });

  // ------------------------------------------------------------------ reset

  const cancelLoading = useCallback((markCancelled: boolean) => {
    const token = loadToken.current;
    if (!token) return;
    token.cancelled = true;
    token.controller.abort();
    loadToken.current = null;
    setLoadingPage(null);
    if (markCancelled) setLoadCancelled(true);
  }, []);

  const resetAll = useCallback(() => {
    cancelLoading(false);
    setTable("");
    setViewId("");
    setFetchXml("");
    setLoaded(null);
    setRows([]);
    setLoadCancelled(false);
    setLoadError(null);
    setPicked(new Set());
    anchor.current = null;
    setSort(null);
    setTab("columns");
    setChanges([newChange()]);
    setStatecode("");
    setStatuscode("");
    setOptions(defaultOptions);
    setConfirmOpen(false);
  }, [cancelLoading]);

  // A new environment starts the tab over, unless a run is showing; that run stays on its environment.
  useEffect(() => {
    if (runInfoRef.current) return;
    resetAll();
  }, [connectionId, resetAll]);

  useEffect(() => () => cancelLoading(false), [cancelLoading]);

  // ------------------------------------------------------------------ query editing

  const editFetchXml = (text: string) => {
    setFetchXml(text);
    setViewId("");
    const root = rootEntityName(text);
    if (root && entityMap.has(root)) setTable(root);
  };

  const chooseView = (id: string) => {
    const view = (viewsQuery.data ?? []).find((v) => v.id === id);
    if (!view) return;
    setViewId(id);
    setFetchXml(view.fetchXml);
  };

  const load = async (xml: string) => {
    const prepared = prepareFetchXml(xml, (name) => entityMap.get(name)?.primaryIdAttribute);
    cancelLoading(false);
    setLoadCancelled(false);
    setPicked(new Set());
    anchor.current = null;
    setSort(null);
    if (!prepared.ok) {
      setLoadError(prepared.error);
      setLoaded(null);
      setRows([]);
      return;
    }

    const { entity } = prepared.value;
    const info = entityMap.get(entity)!;
    if (loaded && loaded.entity !== entity) {
      setChanges([newChange()]);
      setStatecode("");
      setStatuscode("");
      showToast("Changes were cleared because the table changed.", "info");
    }
    setTable(entity);
    setLoadError(null);
    setLoaded({
      entity,
      fetchXml: xml,
      prepared: prepared.value,
      primaryId: info.primaryIdAttribute,
      primaryName: info.primaryNameAttribute,
    });
    setRows([]);

    const token = { cancelled: false, controller: new AbortController() };
    loadToken.current = token;
    const seen = new Set<string>();
    let acc: RecordRow[] = [];
    let page = 1;
    let cookie: string | null = null;
    setLoadingPage(1);
    try {
      for (;;) {
        const result = await fetchRecordsPage(
          connectionId,
          {
            fetchXml: prepared.value.previewXml,
            page,
            pageSize: PAGE_SIZE,
            pagingCookie: cookie,
            preserveFetchXml: prepared.value.top != null,
          },
          token.controller.signal,
        );
        if (token.cancelled) return;
        acc = appendRows(acc, seen, result.records, info.primaryIdAttribute);
        setRows(acc);
        if (prepared.value.top != null || !result.moreRecords) break;
        cookie = result.pagingCookie ?? null;
        page += 1;
        setLoadingPage(page);
      }
    } catch (error) {
      if (!token.cancelled) setLoadError(toBulkDataUpdaterError(error));
    } finally {
      if (loadToken.current === token) {
        loadToken.current = null;
        setLoadingPage(null);
      }
    }
  };

  // ------------------------------------------------------------------ grid

  const sortedRows = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const orderedIds = useMemo(() => sortedRows.map((r) => r.id), [sortedRows]);

  const gridColumns = useMemo<GridColumn[]>(() => {
    if (!loaded) return [];
    const rootName = (attribute: string) =>
      capabilities?.columns.find((c) => c.logicalName === attribute)?.displayName ?? attribute;
    if (loaded.prepared.allAttributes) {
      const keys = [loaded.primaryName, ...changes.map((c) => c.column).filter(Boolean)];
      return [...new Set(keys)].map((key) => ({ key, header: rootName(key) }));
    }
    return loaded.prepared.columns.map((column) => {
      if (!column.linkAlias) return { key: column.key, header: rootName(column.attribute) };
      const index = linkedEntities.indexOf(column.entity);
      const attributes = index >= 0 ? linkedAttributes[index]?.data : undefined;
      const name = attributes?.find((a) => a.logicalName === column.attribute)?.displayName ?? column.attribute;
      return { key: column.key, header: `${tableLabel(column.entity)}: ${name}` };
    });
  }, [capabilities, changes, linkedAttributes, linkedEntities, loaded, tableLabel]);

  const nameOf = useCallback(
    (row: RecordRow) => (loaded ? row.values[loaded.primaryName] : "") || row.id,
    [loaded],
  );

  const toggle = useCallback(
    (id: string, shift: boolean) => {
      setPicked((current) => togglePick(current, orderedIds, id, anchor.current, shift));
      anchor.current = id;
    },
    [orderedIds],
  );
  const toggleAll = useCallback(
    (on: boolean) => setPicked(on ? new Set(rows.map((r) => r.id)) : new Set()),
    [rows],
  );

  // ------------------------------------------------------------------ run gating

  const columns = useMemo(() => capabilities?.columns ?? [], [capabilities]);
  const states = useMemo(() => capabilities?.states ?? [], [capabilities]);
  const count = picked.size;
  const runLabel =
    tab === "status" ? `Set status on ${formatCount(count)} records` : `Update ${formatCount(count)} records`;
  let runDisabledReason: string | null = null;
  if (count === 0) runDisabledReason = "Pick records in the grid.";
  else if (loadingPage != null) runDisabledReason = "Wait for the records to load.";
  else if (tab === "columns") {
    if (changes.length === 0) runDisabledReason = "Add a column change.";
    else if (changes.some((c) => changeError(c, columns) != null)) runDisabledReason = "Fix the errors above.";
  } else if (isBlockedState(states, statecode)) runDisabledReason = "Choose another status.";
  else if (!statecode || !statuscode) runDisabledReason = "Choose a status reason.";

  const batchSize = clampBatchSize(options.batchSize);
  const delaySeconds = clampDelay(options.delay);
  const useUpdateMultiple = tab === "columns" && options.sendAs === "update" && capabilities?.updateMultiple === true;

  const summary = useMemo<ConfirmSummary>(() => {
    const state = states.find((s) => String(s.value) === statecode);
    const reason = reasonsFor(states, statecode).find((r) => String(r.value) === statuscode);
    return {
      title: tab === "status" ? "Set status" : "Update records",
      confirmLabel: runLabel,
      environment: connection?.displayName ?? "",
      table: loaded ? tableLabel(loaded.entity) : "",
      count,
      lines:
        tab === "status"
          ? [`Status: ${state?.label ?? ""}`, `Status reason: ${reason?.label ?? ""}`]
          : changes.map((c) => describeChange(c, columns)),
      options: [
        `Batch size ${formatCount(batchSize)}, sent as ${useUpdateMultiple ? "Update Multiple" : "Execute Multiple"}`,
        `Pause between batches: ${delaySeconds} s`,
        options.stopOnFirstError ? "Stop at the first error" : "Keep going when a record fails",
      ],
    };
  }, [batchSize, changes, columns, connection?.displayName, count, delaySeconds, loaded, options.stopOnFirstError, runLabel, statecode, states, statuscode, tab, tableLabel, useUpdateMultiple]);

  const confirmStart = async () => {
    if (!loaded) return;
    const body: StartRunRequest = {
      entity: loaded.entity,
      ids: orderedIds.filter((id) => picked.has(id)),
      options: { batchSize, delaySeconds, useUpdateMultiple, stopOnFirstError: options.stopOnFirstError },
    };
    if (tab === "status") {
      body.status = { statecode: Number(statecode), statuscode: Number(statuscode) };
    } else {
      body.changes = changes.map((draft) =>
        toChangeRequest(draft, columns.find((c) => c.logicalName === draft.column)!),
      );
    }

    setStarting(true);
    setStartError(null);
    try {
      const result = await startRun(connectionId, body);
      const names = new Map(rows.filter((r) => picked.has(r.id)).map((r) => [r.id, nameOf(r)] as const));
      logRef.current = [];
      setLog([]);
      setRun(null);
      setLostContact(false);
      setCancelling(false);
      setConfirmOpen(false);
      setRunInfo({
        jobId: result.jobId,
        connectionId,
        environment: connection?.displayName ?? "",
        entity: loaded.entity,
        tableLabel: tableLabel(loaded.entity),
        action: tab === "status" ? "status" : "update",
        canSkip: tab === "columns" && changes.some((c) => c.onlyIfChanged),
        names,
      });
    } catch (error) {
      setStartError(toBulkDataUpdaterError(error));
    } finally {
      setStarting(false);
    }
  };

  // ------------------------------------------------------------------ run polling

  useEffect(() => {
    if (!runInfo) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const state = await fetchRun(runInfo.connectionId, runInfo.jobId, logRef.current.length);
        if (!active) return;
        setLostContact(false);
        if (state.logOffset === logRef.current.length && state.log.length > 0) {
          logRef.current = [...logRef.current, ...state.log];
          setLog(logRef.current);
        }
        setRun(state);
        if (isEndStatus(state.status)) return;
      } catch {
        if (!active) return;
        setLostContact(true);
      }
      timer = setTimeout(() => void tick(), POLL_INTERVAL_MS);
    };
    void tick();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [runInfo]);

  // Announce the end once, so a user in another tab sees it.
  const toastedJob = useRef<string | null>(null);
  useEffect(() => {
    if (!runInfo || !run || !isEndStatus(run.status) || toastedJob.current === runInfo.jobId) return;
    toastedJob.current = runInfo.jobId;
    const type =
      run.status === "failed" || run.status === "stopped"
        ? "error"
        : run.status === "cancelled" || run.failed > 0
          ? "warning"
          : "success";
    showToast(`${runInfo.tableLabel}: ${endSummary(run)}`, type);
  }, [run, runInfo, showToast]);

  // A closed tab cannot show its run, so it cancels the run instead of leaving it running unseen.
  const activeRun = useRef<{ connectionId: string; jobId: string; active: boolean } | null>(null);
  activeRun.current = runInfo
    ? { connectionId: runInfo.connectionId, jobId: runInfo.jobId, active: !run || !isEndStatus(run.status) }
    : null;
  useEffect(
    () => () => {
      const current = activeRun.current;
      if (current?.active) void cancelRun(current.connectionId, current.jobId).catch(() => undefined);
    },
    [],
  );

  const cancel = () => {
    if (!runInfo) return;
    setCancelling(true);
    cancelRun(runInfo.connectionId, runInfo.jobId).catch((error: unknown) => {
      setCancelling(false);
      showToast(toBulkDataUpdaterError(error), "error");
    });
  };

  const leaveRun = (reload: boolean) => {
    const sameEnvironment = runInfo?.connectionId === connectionId;
    setRunInfo(null);
    setRun(null);
    logRef.current = [];
    setLog([]);
    setCancelling(false);
    setLostContact(false);
    if (!sameEnvironment) {
      resetAll();
      return;
    }
    if (reload && loaded) void load(loaded.fetchXml);
  };

  const openInBrowser = useOpenInBrowser(runInfo?.connectionId ?? connectionId);
  const runConnection = useConnection(runInfo?.connectionId);
  const openRecord = (id: string) => {
    if (!runInfo || !runConnection) return;
    void openInBrowser(
      buildDynamicsRecordUrl({ envUrl: runConnection.envUrl, entityLogicalName: runInfo.entity, recordId: id }),
    );
  };

  // ------------------------------------------------------------------ status bar

  const statusText = useMemo(() => {
    if (runInfo) return runStatusText(run);
    if (loadingPage != null) return `Loading records… ${formatCount(rows.length)}`;
    if (loaded) return `${formatCount(rows.length)} records, ${formatCount(picked.size)} selected`;
    return null;
  }, [loaded, loadingPage, picked.size, rows.length, run, runInfo]);
  useToolStatus(statusText);

  // ------------------------------------------------------------------ render

  if (!connectionId && !runInfo) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <EmptyState title="Connect to an environment to update records." />
      </div>
    );
  }

  const tableOptions = entities.map((e) => ({ value: e.logicalName, label: e.displayName, description: e.logicalName }));
  const viewOptions = (viewsQuery.data ?? []).map((v) => ({
    value: v.id,
    label: v.name,
    group: v.kind === "personal" ? "Personal views" : "System views",
  }));
  const metadataError = entitiesQuery.isError
    ? toBulkDataUpdaterError(entitiesQuery.error)
    : viewsQuery.isError
      ? toBulkDataUpdaterError(viewsQuery.error)
      : null;
  const running = runInfo != null;

  return (
    <>
      <Group orientation="horizontal" className="flex min-h-0 flex-1">
        <Panel defaultSize="60%" minSize="35%" className="flex min-h-0 min-w-0 flex-col">
          <Group orientation="vertical" className="min-h-0 flex-1">
            <Panel defaultSize="35%" minSize="20%" className="flex min-h-0 min-w-0 flex-col">
              <QueryPanel
                tableOptions={tableOptions}
                tablesLoading={entitiesQuery.isLoading}
                table={table}
                onTableChange={(name) => {
                  setTable(name);
                  setViewId("");
                }}
                viewOptions={viewOptions}
                viewsLoading={viewsQuery.isLoading}
                view={viewId}
                onViewChange={chooseView}
                metadataError={metadataError}
                onRetryMetadata={() => {
                  if (entitiesQuery.isError) void entitiesQuery.refetch();
                  if (viewsQuery.isError) void viewsQuery.refetch();
                }}
                fetchXml={fetchXml}
                onFetchXmlChange={editFetchXml}
                onOpenFile={editFetchXml}
                canLoad={fetchXml.trim().length > 0 && entities.length > 0}
                onLoad={() => void load(fetchXml)}
                disabled={running}
              />
            </Panel>
            <Separator aria-label="Resize query and records" className={`h-1 cursor-row-resize ${separatorClass}`} />
            <Panel minSize="30%" className="flex min-h-0 min-w-0 flex-col">
              <RecordsGrid
                columns={gridColumns}
                rows={sortedRows}
                picked={picked}
                onToggle={toggle}
                onToggleAll={toggleAll}
                sort={sort}
                onSort={(key) => setSort((current) => nextSort(current, key))}
                nameOf={nameOf}
                loaded={loaded != null}
                loading={loadingPage != null}
                loadingPage={loadingPage ?? 1}
                onCancelLoading={() => cancelLoading(true)}
                loadCancelled={loadCancelled}
                errorText={loadError}
                locked={running}
              />
            </Panel>
          </Group>
        </Panel>
        <Separator aria-label="Resize panes" className={`w-1 cursor-col-resize ${separatorClass}`} />
        <Panel defaultSize="40%" minSize="25%" className="flex min-h-0 min-w-0 flex-col">
          {runInfo ? (
            <RunView
              info={runInfo}
              run={run}
              log={log}
              lostContact={lostContact}
              cancelling={cancelling}
              onCancel={cancel}
              onRunAgain={() => leaveRun(true)}
              onBack={() => leaveRun(false)}
              onOpenRecord={openRecord}
            />
          ) : (
            <ChangesPanel
              connectionId={connectionId}
              entities={entities}
              capabilities={capabilities}
              capabilitiesLoading={capabilitiesQuery.isLoading}
              capabilitiesError={capabilitiesQuery.isError ? toBulkDataUpdaterError(capabilitiesQuery.error) : null}
              onRetryCapabilities={() => void capabilitiesQuery.refetch()}
              hasRecords={loaded != null}
              tab={tab}
              onTabChange={setTab}
              changes={changes}
              onChangesChange={setChanges}
              onAddChange={() => setChanges((current) => [...current, newChange()])}
              statecode={statecode}
              statuscode={statuscode}
              onStatusChange={(state, reason) => {
                setStatecode(state);
                setStatuscode(reason);
              }}
              options={options}
              onOptionsChange={setOptions}
              onBatchSizeBlur={() => setOptions((o) => ({ ...o, batchSize: String(clampBatchSize(o.batchSize)) }))}
              onDelayBlur={() => setOptions((o) => ({ ...o, delay: String(clampDelay(o.delay)) }))}
              runLabel={runLabel}
              runDisabledReason={runDisabledReason}
              onRun={() => {
                setStartError(null);
                setConfirmOpen(true);
              }}
            />
          )}
        </Panel>
      </Group>
      <ConfirmModal
        open={confirmOpen}
        summary={summary}
        busy={starting}
        errorText={startError}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void confirmStart()}
      />
    </>
  );
}
