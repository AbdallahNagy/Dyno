import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { buildDynamicsRecordUrl, useConnection, useOpenInBrowser } from "../../../shared/connections";
import { desktopBridge } from "../../../platform/desktopBridge";
import { Alert, Button, EmptyState, Select, Spinner, useToast } from "../../../shared/ui";
import { readCsv, readRows } from "../api/sqlQueryApi";
import type { SqlRun } from "../api/useSqlRun";
import { isGone, problemOf } from "../model/problem";
import { durationText, exportedText, progressText, rowsText, toTsv } from "../model/text";
import { ResultGrid } from "./ResultGrid";

/** Marks the file as UTF-8, which Excel needs to show anything but plain English letters. */
const UTF8_MARK = "\uFEFF";

interface ResultsTabProps {
  run: SqlRun | null;
  connectionId: string | null;
  /** Set after the tab moved to another environment, until the next run. */
  movedTo: string | null;
  /** Null when the editor has text. */
  onInsertExample: (() => void) | null;
  onExpired: () => void;
}

export function ResultsTab({ run, connectionId, movedTo, onInsertExample, onExpired }: ResultsTabProps) {
  if (!connectionId) {
    return <EmptyState title="Select an environment" description="Choose a connection at the bottom of the sidebar." />;
  }

  if (!run) {
    if (movedTo) return <EmptyState title={`Execute the query again to see results from ${movedTo}.`} />;
    return (
      <EmptyState
        title="Execute a query to see its results"
        description="Press F5 or Ctrl+Enter, or select part of the SQL to execute only that. SQL Query only reads data."
        action={onInsertExample ? <Button variant="secondary" onClick={onInsertExample}>Insert example</Button> : undefined}
      />
    );
  }

  const sets = run.snapshot?.resultSets ?? [];
  const progress = run.running ? (
    <span className="flex items-center gap-2 text-fg-muted" role="status">
      <Spinner size={14} />
      {run.cancelling ? "Stopping…" : progressText(run.snapshot?.progress ?? null, run.snapshot?.elapsedMs ?? 0)}
    </span>
  ) : null;

  if (run.id && sets.length > 0) return <ResultSets key={run.id} run={run} progress={progress} onExpired={onExpired} />;
  if (progress) return <div className="flex h-full items-center justify-center p-8 text-sm">{progress}</div>;
  // A query that failed or was cancelled says so above the tabs.
  return run.snapshot?.status === "completed" ? <EmptyState title="The query returned no result set" /> : null;
}

function ResultSets({ run, progress, onExpired }: { run: SqlRun; progress: ReactNode; onExpired: () => void }) {
  const { showToast } = useToast();
  const connection = useConnection(run.connectionId);
  const openInBrowser = useOpenInBrowser(run.connectionId);
  const [chosen, setChosen] = useState(0);
  const [exporting, setExporting] = useState(false);
  const sets = run.snapshot!.resultSets;
  const set = sets[chosen]!;
  const id = run.id!;
  const envUrl = connection?.envUrl;

  const rows = useQuery({
    queryKey: ["sql-query", "rows", id, chosen],
    queryFn: () => readRows(run.connectionId, id, chosen),
    // A finished result set never changes. Up to 10,000 rows are not worth keeping once the tab moves on.
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const gone = isGone(rows.error);
  useEffect(() => {
    if (gone) onExpired();
  }, [gone, onExpired]);

  const openRecord = useCallback(
    (table: string, recordId: string) => {
      if (envUrl) void openInBrowser(buildDynamicsRecordUrl({ envUrl, entityLogicalName: table, recordId }));
    },
    [envUrl, openInBrowser],
  );

  const copy = async () => {
    if (!rows.data) return;
    try {
      await navigator.clipboard.writeText(toTsv(set.columns, rows.data));
      showToast(`Copied ${rowsText(set.rowCount)}.`, "success");
    } catch {
      showToast("The rows could not be copied.", "error");
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const csv = await readCsv(run.connectionId, id, chosen);
      if (await desktopBridge.saveTextFile("sql-query-results.csv", UTF8_MARK + csv)) showToast(exportedText(set), "success");
    } catch (error) {
      if (isGone(error)) onExpired();
      else showToast(problemOf(error).message, "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-2 py-0.5 text-xs">
        {sets.length > 1 ? (
          <Select
            aria-label="Result set"
            className="w-48 shrink-0"
            value={chosen}
            onChange={(event) => setChosen(Number(event.target.value))}
          >
            {sets.map((item, index) => (
              <option key={index} value={index}>
                {`${index + 1} of ${sets.length} (${rowsText(item.rowCount)})`}
              </option>
            ))}
          </Select>
        ) : null}
        {progress ?? (
          <span role="status">
            {rowsText(set.rowCount)} in {durationText(run.snapshot!.elapsedMs)}
            <span className="text-fg-muted" title="Except in columns that are time-zone independent">{" · Times in UTC"}</span>
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" disabled={!rows.data} onClick={() => void copy()}>
            Copy
          </Button>
          <Button variant="ghost" size="sm" disabled={exporting} onClick={() => void exportCsv()}>
            Export CSV
          </Button>
        </div>
      </div>
      {set.truncated ? (
        <Alert tone="warn" className="m-2 shrink-0">
          Stopped at {rowsText(set.rowCount)}. The query has more. Raise the row limit or add a WHERE clause.
        </Alert>
      ) : null}
      <div className="min-h-0 flex-1">
        {rows.data ? (
          <ResultGrid key={chosen} columns={set.columns} rows={rows.data} onOpenRecord={envUrl ? openRecord : null} />
        ) : rows.error && !gone ? (
          <Alert
            tone="danger"
            action={<Button variant="secondary" size="sm" onClick={() => void rows.refetch()}>Try again</Button>}
          >
            {problemOf(rows.error).message}
          </Alert>
        ) : gone ? null : (
          <div className="flex h-full items-center justify-center"><Spinner /></div>
        )}
      </div>
    </div>
  );
}
