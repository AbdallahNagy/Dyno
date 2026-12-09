import type { ReactNode } from "react";
import type { EntityInfo } from "../../../shared/contracts/dataverse";
import { Alert, Button, Checkbox, EmptyState, Field, Input, Select, Spinner, Tabs } from "../../../shared/ui";
import { isBlockedState, reasonsFor } from "../model/changes";
import { MAX_BATCH_SIZE, MAX_DELAY_SECONDS, MIN_BATCH_SIZE } from "../model/run";
import type { Capabilities, ChangeDraft } from "../model/types";
import { ChangeRow } from "./ChangeRow";

export type ChangesTab = "columns" | "status";

export interface OptionsDraft {
  batchSize: string;
  delay: string;
  sendAs: "execute" | "update";
  stopOnFirstError: boolean;
}

export const BLOCKED_STATUS_MESSAGE =
  "Dyno can't set this status in bulk yet. Use the record's own close or qualify action.";

export function ChangesPanel({
  connectionId,
  entities,
  capabilities,
  capabilitiesLoading,
  capabilitiesError,
  onRetryCapabilities,
  hasRecords,
  tab,
  onTabChange,
  changes,
  onChangesChange,
  onAddChange,
  statecode,
  statuscode,
  onStatusChange,
  options,
  onOptionsChange,
  onBatchSizeBlur,
  onDelayBlur,
  runLabel,
  runDisabledReason,
  onRun,
}: {
  connectionId: string;
  entities: readonly EntityInfo[];
  capabilities: Capabilities | undefined;
  capabilitiesLoading: boolean;
  capabilitiesError: string | null;
  onRetryCapabilities: () => void;
  hasRecords: boolean;
  tab: ChangesTab;
  onTabChange: (tab: ChangesTab) => void;
  changes: ChangeDraft[];
  onChangesChange: (changes: ChangeDraft[]) => void;
  onAddChange: () => void;
  statecode: string;
  statuscode: string;
  onStatusChange: (statecode: string, statuscode: string) => void;
  options: OptionsDraft;
  onOptionsChange: (options: OptionsDraft) => void;
  onBatchSizeBlur: () => void;
  onDelayBlur: () => void;
  runLabel: string;
  runDisabledReason: string | null;
  onRun: () => void;
}) {
  let body: ReactNode;
  if (!hasRecords) {
    body = <EmptyState title="Load records to choose what to change." />;
  } else if (capabilitiesLoading) {
    body = (
      <div className="flex flex-1 items-center justify-center p-6">
        <Spinner />
      </div>
    );
  } else if (capabilitiesError || !capabilities) {
    body = (
      <div className="p-3">
        <Alert
          tone="danger"
          action={
            <Button variant="secondary" size="sm" onClick={onRetryCapabilities}>
              Retry
            </Button>
          }
        >
          {capabilitiesError ?? "Could not load the table's columns."}
        </Alert>
      </div>
    );
  } else if (capabilities.blockedReason) {
    body = (
      <div className="p-3">
        <Alert tone="warn">{capabilities.blockedReason}</Alert>
      </div>
    );
  } else {
    const columns = capabilities.columns;
    const used = new Set(changes.map((c) => c.column).filter(Boolean));
    const updateTab = (
      <div className="flex flex-col gap-2 p-3">
        {changes.map((draft) => (
          <ChangeRow
            key={draft.key}
            draft={draft}
            columns={columns}
            usedColumns={used}
            connectionId={connectionId}
            entities={entities}
            showErrors
            disabled={false}
            onChange={(next) => onChangesChange(changes.map((c) => (c.key === draft.key ? next : c)))}
            onRemove={() => onChangesChange(changes.filter((c) => c.key !== draft.key))}
          />
        ))}
        <div>
          <Button variant="secondary" onClick={onAddChange}>
            Add column
          </Button>
        </div>
      </div>
    );

    const states = capabilities.states;
    const reasons = reasonsFor(states, statecode);
    const statusTab =
      states.length === 0 ? (
        <EmptyState title="This table has no status to set." />
      ) : (
        <div className="flex flex-col gap-3 p-3">
          <Field label="Status">
            <Select value={statecode} onChange={(event) => onStatusChange(event.target.value, "")}>
              <option value="">Select a status</option>
              {states.map((state) => (
                <option key={state.value} value={String(state.value)}>
                  {state.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status reason">
            <Select
              value={statuscode}
              disabled={!statecode}
              onChange={(event) => onStatusChange(statecode, event.target.value)}
            >
              <option value="">Select a status reason</option>
              {reasons.map((reason) => (
                <option key={reason.value} value={String(reason.value)}>
                  {reason.label}
                </option>
              ))}
            </Select>
          </Field>
          {isBlockedState(states, statecode) ? <Alert tone="warn">{BLOCKED_STATUS_MESSAGE}</Alert> : null}
        </div>
      );

    body = (
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        <Tabs
          aria-label="Change type"
          value={tab}
          onValueChange={(value) => onTabChange(value as ChangesTab)}
          className="shrink-0 pt-1"
          items={[
            { value: "columns", label: "Update columns", content: updateTab },
            { value: "status", label: "Set status", content: statusTab },
          ]}
        />
        <RunOptionsSection
          options={options}
          onOptionsChange={onOptionsChange}
          onBatchSizeBlur={onBatchSizeBlur}
          onDelayBlur={onDelayBlur}
          statusTab={tab === "status"}
          updateMultipleSupported={capabilities.updateMultiple}
        />
      </div>
    );
  }

  const ready = hasRecords && !!capabilities && !capabilities.blockedReason;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas">
      <div className="shrink-0 border-b border-line bg-surface px-3 py-1.5">
        <h2 className="text-xs font-medium text-fg-muted">Changes</h2>
      </div>
      {body}
      {ready ? (
        <div className="flex shrink-0 items-center gap-3 border-t border-line bg-surface px-3 py-2">
          <Button variant="primary" disabled={runDisabledReason != null} onClick={onRun}>
            {runLabel}
          </Button>
          {runDisabledReason ? <span className="text-xs text-fg-muted">{runDisabledReason}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

function RunOptionsSection({
  options,
  onOptionsChange,
  onBatchSizeBlur,
  onDelayBlur,
  statusTab,
  updateMultipleSupported,
}: {
  options: OptionsDraft;
  onOptionsChange: (options: OptionsDraft) => void;
  onBatchSizeBlur: () => void;
  onDelayBlur: () => void;
  statusTab: boolean;
  updateMultipleSupported: boolean;
}) {
  const sendAs = statusTab ? "execute" : options.sendAs;
  const sendAsHint = statusTab
    ? "Status changes are sent with Execute Multiple."
    : !updateMultipleSupported
      ? "This table does not support Update Multiple."
      : sendAs === "update"
        ? "Each batch succeeds or fails as a whole. One bad record fails the batch."
        : undefined;

  return (
    <section aria-label="Run options" className="flex flex-col gap-3 border-t border-line p-3">
      <h3 className="text-xs font-medium text-fg-muted">Run options</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Batch size">
          <Input
            type="number"
            min={MIN_BATCH_SIZE}
            max={MAX_BATCH_SIZE}
            value={options.batchSize}
            onChange={(event) => onOptionsChange({ ...options, batchSize: event.target.value })}
            onBlur={onBatchSizeBlur}
          />
        </Field>
        <Field label="Send as" hint={sendAsHint}>
          <Select
            value={sendAs}
            disabled={statusTab}
            onChange={(event) => onOptionsChange({ ...options, sendAs: event.target.value as OptionsDraft["sendAs"] })}
          >
            <option value="execute">Execute Multiple</option>
            <option value="update" disabled={!updateMultipleSupported}>
              Update Multiple
            </option>
          </Select>
        </Field>
        <Field label="Pause between batches (seconds)">
          <Input
            type="number"
            min={0}
            max={MAX_DELAY_SECONDS}
            value={options.delay}
            onChange={(event) => onOptionsChange({ ...options, delay: event.target.value })}
            onBlur={onDelayBlur}
          />
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm text-fg">
        <Checkbox
          checked={options.stopOnFirstError}
          onChange={(checked) => onOptionsChange({ ...options, stopOnFirstError: checked })}
          className="mt-0.5"
        />
        <span className="flex flex-col">
          Stop at the first error
          <span className="text-xs text-fg-muted">When off, failed records are logged and the run goes on.</span>
        </span>
      </label>
    </section>
  );
}
