import { useState } from "react";
import { Badge, Button } from "../../../shared/ui";
import type { ManyToManyJobStatus } from "../api/useRunJobs";
import { targetStateLabels, type TargetState } from "../model/runState";

export interface TargetResultRow {
  id: string;
  name: string;
  state: TargetState;
  job?: ManyToManyJobStatus;
  canRetry: boolean;
}

interface TargetResultsTableProps {
  rows: TargetResultRow[];
  onRetry: (id: string) => void;
}

const badgeTones = {
  pending: "neutral",
  running: "accent",
  succeeded: "ok",
  partial: "warn",
  failed: "danger",
} as const;

export function TargetResultsTable({ rows, onRetry }: TargetResultsTableProps) {
  if (rows.length === 0) return null;
  return (
    <div className="border border-line rounded-sm overflow-auto">
      <table className="w-full text-sm text-fg border-collapse">
        <thead className="bg-surface">
          <tr>
            {["Target", "State", "Associated", "Already linked", "Not found", "Disassociated", "Failed", ""].map(
              (header) => (
                <th
                  key={header || "actions"}
                  className="text-left px-3 py-2 text-xs font-medium text-fg-muted border-b border-line"
                >
                  {header}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <ResultRow key={row.id} row={row} onRetry={onRetry} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ResultRow({ row, onRetry }: { row: TargetResultRow; onRetry: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const job = row.job;
  return (
    <>
      <tr className="border-b border-line last:border-0">
        <td className="px-3 py-2">{row.name}</td>
        <td className="px-3 py-2">
          <Badge tone={badgeTones[row.state]}>{targetStateLabels[row.state]}</Badge>
        </td>
        <td className="px-3 py-2 tabular-nums">{job?.associated ?? "—"}</td>
        <td className="px-3 py-2 tabular-nums">{job?.alreadyLinked ?? "—"}</td>
        <td className="px-3 py-2 tabular-nums">{job?.notFound ?? "—"}</td>
        <td className="px-3 py-2 tabular-nums">{job?.disassociated ?? "—"}</td>
        <td className="px-3 py-2 tabular-nums">{job?.failed ?? "—"}</td>
        <td className="px-3 py-2">
          <div className="flex items-center gap-2 justify-end">
            {job && job.errors.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setOpen((value) => !value)}>
                {open ? "Hide details" : "Details"}
              </Button>
            )}
            {(row.state === "failed" || row.state === "partial") && (
              <Button variant="secondary" size="sm" disabled={!row.canRetry} onClick={() => onRetry(row.id)}>
                Retry
              </Button>
            )}
          </div>
        </td>
      </tr>
      {open && job && (
        <tr className="border-b border-line">
          <td colSpan={8} className="px-3 py-2 bg-canvas">
            {job.errors.map((error, index) => (
              <p key={index} className="text-xs">
                <span className="font-mono text-fg">{error.pair}</span>
                <span className="text-danger"> {error.message}</span>
              </p>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}
