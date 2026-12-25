import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useConnection, useTabConnection } from "../../shared/connections";
import { useToolLaunch } from "../../shared/workspace";
import { useToolStatus } from "../../shared/status";
import { usePrimaryAction } from "../../shared/keyboard";
import { desktopBridge } from "../../platform/desktopBridge";
import { Button, Checkbox, Spinner, ToastProvider, ToolSurface, useToast } from "../../shared/ui";
import { useEntityViews } from "./api/useEntityViews";
import { useQueryLibrary } from "./api/useQueryLibrary";
import { useRunFetch } from "./api/useRunFetch";
import { CollectionNameModal } from "./components/CollectionNameModal";
import { ImportLibraryModal } from "./components/ImportLibraryModal";
import { QueryEditor } from "./components/QueryEditor";
import { QueryLibrary } from "./components/QueryLibrary";
import { ResultsPanel } from "./components/ResultsPanel";
import { SaveQueryModal, type SaveQueryValues } from "./components/SaveQueryModal";
import { buildExecuteRequest, emptyFetchMessage } from "./model/executeRequest";
import { fetchErrorMessage } from "./model/fetchError";
import { formatXml, XmlFormatError } from "./model/formatXml";
import { filterQueries } from "./model/queryLibrary";
import {
  exportLibraryFile,
  parseCollectionFile,
  serializeCollectionFile,
  suggestedExportName,
  type ClashAction,
  type ImportPreview,
} from "./model/queryLibraryIo";
import { resultSummary } from "./model/resultSummary";
import { SAMPLE_FETCH_XML } from "./model/sampleQuery";
import type { FetchResult, QueryCollection } from "./model/types";

const COLLECTION_FILE_FILTERS = [{ name: "Dyno FetchXML collection", extensions: ["json"] }];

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
  const [collectionModal, setCollectionModal] = useState<
    { mode: "create" } | { mode: "rename"; collection: QueryCollection } | null
  >(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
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
    try {
      setFetchXml(formatXml(match.fetchXml));
    } catch {
      setFetchXml(match.fetchXml);
    }
  }, [launchTable, launchView, showToast, viewsQuery.data, viewsQuery.isError]);

  const hasQuery = fetchXml.trim().length > 0;
  const visibleQueries = useMemo(
    () => filterQueries(library.library, {
      connectionId: connectionId ?? "",
      allEnvironments,
      search,
    }),
    [allEnvironments, connectionId, library.library, search],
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

  const handleSave = (values: SaveQueryValues) => {
    if (!connectionId) {
      showToast("Select a connection before saving the query.", "error");
      return;
    }

    const saved = library.save({
      fetchXml,
      name: values.name,
      description: values.description,
      connectionId,
      environment: connection?.displayName ?? connectionId,
      collectionId: values.collectionId,
    });
    if (!saved.ok) {
      showToast(saved.error, "error");
      return;
    }

    setSaveOpen(false);
    showToast("Query saved.", "success");
  };

  const handleDelete = (id: string) => {
    if (!library.remove(id)) {
      showToast("The query could not be deleted.", "error");
    }
  };

  const handleReload = () => {
    if (!library.reload()) {
      showToast("The query library could not be reloaded.", "error");
    }
  };

  const handleCollectionConfirm = (name: string) => {
    const result = collectionModal?.mode === "rename"
      ? library.updateCollection(collectionModal.collection.id, name)
      : library.addCollection(name);
    if (!result.ok) {
      showToast(result.error, "error");
      return;
    }
    setCollectionModal(null);
    showToast(collectionModal?.mode === "rename" ? "Collection renamed." : "Collection created.", "success");
  };

  const handleExport = async (collection?: QueryCollection) => {
    try {
      const file = exportLibraryFile(library.library, collection?.id);
      const saved = await desktopBridge.saveTextFile({
        title: collection ? `Export ${collection.name}` : "Export query library",
        suggestedName: suggestedExportName(collection?.name),
        content: serializeCollectionFile(file),
        filters: COLLECTION_FILE_FILTERS,
      });
      if (saved) showToast(collection ? "Collection exported." : "Query library exported.", "success");
    } catch {
      showToast("The collection could not be exported.", "error");
    }
  };

  const handleImportPick = async () => {
    if (!connectionId) {
      showToast("Select a connection before importing queries.", "error");
      return;
    }
    try {
      const opened = await desktopBridge.openTextFile({
        title: "Import FetchXML collection",
        filters: COLLECTION_FILE_FILTERS,
      });
      if (!opened) return;
      if ("error" in opened) {
        setImportPreview(null);
        setImportError(opened.error);
        setImportOpen(true);
        return;
      }
      const parsed = parseCollectionFile(opened.content, library.library);
      if (!parsed.ok) {
        setImportPreview(null);
        setImportError(parsed.error);
        setImportOpen(true);
        return;
      }
      setImportError(null);
      setImportPreview(parsed.preview);
      setImportOpen(true);
    } catch {
      showToast("The collection file could not be opened.", "error");
    }
  };

  const handleImport = (clashActions: Record<string, ClashAction>) => {
    if (!importPreview || !connectionId) return;
    const imported = library.importFile(importPreview.file, clashActions, {
      connectionId,
      environment: connection?.displayName ?? connectionId,
    });
    if (!imported.ok) {
      setImportError(imported.error);
      return;
    }
    setImportOpen(false);
    setImportPreview(null);
    showToast("Queries imported.", "success");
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
          <Button
            type="button"
            variant="secondary"
            onClick={() => setSaveOpen(true)}
            disabled={!hasQuery || isPending}
          >
            Save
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
                library={library.library}
                visibleQueries={visibleQueries}
                search={search}
                onSearchChange={setSearch}
                allEnvironments={allEnvironments}
                onAllEnvironmentsChange={setAllEnvironments}
                onReload={handleReload}
                onOpen={(query) => setFetchXml(query.fetchXml)}
                onDelete={(query) => handleDelete(query.id)}
                onMove={(query, collectionId) => {
                  if (!library.relocate(query.id, collectionId)) {
                    showToast("The query could not be moved.", "error");
                  }
                }}
                onReorder={(query, toIndex) => {
                  if (!library.reorder(query.id, toIndex)) {
                    showToast("The query order could not be saved.", "error");
                  }
                }}
                onCreateCollection={() => setCollectionModal({ mode: "create" })}
                onRenameCollection={(collection) => setCollectionModal({ mode: "rename", collection })}
                onDeleteCollection={(collection) => {
                  if (!library.removeCollection(collection.id)) {
                    showToast("The collection could not be deleted.", "error");
                    return;
                  }
                  showToast("Collection deleted. Its queries are now ungrouped.", "success");
                }}
                onExportLibrary={() => void handleExport()}
                onExportCollection={(collection) => void handleExport(collection)}
                onImport={() => void handleImportPick()}
              />
            </Panel>
          </>
        ) : null}
      </Group>

      <SaveQueryModal
        open={saveOpen}
        collections={library.library.collections}
        onClose={() => setSaveOpen(false)}
        onSave={handleSave}
      />
      <CollectionNameModal
        open={collectionModal !== null}
        title={collectionModal?.mode === "rename" ? "Rename collection" : "New collection"}
        initialName={collectionModal?.mode === "rename" ? collectionModal.collection.name : ""}
        confirmLabel={collectionModal?.mode === "rename" ? "Rename" : "Create"}
        onClose={() => setCollectionModal(null)}
        onConfirm={handleCollectionConfirm}
      />
      <ImportLibraryModal
        open={importOpen}
        preview={importPreview}
        error={importError}
        onClose={() => {
          setImportOpen(false);
          setImportPreview(null);
          setImportError(null);
        }}
        onImport={handleImport}
      />
    </ToolSurface>
  );
}
