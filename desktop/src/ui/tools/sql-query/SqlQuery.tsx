import { useCallback, useEffect, useId, useRef, useState } from "react";
import { RotateCw } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { desktopBridge } from "../../platform/desktopBridge";
import { useConnection, useTabConnection } from "../../shared/connections";
import { usePrimaryAction } from "../../shared/keyboard";
import { useToolStatus } from "../../shared/status";
import {
  Alert,
  Button,
  CodeEditor,
  type CodeEditorHandle,
  type CodeSelection,
  Select,
  Tabs,
  ToastProvider,
  Toolbar,
  ToolSurface,
  Tooltip,
  useToast,
} from "../../shared/ui";
import { convertToFetchXml, refreshMetadata, suggest } from "./api/sqlQueryApi";
import { type SqlRun, useSqlRun } from "./api/useSqlRun";
import { type Conversion, FetchXmlTab } from "./components/FetchXmlTab";
import { MessagesTab } from "./components/MessagesTab";
import { PasteFetchXmlModal } from "./components/PasteFetchXmlModal";
import { ProblemAlert } from "./components/ProblemAlert";
import { ResultsTab } from "./components/ResultsTab";
import { problemOf } from "./model/problem";
import { durationText, rowsText, selectionSql } from "./model/text";
import type { FetchXmlToSql, SqlMessage } from "./model/types";

const ROW_LIMITS = [1_000, 5_000, 10_000];
const DEFAULT_ROW_LIMIT = 5_000;
const EXAMPLE = "SELECT TOP 10 name, createdon FROM account ORDER BY createdon DESC";
const ENGINE_URL = "https://github.com/MarkMpn/Sql4Cds";

type OutputTab = "results" | "messages" | "fetchxml";

export default function SqlQuery() {
  return (
    <ToastProvider>
      <SqlQueryPage />
    </ToastProvider>
  );
}

function SqlQueryPage() {
  const connectionId = useTabConnection().connectionId || null;
  const connection = useConnection(connectionId);
  const { showToast } = useToast();
  const rowLimitId = useId();
  const editor = useRef<CodeEditorHandle>(null);
  const [sql, setSql] = useState("");
  const [selection, setSelection] = useState<CodeSelection | null>(null);
  const [rowLimit, setRowLimit] = useState(DEFAULT_ROW_LIMIT);
  const [tab, setTab] = useState<OutputTab>("results");
  const [errorLine, setErrorLine] = useState<number | null>(null);
  const [conversion, setConversion] = useState<Conversion | null>(null);
  /** Warnings of a FetchXML conversion. They follow the messages of the last run. */
  const [notes, setNotes] = useState<SqlMessage[]>([]);
  const [pasting, setPasting] = useState(false);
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
  const handleRun = () => {
    if (canRun) execute(target);
  };
  usePrimaryAction({ label: selected ? "Run selection" : "Run", enabled: canRun, run: handleRun });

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

  useToolStatus(statusText(connectionId, run));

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

  const refresh = async () => {
    if (!connectionId) return;
    try {
      await refreshMetadata(connectionId);
      showToast("Tables and columns refreshed.", "success");
    } catch (error) {
      showToast(problemOf(error).message, "error");
    }
  };

  const goToLine = (line: number) => editor.current?.goToLine(line);
  const suggestions = useCallback(
    (text: string, position: number, signal: AbortSignal) =>
      connectionId ? suggest(connectionId, text, position, signal) : Promise.resolve({ items: [], replaceLength: 0 }),
    [connectionId],
  );

  return (
    <ToolSurface
      bleed
      toolbar={
        <Toolbar
          aria-label="Query"
          end={
            <>
              {running ? (
                <Button variant="secondary" size="sm" onClick={cancel} disabled={run?.cancelling}>
                  {run?.cancelling ? "Cancelling…" : "Cancel"}
                </Button>
              ) : null}
              <Button size="sm" onClick={handleRun} disabled={!canRun}>
                {selected ? "Run selection" : "Run"}
              </Button>
            </>
          }
        >
          <Button variant="secondary" size="sm" onClick={() => void showFetchXml()} disabled={!connectionId || !hasSql}>
            Show FetchXML
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setPasting(true)} disabled={!connectionId}>
            Paste FetchXML
          </Button>
          <label htmlFor={rowLimitId} className="ml-2 whitespace-nowrap text-xs text-fg-muted">
            Row limit
          </label>
          <Select id={rowLimitId} className="w-24" value={rowLimit} onChange={(event) => setRowLimit(Number(event.target.value))}>
            {ROW_LIMITS.map((limit) => (
              <option key={limit} value={limit}>
                {limit.toLocaleString("en-US")}
              </option>
            ))}
          </Select>
          <Tooltip content="Refresh tables and columns">
            <Button
              variant="ghost"
              size="sm"
              className="px-1.5"
              aria-label="Refresh tables and columns"
              onClick={() => void refresh()}
              disabled={!connectionId}
            >
              <RotateCw size={14} aria-hidden="true" />
            </Button>
          </Tooltip>
        </Toolbar>
      }
      statusbar={
        <footer className="flex flex-wrap items-center justify-between gap-x-4 px-3 py-1 text-xs text-fg-muted">
          <span>
            Powered by{" "}
            <button
              type="button"
              className="text-accent-text hover:underline"
              onClick={() => void desktopBridge.openExternalUrl(ENGINE_URL)}
            >
              SQL 4 CDS
            </button>{" "}
            by Mark Carrington
          </span>
          <span>Read-only. Times are in UTC unless the column is time-zone independent.</span>
        </footer>
      }
    >
      <Group orientation="vertical" className="flex min-h-0 flex-1">
        <Panel defaultSize="40%" minSize="20%" className="flex min-h-0 flex-col">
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
            onSubmit={handleRun}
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
    </ToolSurface>
  );
}

/** How the run ended, when that is not simply with results. */
function RunOutcome({ run, onGoToLine, onTryAgain }: { run: SqlRun | null; onGoToLine: (line: number) => void; onTryAgain: () => void }) {
  if (!run) return null;
  const alert = run.expired ? (
    <Alert>These results are no longer available. Run the query again.</Alert>
  ) : run.error ? (
    <ProblemAlert problem={run.error} onGoToLine={onGoToLine} onTryAgain={onTryAgain} />
  ) : run.snapshot?.status === "cancelled" ? (
    <Alert>Query cancelled.</Alert>
  ) : null;
  return alert ? <div className="shrink-0 p-2">{alert}</div> : null;
}

function statusText(connectionId: string | null, run: SqlRun | null): string | null {
  if (!connectionId) return "No environment selected";
  if (!run) return null;
  if (run.running) return `Running query… ${Math.floor((run.snapshot?.elapsedMs ?? 0) / 1000)} s`;
  if (run.error) return run.error.line ? `Query failed on line ${run.error.line}` : "Query failed";
  if (run.expired || !run.snapshot) return null;
  if (run.snapshot.status === "cancelled") return "Query cancelled";
  const [first] = run.snapshot.resultSets;
  if (!first) return `Finished in ${durationText(run.snapshot.elapsedMs)}`;
  return first.truncated ? `Stopped at ${rowsText(first.rowCount)}` : `${rowsText(first.rowCount)} in ${durationText(run.snapshot.elapsedMs)}`;
}
