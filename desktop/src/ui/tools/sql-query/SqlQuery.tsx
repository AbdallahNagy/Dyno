import { useCallback, useId, useRef, useState, type KeyboardEvent } from "react";
import { FilePlus2, FolderOpen, PanelLeft } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { bridgeErrorMessage } from "../../platform/bridgeErrorMessage";
import { desktopBridge, type TextFile } from "../../platform/desktopBridge";
import { useConnection, useTabConnection } from "../../shared/connections";
import { Button, EmptyState, ToastProvider, Toolbar, ToolSurface, Tooltip, useToast } from "../../shared/ui";
import { CloseQueryModal } from "./components/CloseQueryModal";
import { ObjectExplorer } from "./components/ObjectExplorer";
import { type QueryDocument, QueryEditor, type QueryEditorHandle } from "./components/QueryEditor";
import { QueryTabs } from "./components/QueryTabs";
import { ToolbarDivider } from "./components/ToolbarDivider";
import { selectTopSql } from "./model/explorer";

const ENGINE_URL = "https://github.com/MarkMpn/Sql4Cds";

export default function SqlQuery() {
  return (
    <ToastProvider>
      <SqlQueryPage />
    </ToastProvider>
  );
}

const blank = (key: number): QueryDocument => ({ key, name: `Query ${key}`, fileId: null, text: "", execute: false });

function SqlQueryPage() {
  const connectionId = useTabConnection().connectionId || null;
  const connection = useConnection(connectionId);
  const { showToast } = useToast();
  const [exploring, setExploring] = useState(true);
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  const lastKey = useRef(1);
  const [documents, setDocuments] = useState<QueryDocument[]>(() => [blank(1)]);
  const [active, setActive] = useState(1);
  const [unsaved, setUnsaved] = useState<ReadonlySet<number>>(new Set());
  const [closing, setClosing] = useState<number | null>(null);
  const id = useId();
  const panelId = (key: number) => `${id}-query-${key}`;
  const editors = useRef(new Map<number, QueryEditorHandle>());
  const shown = () => editors.current.get(active);
  const closingDocument = documents.find(({ key }) => key === closing);

  const update = (key: number, change: Partial<QueryDocument>) =>
    setDocuments((current) => current.map((document) => (document.key === key ? { ...document, ...change } : document)));

  const add = (start: { text?: string; execute?: boolean; file?: TextFile } = {}) => {
    const key = ++lastKey.current;
    const { text = "", execute = false, file } = start;
    setDocuments((current) => [...current, { ...blank(key), text, execute, ...(file ? { name: file.name, fileId: file.id } : {}) }]);
    setActive(key);
  };

  /** Shows SQL in the current query when that one is still blank, or else in a new one. */
  const show = (text: string, { execute = false, file }: { execute?: boolean; file?: TextFile } = {}) => {
    const editor = shown();
    if (!editor?.isBlank()) return add({ text, execute, file });
    if (file) update(active, { name: file.name, fileId: file.id });
    editor.load(text, execute);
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
      const known = documents.find((document) => document.fileId === file.id);
      if (!known) return show(file.content, { file });
      // Changes made here win over the file. Without any, the file may have changed on disk.
      if (!unsaved.has(known.key)) editors.current.get(known.key)?.load(file.content, false);
      setActive(known.key);
    } catch (error) {
      showToast(`The file could not be opened. ${bridgeErrorMessage(error)}`, "error");
    }
  };

  const remove = (key: number) => {
    setClosing(null);
    const index = documents.findIndex((document) => document.key === key);
    const left = documents.filter((document) => document.key !== key);
    const next = left[index] ?? left[left.length - 1];
    setDocuments(left);
    if (key === active && next) setActive(next.key);
  };
  const close = (key: number) => (unsaved.has(key) ? setClosing(key) : remove(key));

  const handleUnsaved = useCallback((key: number, isUnsaved: boolean) => {
    setUnsaved((current) => {
      if (current.has(key) === isUnsaved) return current;
      const next = new Set(current);
      if (isUnsaved) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const handleKey = (event: KeyboardEvent) => {
    // A dialog's keys arrive here too, because it is part of the tool.
    if (event.defaultPrevented || event.altKey || (event.target as Element).closest("[role=dialog]")) return;
    const command = event.ctrlKey || event.metaKey;
    // The physical key, so that shortcuts work while an Arabic or other layout is on.
    const key = command ? (/^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace("Key", "").toLowerCase()) : event.key;
    if (!command && !event.shiftKey && key === "F5") shown()?.execute();
    else if (command && !event.shiftKey && key === "n") add();
    else if (command && !event.shiftKey && key === "o") void open();
    else if (command && key === "s") void shown()?.save(event.shiftKey);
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
                tabs={documents.map(({ key, name }) => ({ key, name, unsaved: unsaved.has(key) }))}
                active={active}
                panelId={panelId}
                onSelect={setActive}
                onClose={close}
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
                  toolbar={toolbar}
                  onUnsavedChange={handleUnsaved}
                  onSaved={(key, file) => update(key, { name: file.name, fileId: file.id })}
                />
              ))}
            </div>
          </Panel>
        </Group>
      </ToolSurface>
      {closingDocument ? (
        <CloseQueryModal
          name={closingDocument.name}
          onCancel={() => setClosing(null)}
          onDiscard={() => remove(closingDocument.key)}
          onSave={() => void editors.current.get(closingDocument.key)?.save().then((saved) => (saved ? remove(closingDocument.key) : setClosing(null)))}
        />
      ) : null}
    </div>
  );
}
