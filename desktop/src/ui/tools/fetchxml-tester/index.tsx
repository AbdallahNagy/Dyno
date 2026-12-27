import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useConnection, useTabConnection } from "../../shared/connections";
import { useToolLaunch } from "../../shared/workspace";
import { useToolStatus } from "../../shared/status";
import { usePrimaryAction } from "../../shared/keyboard";
import { Button, Checkbox, Spinner, ToastProvider, ToolSurface, useToast } from "../../shared/ui";
import { useEntityViews } from "./api/useEntityViews";
import { useQueryLibrary } from "./api/useQueryLibrary";
import { useRunFetch } from "./api/useRunFetch";
import { ConfirmModal } from "./components/ConfirmModal";
import { QueryEditor } from "./components/QueryEditor";
import { QueryLibrary } from "./components/QueryLibrary";
import { ResultsPanel } from "./components/ResultsPanel";
import { QueryDetailsModal } from "./components/QueryDetailsModal";
import { buildExecuteRequest, emptyFetchMessage } from "./model/executeRequest";
import { fetchErrorMessage } from "./model/fetchError";
import { formatXml, XmlFormatError } from "./model/formatXml";
import { normalizeFetchXml, type QueryDetails } from "./model/queryLibrary";
import { resultSummary } from "./model/resultSummary";
import { SAMPLE_FETCH_XML } from "./model/sampleQuery";
import type { FetchResult, SavedQuery } from "./model/types";

export default function FetchXmlTester() {
  return (
    <ToastProvider>
      <FetchXmlTesterPage />
    </ToastProvider>
  );
}

function FetchXmlTesterPage() {
  const { connectionId } = useTabConnection();
  const connection = useConnection(connectionId);
  const { showToast } = useToast();
  const library = useQueryLibrary();
  const [fetchXml, setFetchXml] = useState(SAMPLE_FETCH_XML);
  const [showFormatted, setShowFormatted] = useState(false);
  const [search, setSearch] = useState("");
  const [allEnvironments, setAllEnvironments] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [showQueryLibrary, setShowQueryLibrary] = useState(true);
  const [result, setResult] = useState<FetchResult | null>(null);
  /** The query selected in the library: the editor edits it. With none selected, the editor holds a new query. */
  const [openQueryId, setOpenQueryId] = useState<string | null>(null);
  /** What to do once the user agrees to lose the changes to the selected query. */
  const [discardThen, setDiscardThen] = useState<{ run: () => void } | null>(null);
  const { mutate: runFetch, isPending } = useRunFetch(connectionId || null);
  const launch = useToolLaunch();
  const launchTable = launch.table ?? null;
  const launchView = launch.view;
  const viewsQuery = useEntityViews(launchView && launchTable ? launchTable : null, connectionId || null);
  const appliedLaunchView = useRef(false);

  useEffect(() => {
    if (appliedLaunchView.current || !launchView || !launchTable) return;
    // Wait for an answer: the query stays idle until the tab's connection is known.
    if (!viewsQuery.data && !viewsQuery.isError) return;
    appliedLaunchView.current = true;
    const match = (viewsQuery.data ?? []).find(
      (view) => view.id.toLowerCase() === launchView.id.toLowerCase() && view.kind === launchView.kind,
    );
    if (!match) {
      showToast("The view could not be found.", "info");
      return;
    }
    setOpenQueryId(null);
    try {
      setFetchXml(formatXml(match.fetchXml));
    } catch {
      setFetchXml(match.fetchXml);
    }
  }, [launchTable, launchView, showToast, viewsQuery.data, viewsQuery.isError]);

  const hasQuery = fetchXml.trim().length > 0;
  const openQuery = openQueryId
    ? library.library.queries.find((query) => query.id === openQueryId) ?? null
    : null;
  const openFetchXml = openQuery?.fetchXml ?? null;
  const openQueryChanged = useMemo(
    () => openFetchXml !== null && normalizeFetchXml(fetchXml) !== openFetchXml,
    [fetchXml, openFetchXml],
  );

  const statusContent = isPending
    ? "Running FetchXML…"
    : result
      ? resultSummary(result.records.length, result.moreRecords)
      : null;
  useToolStatus(statusContent);

  const handleExecute = () => {
    const emptyMessage = emptyFetchMessage(fetchXml);
    if (emptyMessage || isPending) return;
    if (!connectionId) {
      showToast("Select a connection before running the query.", "error");
      return;
    }

    runFetch(buildExecuteRequest(fetchXml, showFormatted), {
      onSuccess: (next) => setResult(next),
      onError: (requestError) => showToast(fetchErrorMessage(requestError), "error"),
    });
  };

  const executeEnabled = hasQuery && !isPending;
  usePrimaryAction({
    label: "Execute",
    enabled: executeEnabled,
    run: handleExecute,
  });

  const handleFormat = () => {
    if (isPending) return;
    try {
      setFetchXml(formatXml(fetchXml));
    } catch (formatError) {
      const message = formatError instanceof XmlFormatError
        ? formatError.message
        : "Please check the input XML.";
      showToast(message, "error");
    }
  };

  const handleSave = (value: QueryDetails): string | null => {
    if (!connectionId) return "Select a connection before saving the query.";

    const saved = library.save({
      ...value,
      fetchXml,
      connectionId,
      environment: connection?.displayName ?? connectionId,
    });
    if (!saved.ok) return saved.error;

    setOpenQueryId(saved.query.id);
    setSaveOpen(false);
    showToast("Query saved.", "success");
    return null;
  };

  const handleUpdate = () => {
    if (!openQuery) return;
    const updated = library.updateFetchXml(openQuery.id, fetchXml);
    showToast(updated.ok ? `Updated "${openQuery.name}".` : updated.error, updated.ok ? "success" : "error");
  };

  /** Leaves the selected query, asking first when it has changes that were not saved. */
  const leaveQuery = (run: () => void) => {
    if (openQueryChanged) setDiscardThen({ run });
    else run();
  };

  const handleOpen = (query: SavedQuery) => {
    if (query.id === openQuery?.id) return;
    leaveQuery(() => {
      setFetchXml(query.fetchXml);
      setOpenQueryId(query.id);
    });
  };

  const handleNew = () => {
    if (!openQuery || isPending) return;
    leaveQuery(() => {
      setFetchXml("");
      setOpenQueryId(null);
      setResult(null);
    });
  };

  return (
    <ToolSurface className="gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" onClick={handleFormat} disabled={isPending}>
            Format
          </Button>
          <Button type="button" onClick={handleExecute} disabled={!executeEnabled}>
            Execute
          </Button>
          {isPending ? <Spinner /> : null}
          <label className="flex items-center gap-2 text-xs text-fg">
            <Checkbox
              checked={showFormatted}
              onChange={setShowFormatted}
              id="fetchxml-tester-formatted"
            />
            Show formatted values
          </label>
          {openQuery ? (
            <Button
              type="button"
              variant="secondary"
              className="max-w-72"
              onClick={handleUpdate}
              disabled={!openQueryChanged || !hasQuery || isPending}
            >
              <span className="truncate">Update &quot;{openQuery.name}&quot;</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            onClick={() => setSaveOpen(true)}
            disabled={!hasQuery || isPending}
          >
            {openQuery ? "Save as new" : "Save"}
          </Button>
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => setShowQueryLibrary((visible) => !visible)}
        >
          {showQueryLibrary ? "Hide query library" : "Show query library"}
        </Button>
      </div>

      <Group
        key={showQueryLibrary ? "with-library" : "full-width"}
        className="flex min-h-0 flex-1"
      >
        <Panel
          defaultSize={showQueryLibrary ? "70%" : "100%"}
          minSize="35%"
          className="flex min-h-0 min-w-0 flex-col"
        >
          <Group orientation="vertical" className="flex min-h-0 flex-1">
            <Panel defaultSize="42%" minSize="22%" className="flex min-h-0 flex-col gap-2">
              <div className="text-xs text-fg">FetchXML</div>
              <QueryEditor value={fetchXml} onChange={setFetchXml} onExecute={handleExecute} />
            </Panel>
            <Separator className="my-1 h-1 cursor-row-resize bg-raised transition-colors hover:bg-accent" />
            <Panel minSize="25%" className="flex min-h-0 flex-col">
              <ResultsPanel result={result} envUrl={connection?.envUrl ?? null} />
            </Panel>
          </Group>
        </Panel>

        {showQueryLibrary ? (
          <>
            <Separator className="mx-1 w-1 cursor-col-resize bg-raised transition-colors hover:bg-accent" />
            <Panel defaultSize="30%" minSize="18%" className="flex min-h-0 min-w-0 flex-col">
              <QueryLibrary
                library={library}
                connectionId={connectionId ?? ""}
                search={search}
                onSearchChange={setSearch}
                allEnvironments={allEnvironments}
                onAllEnvironmentsChange={setAllEnvironments}
                activeQueryId={openQuery?.id ?? null}
                onOpen={handleOpen}
                onNew={handleNew}
              />
            </Panel>
          </>
        ) : null}
      </Group>

      <QueryDetailsModal
        open={saveOpen}
        title={openQuery ? "Save as new query" : "Save query"}
        initial={{ name: "", description: "", collectionId: null }}
        collections={library.library.collections}
        onClose={() => setSaveOpen(false)}
        onSubmit={handleSave}
      />
      <ConfirmModal
        open={discardThen !== null}
        title="Discard changes"
        confirmLabel="Discard changes"
        onClose={() => setDiscardThen(null)}
        onConfirm={() => {
          discardThen?.run();
          setDiscardThen(null);
        }}
      >
        <p>Your changes to &quot;{openQuery?.name}&quot; are not saved.</p>
      </ConfirmModal>
    </ToolSurface>
  );
}
