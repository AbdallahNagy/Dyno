import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { createPortal, flushSync } from "react-dom";
import { ChevronDown, Play, Save, Square } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { bridgeErrorMessage } from "../../../platform/bridgeErrorMessage";
import { desktopBridge, type TextFile } from "../../../platform/desktopBridge";
import { useConnection } from "../../../shared/connections";
import { usePrimaryAction } from "../../../shared/keyboard";
import { useToolStatus } from "../../../shared/status";
import {
  Alert,
  Button,
  cn,
  CodeEditor,
  type CodeEditorHandle,
  type CodeSelection,
  Menu,
  Tabs,
  Tooltip,
  useToast,
} from "../../../shared/ui";
import { convertToFetchXml, formatSql, suggest } from "../api/sqlQueryApi";
import { type SqlRun, useSqlRun } from "../api/useSqlRun";
import { problemOf } from "../model/problem";
import { isBlankQuery, type SavedQuery } from "../model/queries";
import { selectionSql, statusText } from "../model/text";
import type { FetchXmlToSql, SqlMessage } from "../model/types";
import { type Conversion, FetchXmlTab } from "./FetchXmlTab";
import { MessagesTab } from "./MessagesTab";
import { PasteFetchXmlModal } from "./PasteFetchXmlModal";
import { ProblemAlert } from "./ProblemAlert";
import { ResultsTab } from "./ResultsTab";
import { RowLimitInput } from "./RowLimitInput";
import { ToolbarDivider } from "./ToolbarDivider";

const EXAMPLE = "SELECT TOP 10 name, createdon FROM account ORDER BY createdon DESC";

const SLOW_SAVE_MS = 3_000;

type OutputTab = "results" | "messages" | "fetchxml";

/** One open query. All but the name and the file only say how it starts. */
export interface QueryDocument extends SavedQuery {
  key: number;
  execute: boolean;
}

/** What the user can change inside the query. */
export type QueryDraft = Pick<SavedQuery, "text" | "savedText" | "rowLimit">;

/** What the tool can do to the query that is showing. */
export interface QueryEditorHandle {
  execute(): void;
  save(asNew?: boolean): Promise<boolean>;
  insert(text: string, cursorBack: number): void;
  /** Whether nothing would be lost if other SQL took this query's place. */
  isBlank(): boolean;
  /** Shows other SQL instead, as if this query had just been opened with it. */
  load(text: string, execute: boolean): void;
  /** Counts everything as unsaved, because the query's file now holds something else. */
  forgetSaved(): void;
  focus(): void;
}

interface QueryEditorProps {
  ref: Ref<QueryEditorHandle>;
  id: string;
  document: QueryDocument;
  connectionId: string | null;
  /** Queries in the background stay as they are, and go on running. */
  active: boolean;
  /** Where the showing query puts its buttons. */
  toolbar: HTMLElement | null;
  onDraftChange: (key: number, draft: QueryDraft) => void;
  /** The query is now this file. */
  onSaved: (key: number, file: TextFile) => void;
  /** Save as… wrote this query to the file, whatever it held before. */
  onFileReplaced: (key: number, file: TextFile) => void;
}

export function QueryEditor({ ref, id, document, connectionId, active, toolbar, onDraftChange, onSaved, onFileReplaced }: QueryEditorProps) {
  const connection = useConnection(connectionId);
  const { showToast } = useToast();
  const editor = useRef<CodeEditorHandle>(null);
  const [sql, setSql] = useState(document.text);
  const [savedSql, setSavedSql] = useState(document.savedText);
  const [selection, setSelection] = useState<CodeSelection | null>(null);
  const [rowLimit, setRowLimit] = useState(document.rowLimit);
  const [tab, setTab] = useState<OutputTab>("results");
  const [errorLine, setErrorLine] = useState<number | null>(null);
  const [conversion, setConversion] = useState<Conversion | null>(null);
  /** Warnings of a FetchXML conversion. They follow the messages of the last run. */
  const [notes, setNotes] = useState<SqlMessage[]>([]);
  const [pasting, setPasting] = useState(false);
  const [formatting, setFormatting] = useState(false);
  /** Whether results were dropped because the tab moved to another environment. */
  const [moved, setMoved] = useState(false);
  const { run, outdated, start, cancel, markExpired } = useSqlRun(connectionId);
  const running = run?.running ?? false;

  const selected = selection && selection.text.trim() ? selection : null;
  const target = selected ? selectionSql(selected) : sql;
  const hasSql = sql.trim().length > 0;
  const canRun = Boolean(connectionId) && hasSql && !running;

  const execute = (text: string) => {
    setErrorLine(null);
    setNotes([]);
    setTab("results");
    setMoved(false);
    void start(text, rowLimit);
    editor.current?.focus();
  };
  const handleExecute = () => {
    if (canRun) execute(target);
  };

  // Old results must not sit under a new environment's name. The hook drops the run itself.
  const [shownConnection, setShownConnection] = useState(connectionId);
  if (shownConnection !== connectionId) {
    setShownConnection(connectionId);
    setMoved(moved || outdated);
    setConversion(null);
    setNotes([]);
    setErrorLine(null);
  }

  const status = run?.snapshot?.status;
  const resultSetCount = run?.snapshot?.resultSets.length ?? 0;
  useEffect(() => {
    if (status === "completed" && resultSetCount === 0) setTab("messages");
  }, [run?.id, status, resultSetCount]);

  const failedLine = run?.error?.line ?? null;
  useEffect(() => setErrorLine(failedLine), [run?.id, run?.running, failedLine]);

  useEffect(
    () => onDraftChange(document.key, { text: sql, savedText: savedSql, rowLimit }),
    [onDraftChange, document.key, sql, savedSql, rowLimit],
  );

  // Runs once, after the query is on screen. The timer lets React's development double mount start only one.
  useEffect(() => {
    if (!document.execute || !connectionId) return;
    const timer = setTimeout(() => execute(document.text));
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const latest = useRef({ document, sql });
  latest.current = { document, sql };
  // Saves can take long, and more can be asked for in the meantime. Each has a number, in the order of asking.
  const saves = useRef({ asked: 0, moved: 0, last: Promise.resolve<unknown>(undefined) });
  /** `text` is what the user asked to save. What was typed later is not part of it. */
  const writeFile = async (number: number, asNew: boolean, text: string) => {
    // A later Save as… has already written this text, or newer text, to the file the query has now.
    const isOver = () => number < saves.current.moved;
    if (isOver()) return true;
    const { document } = latest.current;
    const toOwnFile = document.fileId !== null && !asNew;
    try {
      let file: TextFile | null;
      if (toOwnFile) {
        const slow = setTimeout(() => showToast(`Still saving ${document.name}. The drive is slow to answer.`, "info"), SLOW_SAVE_MS);
        const version = await desktopBridge.writeTextFile(document.fileId!, text, document.fileVersion).finally(() => clearTimeout(slow));
        file = { id: document.fileId!, name: document.name, version };
      } else {
        file = await desktopBridge.saveTextFileAs("sql", /\.sql$/i.test(document.name) ? document.name : `${document.name}.sql`, text);
        if (!file) return false;
      }
      // At once, because the next save needs the new version.
      flushSync(() => {
        if (!toOwnFile) onFileReplaced(document.key, file);
        if (isOver()) return;
        if (!toOwnFile) saves.current.moved = number;
        onSaved(document.key, file);
        setSavedSql(text);
      });
      showToast(`Saved ${file.name}.`, "success");
      return true;
    } catch (error) {
      showToast(`The query could not be saved. ${bridgeErrorMessage(error)}`, "error");
      return false;
    }
  };
  // One after the other. Only Save as… does not wait, because it is the way out when a drive does not answer. What is
  // asked for after it waits for it, because it says which file the query has from then on.
  const save = (asNew = false): Promise<boolean> => {
    const { asked, last } = saves.current;
    const text = latest.current.sql;
    const write = () => writeFile(asked + 1, asNew, text);
    const saving = asNew ? write() : last.then(write);
    saves.current.asked = asked + 1;
    saves.current.last = asNew ? saving.then((saved) => (saved ? undefined : last)) : saving;
    return saving;
  };

  useImperativeHandle(ref, () => ({
    execute: handleExecute,
    save,
    insert: (text, cursorBack) => editor.current?.insertWord(text, cursorBack),
    isBlank: () => isBlankQuery({ ...document, text: sql, savedText: savedSql }),
    load: (text, runIt) => {
      // This is other SQL now, so a save that is still running says nothing about it.
      saves.current.moved = ++saves.current.asked;
      setSql(text);
      setSavedSql(text);
      setErrorLine(null);
      if (runIt && connectionId) execute(text);
      else editor.current?.focus();
    },
    forgetSaved: () => setSavedSql(""),
    focus: () => editor.current?.focus(),
  }));

  const showFetchXml = async () => {
    if (!connectionId || !hasSql) return;
    const pending: Conversion = { editorText: sql, pending: true, result: null, problem: null };
    setConversion(pending);
    setTab("fetchxml");
    let done: Conversion;
    try {
      done = { ...pending, pending: false, result: await convertToFetchXml(connectionId, target) };
    } catch (error) {
      done = { ...pending, pending: false, problem: problemOf(error) };
      setErrorLine(done.problem?.line ?? null);
    }
    // Another conversion, or another environment, may have taken its place.
    setConversion((current) => (current === pending ? done : current));
  };

  const handleConverted = ({ sql: converted, warnings }: FetchXmlToSql) => {
    setPasting(false);
    editor.current?.append(converted);
    if (warnings.length === 0) return;
    setNotes((current) => [...current, ...warnings.map((text) => ({ kind: "warning" as const, text }))]);
    setTab("messages");
  };

  const format = async () => {
    if (!connectionId || !hasSql) return;
    setFormatting(true);
    try {
      const formatted = await formatSql(connectionId, sql);
      // Whoever typed on in the meantime must not lose that.
      if (latest.current.sql === sql) editor.current?.replaceAll(formatted);
    } catch (error) {
      const { message, line } = problemOf(error);
      setErrorLine(line ?? null);
      showToast(line ? `The SQL could not be formatted. Line ${line}: ${message}` : `The SQL could not be formatted. ${message}`, "error");
    } finally {
      setFormatting(false);
    }
  };

  const goToLine = (line: number) => editor.current?.goToLine(line);
  const suggestions = useCallback(
    (text: string, position: number, signal: AbortSignal) =>
      connectionId ? suggest(connectionId, text, position, signal) : Promise.resolve({ items: [], replaceLength: 0 }),
    [connectionId],
  );

  const buttons = (
    <>
      <div className="flex items-center">
        <Tooltip content="Save query (Ctrl+S)">
          <Button variant="ghost" size="sm" className="px-1.5" aria-label="Save query" onClick={() => void save()}>
            <Save size={16} aria-hidden="true" />
          </Button>
        </Tooltip>
        <Menu
          trigger={
            <Button variant="ghost" size="sm" className="px-0.5" aria-label="More ways to save">
              <ChevronDown size={12} aria-hidden="true" />
            </Button>
          }
          items={[
            { label: "Save", shortcut: "Ctrl+S", onSelect: () => void save() },
            { label: "Save as…", shortcut: "Ctrl+Shift+S", onSelect: () => void save(true) },
          ]}
        />
      </div>
      <ToolbarDivider />
      <Tooltip content={selected ? "Execute the selected SQL (F5 or Ctrl+Enter)" : "Execute the query (F5 or Ctrl+Enter)"}>
        <Button variant="ghost" size="sm" onClick={handleExecute} disabled={!canRun}>
          <Play size={14} aria-hidden="true" className="fill-ok text-ok" />
          Execute
        </Button>
      </Tooltip>
      <Tooltip content="Stop the query">
        <Button variant="ghost" size="sm" className="px-1.5" aria-label={run?.cancelling ? "Stopping…" : "Stop"} onClick={cancel} disabled={!running || run?.cancelling}>
          <Square size={14} aria-hidden="true" className={cn(running && "fill-danger text-danger")} />
        </Button>
      </Tooltip>
      <ToolbarDivider />
      <Menu
        trigger={
          <Button variant="ghost" size="sm" disabled={!connectionId}>
            Convert
            <ChevronDown size={12} aria-hidden="true" />
          </Button>
        }
        items={[
          { label: "SQL to FetchXML", disabled: !hasSql, onSelect: () => void showFetchXml() },
          { label: "FetchXML to SQL…", onSelect: () => setPasting(true) },
        ]}
      />
      <Tooltip content="Lay out the SQL again, one clause per line">
        <Button variant="ghost" size="sm" onClick={() => void format()} disabled={!connectionId || !hasSql || formatting}>
          Format
        </Button>
      </Tooltip>
      <ToolbarDivider />
      <RowLimitInput value={rowLimit} onChange={setRowLimit} />
    </>
  );

  return (
    // Hidden, not removed: a query in the background keeps its undo steps, results and pane sizes.
    <div
      id={id}
      role="tabpanel"
      aria-label={document.name}
      aria-hidden={active ? undefined : true}
      inert={!active}
      className={cn("absolute inset-0 flex flex-col", !active && "invisible")}
    >
      {active && toolbar ? createPortal(buttons, toolbar) : null}
      {active ? <Shown canRun={canRun} onExecute={handleExecute} status={statusText(connectionId, run)} /> : null}
      <Group orientation="vertical" className="flex min-h-0 flex-1">
        <Panel defaultSize="45%" minSize="20%" className="flex min-h-0 flex-col">
          <CodeEditor
            ref={editor}
            aria-label="SQL"
            language="sql"
            className="min-h-0 flex-1 rounded-none border-0"
            placeholder="SELECT name FROM account"
            value={sql}
            onChange={(value) => {
              setSql(value);
              setErrorLine(null);
            }}
            onSelectionChange={setSelection}
            onSubmit={handleExecute}
            suggest={suggestions}
            suggestingLabel="Loading tables…"
            errorLine={errorLine}
            autoFocus
          />
        </Panel>
        <Separator
          aria-label="Resize panes"
          className="h-1 cursor-row-resize bg-raised transition-colors hover:bg-accent active:bg-accent"
        />
        <Panel minSize="25%" className="flex min-h-0 flex-col">
          <RunOutcome run={run} onGoToLine={goToLine} onTryAgain={() => run && execute(run.sql)} />
          <Tabs
            aria-label="Query output"
            className="flex-1"
            value={tab}
            onValueChange={(value) => setTab(value as OutputTab)}
            items={[
              {
                value: "results",
                label: "Results",
                content: (
                  <ResultsTab
                    run={run}
                    connectionId={connectionId}
                    movedTo={moved ? (connection?.displayName ?? "this environment") : null}
                    onInsertExample={
                      hasSql
                        ? null
                        : () => {
                            setSql(EXAMPLE);
                            editor.current?.focus();
                          }
                    }
                    onExpired={markExpired}
                  />
                ),
              },
              {
                value: "messages",
                label: "Messages",
                content: <MessagesTab messages={[...(run?.messages ?? []), ...notes]} onGoToLine={goToLine} />,
              },
              {
                value: "fetchxml",
                label: "FetchXML",
                content: (
                  <FetchXmlTab
                    conversion={conversion}
                    changed={conversion !== null && conversion.editorText !== sql}
                    onUpdate={() => void showFetchXml()}
                    onGoToLine={goToLine}
                  />
                ),
              },
            ]}
          />
        </Panel>
      </Group>
      {pasting && connectionId ? (
        <PasteFetchXmlModal connectionId={connectionId} onClose={() => setPasting(false)} onConverted={handleConverted} />
      ) : null}
    </div>
  );
}

/** The app has one status line and one main action for the whole tool, so only the showing query sets them. */
function Shown({ canRun, onExecute, status }: { canRun: boolean; onExecute: () => void; status: string | null }) {
  usePrimaryAction({ label: "Execute", enabled: canRun, run: onExecute });
  useToolStatus(status);
  return null;
}

/** How the run ended, when that is not simply with results. */
function RunOutcome({ run, onGoToLine, onTryAgain }: { run: SqlRun | null; onGoToLine: (line: number) => void; onTryAgain: () => void }) {
  if (!run) return null;
  const alert = run.expired ? (
    <Alert>These results are no longer available. Execute the query again.</Alert>
  ) : run.error ? (
    <ProblemAlert problem={run.error} onGoToLine={onGoToLine} onTryAgain={onTryAgain} />
  ) : run.snapshot?.status === "cancelled" ? (
    <Alert>Query stopped.</Alert>
  ) : null;
  return alert ? <div className="shrink-0 p-2">{alert}</div> : null;
}
