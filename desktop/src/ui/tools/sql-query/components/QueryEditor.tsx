import { useCallback, useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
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
  Switch,
  Tabs,
  Tooltip,
  useToast,
} from "../../../shared/ui";
import { convertToFetchXml, formatSql, suggest } from "../api/sqlQueryApi";
import { openQuestion, type SqlRun, useSqlRun } from "../api/useSqlRun";
import { problemOf } from "../model/problem";
import { isBlankQuery, type SavedQuery } from "../model/queries";
import { changeText, changingText, selectionSql, statusText } from "../model/text";
import { SaveQueue, type SaveActions } from "../model/saveQueue";
import type { FetchXmlToSql, SqlMessage } from "../model/types";
import { ConfirmChangeModal } from "./ConfirmChangeModal";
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

/** What the tool must know about a query it does not show. */
export interface QueryActivity {
  /** What it is changing now, which closing the query would cut off. */
  changing: string | null;
  /** Whether it waits for the user to allow a change. */
  asking: boolean;
}

/** What the tool can do to the query that is showing. */
export interface QueryEditorHandle {
  execute(): void;
  /** Stops the query if it runs. */
  stop(): void;
  /** Whether it was saved. `wanted` is asked when it is this save's turn, which can be much later. */
  save(wanted?: () => boolean): Promise<boolean>;
  saveAs(): Promise<boolean>;
  insert(text: string, cursorBack: number): void;
  /** Whether nothing would be lost if other SQL took this query's place. */
  isBlank(): boolean;
  /** Shows other SQL instead, as if this query had just been opened with it. */
  load(text: string, execute: boolean, file: TextFile | null): void;
  /** The query's file now holds something else, so the query has no file and is unsaved. */
  unlink(): void;
  focus(): void;
}

interface QueryEditorProps {
  ref: Ref<QueryEditorHandle>;
  id: string;
  document: QueryDocument;
  connectionId: string | null;
  /** Queries in the background stay as they are, and go on running. */
  active: boolean;
  /** Whether the user sees the tool. Its dialogs would open over another tab. */
  visible: boolean;
  /** Where the showing query puts its buttons. */
  toolbar: HTMLElement | null;
  onDraftChange: (key: number, draft: QueryDraft) => void;
  onActivity: (key: number, activity: QueryActivity) => void;
  /** The query is now this file. */
  onSaved: (key: number, file: TextFile) => void;
  /** Save as… wrote this query to the file, whatever it held before. */
  onFileReplaced: (key: number, file: TextFile) => void;
}

export function QueryEditor({ ref, id, document, connectionId, active, visible, toolbar, onDraftChange, onActivity, onSaved, onFileReplaced }: QueryEditorProps) {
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
  /** Never kept: a query that opens again, or moves to another environment, starts by only reading. */
  const [allowChanges, setAllowChanges] = useState(false);
  const allowId = useId();
  const { run, outdated, start, cancel, answer, markExpired } = useSqlRun(connectionId, () =>
    showToast(`${document.name} could not be stopped and is still running. Press Stop again.`, "error"),
  );
  const running = run?.running ?? false;

  const selected = selection && selection.text.trim() ? selection : null;
  const target = selected ? selectionSql(selected) : sql;
  const hasSql = sql.trim().length > 0;
  const canRun = Boolean(connectionId) && hasSql && !running;

  const execute = (text: string, mayChange = allowChanges) => {
    setErrorLine(null);
    setNotes([]);
    setTab("results");
    setMoved(false);
    void start(text, rowLimit, mayChange);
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
    setAllowChanges(false);
  }

  const question = openQuestion(run);
  const asking = question !== null;
  const changing = running ? changingText(run?.snapshot) : null;
  useEffect(() => onActivity(document.key, { changing, asking }), [onActivity, document.key, changing, asking]);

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

  const actions: SaveActions = {
    write: (file, text) => {
      const slow = setTimeout(() => showToast(`Still saving ${file.name}. The drive is slow to answer.`, "info"), SLOW_SAVE_MS);
      return desktopBridge.writeTextFile(file.id, text, file.version).finally(() => clearTimeout(slow));
    },
    saveAs: (text) => desktopBridge.saveTextFileAs("sql", /\.sql$/i.test(document.name) ? document.name : `${document.name}.sql`, text),
    // At once, because whoever waits for the save looks at what is unsaved.
    onSaved: (file, text) =>
      flushSync(() => {
        onSaved(document.key, file);
        setSavedSql(text);
      }),
    onReplaced: (file) => flushSync(() => onFileReplaced(document.key, file)),
  };
  const latest = useRef({ sql, actions });
  latest.current = { sql, actions };
  const [saves] = useState(
    () =>
      new SaveQueue(document.fileId === null ? null : { id: document.fileId, name: document.name, version: document.fileVersion }, {
        write: (...args) => latest.current.actions.write(...args),
        saveAs: (...args) => latest.current.actions.saveAs(...args),
        onSaved: (...args) => latest.current.actions.onSaved(...args),
        onReplaced: (...args) => latest.current.actions.onReplaced(...args),
      }),
  );
  const report = async (saving: Promise<TextFile | null>) => {
    try {
      const file = await saving;
      if (file) showToast(`Saved ${file.name}.`, "success");
      return file !== null;
    } catch (error) {
      showToast(`The query could not be saved. ${bridgeErrorMessage(error)}`, "error");
      return false;
    }
  };
  const save = (wanted?: () => boolean) => report(saves.save(latest.current.sql, wanted));
  const saveAs = () => report(saves.saveAs(latest.current.sql));

  useImperativeHandle(ref, () => ({
    execute: handleExecute,
    stop: cancel,
    save,
    saveAs,
    insert: (text, cursorBack) => editor.current?.insertWord(text, cursorBack),
    // A running query with an empty editor would be stopped by the next one.
    isBlank: () => !running && isBlankQuery({ ...document, text: sql, savedText: savedSql }),
    load: (text, runIt, file) => {
      saves.startOver(file);
      setSql(text);
      setSavedSql(text);
      setErrorLine(null);
      // The user allowed changes for other SQL than this.
      setAllowChanges(false);
      if (runIt && connectionId) execute(text, false);
      else editor.current?.focus();
    },
    unlink: () => {
      saves.startOver(null);
      setSavedSql("");
    },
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
      connectionId ? suggest(connectionId, text, position, allowChanges, signal) : Promise.resolve({ items: [], replaceLength: 0 }),
    [connectionId, allowChanges],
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
            { label: "Save as…", shortcut: "Ctrl+Shift+S", onSelect: () => void saveAs() },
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
      <ToolbarDivider />
      <Tooltip content="Let this query run INSERT, UPDATE and DELETE. Dyno asks before each of them.">
        <div className="flex items-center gap-1.5 px-1">
          <Switch id={allowId} size="sm" checked={allowChanges} onChange={setAllowChanges} disabled={!connectionId} />
          <label htmlFor={allowId} className={cn("whitespace-nowrap text-xs", allowChanges ? "font-medium text-warn" : "text-fg")}>Allow changes</label>
        </div>
      </Tooltip>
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
          <RunOutcome
            run={run}
            onGoToLine={goToLine}
            onTryAgain={() => run && execute(run.sql)}
            onAllowChanges={allowChanges ? null : () => setAllowChanges(true)}
          />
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
      {question && active && visible ? (
        <ConfirmChangeModal key={question.id} question={question} connection={connection} onAnswer={(allow) => answer(question, allow)} />
      ) : null}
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
function RunOutcome({ run, onGoToLine, onTryAgain, onAllowChanges }: {
  run: SqlRun | null;
  onGoToLine: (line: number) => void;
  onTryAgain: () => void;
  onAllowChanges: (() => void) | null;
}) {
  if (!run) return null;
  // Whoever ran a query to change data must see what is changed now, however the query ended.
  const changes = !run.running && (run.expired || run.error || run.snapshot?.status === "cancelled") ? (run.snapshot?.changes ?? []) : [];
  const alert = run.expired ? (
    <Alert>These results are no longer available. Execute the query again.</Alert>
  ) : run.error ? (
    <ProblemAlert problem={run.error} onGoToLine={onGoToLine} onTryAgain={changes.length > 0 ? null : onTryAgain} onAllowChanges={onAllowChanges} />
  ) : run.snapshot?.status === "cancelled" ? (
    <Alert>{run.allowChanges && changes.length === 0 ? "Query stopped. It changed no data." : "Query stopped."}</Alert>
  ) : null;
  if (!alert) return null;
  return (
    <div className="flex max-h-40 shrink-0 flex-col gap-2 overflow-auto p-2">
      {alert}
      {changes.length > 0 ? (
        <Alert tone="warn" title="What the query changed">
          <ul className="flex flex-col gap-0.5">
            {changes.map((change, index) => <li key={index}>{changeText(change)}</li>)}
          </ul>
        </Alert>
      ) : null}
    </div>
  );
}
