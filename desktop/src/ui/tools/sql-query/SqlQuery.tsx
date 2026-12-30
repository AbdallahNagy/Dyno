import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { FilePlus2, FolderOpen, PanelLeft } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { bridgeErrorMessage } from "../../platform/bridgeErrorMessage";
import { desktopBridge, type TextFile } from "../../platform/desktopBridge";
import { useConnection, useTabConnection } from "../../shared/connections";
import { StillChangingModal, useCloseGuard, useIsShownTab, useSavedWork, type SavedWork } from "../../shared/workspace";
import { Button, EmptyState, Spinner, ToastProvider, Toolbar, ToolSurface, Tooltip, useToast } from "../../shared/ui";
import { restoreQueries } from "./api/restoreQueries";
import { CloseQueryModal } from "./components/CloseQueryModal";
import { ObjectExplorer } from "./components/ObjectExplorer";
import { type QueryActivity, type QueryDocument, type QueryDraft, QueryEditor, type QueryEditorHandle } from "./components/QueryEditor";
import { QueryTabs } from "./components/QueryTabs";
import { ToolbarDivider } from "./components/ToolbarDivider";
import { selectTopSql } from "./model/explorer";
import { blankQuery, cleanQueryName, nextQueryName, type SavedQueries, toSavedQueries } from "./model/queries";

const ENGINE_URL = "https://github.com/MarkMpn/Sql4Cds";

export default function SqlQuery() {
  return (
    <ToastProvider>
      <SavedQueriesLoader />
    </ToastProvider>
  );
}

const inFile = ({ id, name, version }: TextFile) => ({ fileId: id, name, fileVersion: version });

function SavedQueriesLoader() {
  const { showToast } = useToast();
  const work = useSavedWork<SavedQueries>({
    restore: restoreQueries,
    onSaveFailed: (error) => showToast(`Your queries are not being kept for next time. ${bridgeErrorMessage(error)} Save them as files before you close this tab.`, "error"),
  });
  return work ? <SqlQueryPage work={work} /> : <Restoring />;
}

/** Only files on a slow drive take long enough to show it. */
function Restoring() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(setSlow, 400, true);
    return () => clearTimeout(timer);
  }, []);
  return slow ? (
    <div role="status" className="flex flex-1 items-center justify-center gap-2 text-sm text-fg-muted">
      <Spinner />
      Opening your queries…
    </div>
  ) : null;
}

function SqlQueryPage({ work }: { work: SavedWork<SavedQueries> }) {
  const connectionId = useTabConnection().connectionId || null;
  const connection = useConnection(connectionId);
  const { showToast } = useToast();
  const [exploring, setExploring] = useState(true);
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  const [documents, setDocuments] = useState<QueryDocument[]>(() =>
    (work.restored?.queries ?? [blankQuery(nextQueryName([]))]).map((query, key) => ({ ...query, key, execute: false })),
  );
  const lastKey = useRef(documents.length - 1);
  const [active, setActive] = useState(work.restored?.active ?? 0);
  const [unsaved, setUnsaved] = useState<ReadonlySet<number>>(new Set());
  const [closing, setClosing] = useState<number | null>(null);
  const [activities, setActivities] = useState<ReadonlyMap<number, QueryActivity>>(new Map());
  /** The query to close whose changes would be cut off. */
  const [stopping, setStopping] = useState<number | null>(null);
  const visible = useIsShownTab();
  const id = useId();
  const panelId = (key: number) => `${id}-query-${key}`;
  const editors = useRef(new Map<number, QueryEditorHandle>());
  const drafts = useRef(new Map<number, QueryDraft>());
  // A file dialog or a slow save can end long after it started. These say how things are by then.
  const latest = useRef({ documents, active, closing });
  latest.current = { documents, active, closing };
  const shown = () => editors.current.get(latest.current.active);
  const hasChanges = (key: number) => {
    const draft = drafts.current.get(key);
    return draft !== undefined && draft.text !== draft.savedText;
  };
  const changingNow = documents.flatMap(({ key, name }) => {
    const { changing } = activities.get(key) ?? {};
    return changing ? [`${name}: ${changing}`] : [];
  });
  useCloseGuard(changingNow.length > 0 ? changingNow.join(". ") : null);
  const stoppingText = stopping === null ? null : activities.get(stopping)?.changing;
  const closingDocument = documents.find(({ key }) => key === closing);

  const update = (key: number, change: Partial<QueryDocument>) =>
    setDocuments((current) => current.map((document) => (document.key === key ? { ...document, ...change } : document)));

  const add = (start: { text?: string; execute?: boolean; file?: TextFile } = {}) => {
    const key = ++lastKey.current;
    const { text = "", execute = false, file } = start;
    setDocuments((current) => [
      ...current,
      {
        ...blankQuery(file?.name ?? nextQueryName(current.map(({ name }) => name))),
        key, execute, text, savedText: text, fileId: file?.id ?? null, fileVersion: file?.version ?? "",
      },
    ]);
    setActive(key);
  };

  /** Shows SQL in the current query when that one is still blank, or else in a new one. */
  const show = (text: string, { execute = false, file }: { execute?: boolean; file?: TextFile } = {}) => {
    const editor = shown();
    if (!editor?.isBlank()) return add({ text, execute, file });
    if (file) update(latest.current.active, inFile(file));
    editor.load(text, execute, file ?? null);
  };

  const insert = (text: string, cursorBack: number) => {
    const editor = shown();
    if (editor) editor.insert(text, cursorBack);
    else showToast("No query is open. Press New Query first.", "info");
  };

  const open = async () => {
    try {
      const file = await desktopBridge.openTextFile("sql");
      if (!file) return;
      const known = latest.current.documents.find((document) => document.fileId === file.id);
      if (!known) return show(file.content, { file });
      setActive(known.key);
      if (known.fileVersion === file.version) return;
      if (hasChanges(known.key)) {
        return showToast(`${file.name} was changed since you opened it. Your own changes are still here. Use Save as… to keep both versions.`, "info");
      }
      update(known.key, inFile(file));
      editors.current.get(known.key)?.load(file.content, false, file);
    } catch (error) {
      showToast(`The file could not be opened. ${bridgeErrorMessage(error)}`, "error");
    }
  };

  const handleFileReplaced = (key: number, file: TextFile) => {
    // It can be the file of another open query, whose text is then in no file any more.
    for (const other of latest.current.documents) {
      if (other.key === key || other.fileId !== file.id) continue;
      update(other.key, { fileId: null, fileVersion: "" });
      editors.current.get(other.key)?.unlink();
    }
  };

  const remove = (key: number) => {
    const { documents: open, active: showing } = latest.current;
    const index = open.findIndex((document) => document.key === key);
    const left = open.filter((document) => document.key !== key);
    const next = left[index] ?? left[left.length - 1];
    flushSync(() => {
      setClosing(null);
      setDocuments(left);
      if (key === showing && next) setActive(next.key);
    });
    drafts.current.delete(key);
    setActivities((current) => new Map([...current].filter(([other]) => other !== key)));
    // The button that had the focus is gone, and the keys must go on working.
    shown()?.focus();
  };
  const saveAndClose = async (key: number) => {
    // Whoever cancels, or chooses not to save, no longer wants a save that is still waiting for a slow drive.
    const saved = await editors.current.get(key)?.save(() => latest.current.closing === key);
    // A slow save leaves time to cancel and type on. Then the query stays.
    if (latest.current.closing !== key) return;
    if (!saved) setClosing(null);
    else if (!hasChanges(key)) remove(key);
  };
  const closeSaved = (key: number) => (hasChanges(key) ? setClosing(key) : remove(key));
  const close = (key: number) => (activities.get(key)?.changing ? setStopping(key) : closeSaved(key));
  // It can end while the question is open. Then there is nothing left to ask.
  useEffect(() => {
    if (stopping !== null && !stoppingText) setStopping(null);
  }, [stopping, stoppingText]);

  const canRename = (key: number) => {
    const document = documents.find((item) => item.key === key);
    if (!document?.fileId) return true;
    showToast(`This query is the file ${document.name}. Use Save as… to give it another name.`, "info");
    return false;
  };
  const rename = (key: number, typed: string) => {
    const name = cleanQueryName(typed);
    if (name) update(key, { name });
  };

  const { changed } = work;
  const keep = useCallback(
    () =>
      changed(() => {
        const { documents: open, active: showing } = latest.current;
        return toSavedQueries(
          open.map(({ key, name, fileId, fileVersion, ...start }) => {
            const { text, savedText, rowLimit } = drafts.current.get(key) ?? start;
            return { name, fileId, fileVersion, text, savedText, rowLimit };
          }),
          open.findIndex(({ key }) => key === showing),
        );
      }),
    [changed],
  );
  useEffect(keep, [keep, documents, active, connectionId]);

  const handleDraft = useCallback((key: number, draft: QueryDraft) => {
    drafts.current.set(key, draft);
    keep();
    const isUnsaved = draft.text !== draft.savedText;
    setUnsaved((current) => {
      if (current.has(key) === isUnsaved) return current;
      const next = new Set(current);
      if (isUnsaved) next.add(key);
      else next.delete(key);
      return next;
    });
  }, [keep]);

  const handleActivity = useCallback((key: number, activity: QueryActivity) => setActivities((current) => new Map(current).set(key, activity)), []);

  const handleKey = (event: KeyboardEvent) => {
    // A dialog's keys arrive here too, because it is part of the tool.
    if (event.defaultPrevented || event.altKey || (event.target as Element).closest("[role=dialog]")) return;
    const command = event.ctrlKey || event.metaKey;
    // The physical key, so that shortcuts work while an Arabic or other layout is on.
    const key = command ? (/^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace("Key", "").toLowerCase()) : event.key;
    if (!command && !event.shiftKey && key === "F5") shown()?.execute();
    else if (command && !event.shiftKey && key === "n") add();
    else if (command && !event.shiftKey && key === "o") void open();
    else if (command && key === "s") void (event.shiftKey ? shown()?.saveAs() : shown()?.save());
    else return;
    event.preventDefault();
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1" onKeyDown={handleKey}>
      <ToolSurface
        bleed
        toolbar={
          <Toolbar
            aria-label="Query"
            className="px-2 py-1"
            end={
              <button
                type="button"
                className="whitespace-nowrap text-xs text-accent-text hover:underline"
                onClick={() => void desktopBridge.openExternalUrl(ENGINE_URL)}
              >
                SQL 4 CDS by Mark Carrington
              </button>
            }
          >
            <Tooltip content={exploring ? "Hide the Object Explorer" : "Show the Object Explorer"}>
              <Button variant="ghost" size="sm" className="px-1.5" aria-label="Object Explorer" aria-pressed={exploring} onClick={() => setExploring(!exploring)}>
                <PanelLeft size={16} aria-hidden="true" />
              </Button>
            </Tooltip>
            <ToolbarDivider />
            <Tooltip content="New query (Ctrl+N)">
              <Button variant="ghost" size="sm" onClick={() => add()}>
                <FilePlus2 size={16} aria-hidden="true" />
                New Query
              </Button>
            </Tooltip>
            <Tooltip content="Open a saved query (Ctrl+O)">
              <Button variant="ghost" size="sm" className="px-1.5" aria-label="Open a saved query" onClick={() => void open()}>
                <FolderOpen size={16} aria-hidden="true" />
              </Button>
            </Tooltip>
            <div ref={setToolbar} className="contents" />
          </Toolbar>
        }
      >
        <Group orientation="horizontal" className="flex min-h-0 flex-1">
          {exploring ? (
            <Panel id="sql-explorer" defaultSize="260px" minSize="160px" maxSize="50%" groupResizeBehavior="preserve-pixel-size" className="min-h-0 min-w-0">
              <ObjectExplorer
                connectionId={connectionId}
                connectionName={connection?.displayName ?? "This environment"}
                onInsert={insert}
                onSelectTop={(table) => show(selectTopSql(table), { execute: true })}
              />
            </Panel>
          ) : null}
          {exploring ? (
            <Separator
              aria-label="Resize the Object Explorer"
              className="w-1 cursor-col-resize bg-raised transition-colors hover:bg-accent active:bg-accent"
            />
          ) : null}
          <Panel id="sql-queries" minSize="40%" className="flex min-h-0 min-w-0 flex-col">
            {documents.length > 0 ? (
              <QueryTabs
                tabs={documents.map(({ key, name }) => ({ key, name, unsaved: unsaved.has(key), asking: key !== active && (activities.get(key)?.asking ?? false) }))}
                active={active}
                panelId={panelId}
                onSelect={setActive}
                onClose={close}
                canRename={canRename}
                onRename={rename}
              />
            ) : (
              <EmptyState
                className="h-full"
                title="No query is open"
                // Focused, so that the shortcuts still work after the last query closed.
                action={<Button variant="secondary" autoFocus onClick={() => add()}>New Query</Button>}
              />
            )}
            <div className="relative min-h-0 flex-1">
              {documents.map((document) => (
                <QueryEditor
                  key={document.key}
                  ref={(handle) => {
                    if (handle) editors.current.set(document.key, handle);
                    else editors.current.delete(document.key);
                  }}
                  id={panelId(document.key)}
                  document={document}
                  connectionId={connectionId}
                  active={document.key === active}
                  visible={visible}
                  toolbar={toolbar}
                  onDraftChange={handleDraft}
                  onActivity={handleActivity}
                  onSaved={(key, file) => update(key, inFile(file))}
                  onFileReplaced={handleFileReplaced}
                />
              ))}
            </div>
          </Panel>
        </Group>
      </ToolSurface>
      {stopping !== null && stoppingText ? (
        <StillChangingModal
          messages={[stoppingText]}
          onStay={() => setStopping(null)}
          onStop={() => {
            setStopping(null);
            // Now, because the question about unsaved SQL can stay open for long.
            editors.current.get(stopping)?.stop();
            closeSaved(stopping);
          }}
        />
      ) : null}
      {closingDocument ? (
        <CloseQueryModal
          name={closingDocument.name}
          onCancel={() => setClosing(null)}
          onDiscard={() => remove(closingDocument.key)}
          onSave={() => saveAndClose(closingDocument.key)}
        />
      ) : null}
    </div>
  );
}
