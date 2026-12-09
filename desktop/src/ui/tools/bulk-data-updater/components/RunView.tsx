import { useMemo, useState } from "react";
import { Alert, Badge, Button, Checkbox, DataTable, ProgressBar } from "../../../shared/ui";
import { endSummary, endTone, formatCount, formatRemaining, isEndStatus } from "../model/run";
import { nextSort } from "../model/records";
import type { RunLogEntry, RunResult, RunState, SortState } from "../model/types";

export interface RunInfo {
  jobId: string;
  connectionId: string;
  environment: string;
  entity: string;
  tableLabel: string;
  action: "update" | "status";
  /** Whether any change has "only if changed", so skipped counts mean something. */
  canSkip: boolean;
  /** Primary names of the picked records, by ID, for the log. */
  names: ReadonlyMap<string, string>;
}

const resultBadge: Record<RunResult, { tone: "ok" | "neutral" | "danger"; label: string }> = {
  updated: { tone: "ok", label: "Updated" },
  skipped: { tone: "neutral", label: "Skipped" },
  failed: { tone: "danger", label: "Failed" },
};

export function RunView({
  info,
  run,
  log,
  lostContact,
  cancelling,
  onCancel,
  onRunAgain,
  onBack,
  onOpenRecord,
}: {
  info: RunInfo;
  run: RunState | null;
  log: RunLogEntry[];
  lostContact: boolean;
  cancelling: boolean;
  onCancel: () => void;
  onRunAgain: () => void;
  onBack: () => void;
  onOpenRecord: (id: string) => void;
}) {
  const [failedOnly, setFailedOnly] = useState(false);
  const [sort, setSort] = useState<SortState | null>(null);
  const ended = isEndStatus(run?.status);

  const rows = useMemo(() => {
    const list = log
      .map((entry, index) => ({ ...entry, index, name: info.names.get(entry.id) ?? "" }))
      .filter((entry) => !failedOnly || entry.result === "failed");
    if (!sort) return list;
    const sign = sort.direction === "asc" ? 1 : -1;
    const value = (row: (typeof list)[number]) =>
      sort.key === "record" ? row.name || row.id : sort.key === "result" ? row.result : row.message;
    return [...list].sort((a, b) => sign * value(a).localeCompare(value(b)));
  }, [failedOnly, info.names, log, sort]);

  const percent = run && run.total > 0 ? Math.round((run.processed / run.total) * 100) : 0;
  const isCancelling = cancelling || run?.status === "cancelling";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden bg-canvas p-3">
      <header className="flex shrink-0 flex-col gap-0.5">
        <h2 className="text-sm font-medium text-fg-strong">
          {info.action === "status" ? "Set status" : "Update columns"} · {info.tableLabel}
        </h2>
        <p className="text-xs text-fg-muted">{info.environment}</p>
      </header>

      {lostContact ? <Alert tone="warn">Lost contact with the run. Retrying…</Alert> : null}

      {run ? (
        <div className="flex shrink-0 flex-col gap-2">
          <ProgressBar
            value={run.processed}
            max={run.total}
            label={`${formatCount(run.processed)} of ${formatCount(run.total)} (${percent}%)`}
          />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg">
            <span>Updated {formatCount(run.succeeded)}</span>
            {info.canSkip ? <span>Skipped {formatCount(run.skipped)}</span> : null}
            <span className={run.failed > 0 ? "text-danger" : undefined}>Failed {formatCount(run.failed)}</span>
            {!ended ? <span>About {formatRemaining(run.estimatedSecondsRemaining)} left</span> : null}
            {run.secondsPerRecord != null ? <span>{run.secondsPerRecord.toFixed(2)} s per record</span> : null}
          </div>
          {!ended && run.pauseSecondsLeft != null ? (
            <p className="text-xs text-fg-muted">{`Pausing ${run.pauseSecondsLeft} s before the next batch.`}</p>
          ) : null}
        </div>
      ) : null}

      {run && ended ? <Alert tone={endTone(run)}>{endSummary(run)}</Alert> : null}

      <div className="flex shrink-0 gap-2">
        {ended ? (
          <>
            <Button variant="primary" onClick={onRunAgain}>
              Run query again
            </Button>
            <Button variant="secondary" onClick={onBack}>
              Back to changes
            </Button>
          </>
        ) : (
          <Button variant="secondary" disabled={isCancelling} onClick={onCancel}>
            {isCancelling ? "Cancelling after this batch…" : "Cancel"}
          </Button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-medium text-fg-muted">Log</h3>
          <label className="flex items-center gap-2 text-xs text-fg">
            <Checkbox checked={failedOnly} onChange={setFailedOnly} />
            Show failed only
          </label>
        </div>
        <DataTable
          columns={[
            {
              key: "record",
              header: "Record",
              sortable: true,
              render: (row) => (
                <span className="flex flex-col">
                  {row.result === "failed" ? (
                    <button
                      type="button"
                      className="text-left text-accent-text hover:underline"
                      onClick={() => onOpenRecord(row.id)}
                    >
                      {row.name || row.id}
                    </button>
                  ) : (
                    <span>{row.name || row.id}</span>
                  )}
                  {row.name ? <span className="font-mono text-xs text-fg-muted">{row.id}</span> : null}
                </span>
              ),
            },
            {
              key: "result",
              header: "Result",
              width: "6rem",
              sortable: true,
              render: (row) => <Badge tone={resultBadge[row.result].tone}>{resultBadge[row.result].label}</Badge>,
            },
            { key: "message", header: "Message", sortable: true, render: (row) => row.message },
          ]}
          rows={rows}
          getRowKey={(row) => String(row.index)}
          sortKey={sort?.key ?? null}
          sortDirection={sort?.direction ?? "asc"}
          onSort={(key) => setSort((current) => nextSort(current, key))}
          emptyMessage="Requests appear here as batches finish."
          className="min-h-0 flex-1"
        />
      </div>
    </div>
  );
}
