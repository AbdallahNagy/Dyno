import { useMemo } from "react";
import { buildDynamicsRecordUrl, useOpenInBrowser } from "../../../shared/connections";
import { DataTable } from "../../../shared/ui";
import { resultSummary } from "../model/resultSummary";
import type { FetchResult } from "../model/types";

type ResultRow = Record<string, unknown>;

interface ResultsPanelProps {
  result: FetchResult | null;
  envUrl: string | null;
}

export function ResultsPanel({ result, envUrl }: ResultsPanelProps) {
  const openInBrowser = useOpenInBrowser();
  const summary = result ? resultSummary(result.records.length, result.moreRecords) : null;
  const entityLogicalName = result?.entityLogicalName ?? null;

  // DataTable passes the clicked row but not its index, so map each row to its record ID.
  const recordIds = useMemo(() => {
    const ids = new Map<ResultRow, string>();
    if (!result || !envUrl || !entityLogicalName) return ids;
    result.records.forEach((record, index) => {
      const id = result.recordIds?.[index];
      if (typeof id === "string" && id.length > 0) ids.set(record, id);
    });
    return ids;
  }, [result, envUrl, entityLogicalName]);

  const handleOpenRecord = (row: ResultRow) => {
    const recordId = recordIds.get(row);
    if (!envUrl || !entityLogicalName || !recordId) return;
    void openInBrowser(buildDynamicsRecordUrl({ envUrl, entityLogicalName, recordId }));
  };

  return (
    <section aria-label="Results" className="flex h-full min-h-0 flex-1 flex-col gap-2">
      <div className="text-xs text-fg">
        {summary ? `Results - ${summary}` : "Results"}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {!result ? (
          <p className="px-3 py-6 text-center text-xs text-fg-muted">
            Run a query to see records.
          </p>
        ) : result.columns.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-fg-muted">
            No rows returned
          </p>
        ) : (
          <DataTable
            columns={result.columns.map((column) => ({
              key: column,
              header: result.columnLabels?.[column] ?? column,
            }))}
            rows={result.records}
            getRowKey={(_row, index) => String(index)}
            onRowClick={recordIds.size > 0 ? handleOpenRecord : undefined}
            getRowTitle={(row) => (recordIds.has(row) ? "Open record in Dynamics CRM" : undefined)}
            emptyMessage="No rows returned"
          />
        )}
      </div>
    </section>
  );
}
