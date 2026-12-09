import { Alert, Button, Modal } from "../../../shared/ui";
import { formatCount, LARGE_PICK_THRESHOLD } from "../model/run";

export interface ConfirmSummary {
  title: string;
  confirmLabel: string;
  environment: string;
  table: string;
  count: number;
  /** One line per column change, or the status and reason. */
  lines: string[];
  options: string[];
}

export function ConfirmModal({
  open,
  summary,
  busy,
  errorText,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  summary: ConfirmSummary;
  busy: boolean;
  errorText: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open={open} title={summary.title} onClose={onCancel} busy={busy} busyLabel="Starting…" widthClass="max-w-lg">
      <div className="flex flex-col gap-3">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <Row label="Environment" value={summary.environment} />
          <Row label="Table" value={summary.table} />
          <Row label="Records" value={formatCount(summary.count)} />
        </dl>
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-fg-muted">Changes</h3>
          <ul className="flex flex-col gap-0.5 text-sm text-fg-strong">
            {summary.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-fg-muted">Run options</h3>
          <ul className="flex flex-col gap-0.5 text-sm text-fg">
            {summary.options.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
        <p className="text-xs text-fg-muted">
          Only the picked records are changed, with your privileges. Plug-ins, classic workflows, Power Automate
          flows and table business rules run for each record. Form scripts and form business rules do not.
          There is no undo.
        </p>
        {summary.count > LARGE_PICK_THRESHOLD ? (
          <Alert tone="warn">This changes a large number of records.</Alert>
        ) : null}
        {errorText ? <Alert tone="danger">{errorText}</Alert> : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onConfirm} disabled={busy}>
            {summary.confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-fg-muted">{label}</dt>
      <dd className="text-fg-strong">{value}</dd>
    </>
  );
}
