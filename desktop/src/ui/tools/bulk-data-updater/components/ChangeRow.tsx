import { X } from "lucide-react";
import type { EntityInfo } from "../../../shared/contracts/dataverse";
import { Button, Checkbox, Combobox, Field, Input, Select, Textarea, Tooltip } from "../../../shared/ui";
import { actionsFor, canCopy, changeError, dateInputType, isTextKind } from "../model/changes";
import type { ChangeAction, ChangeDraft, ColumnInfo } from "../model/types";
import { LookupPicker } from "./LookupPicker";

export function ChangeRow({
  draft,
  columns,
  usedColumns,
  connectionId,
  entities,
  showErrors,
  disabled,
  onChange,
  onRemove,
}: {
  draft: ChangeDraft;
  columns: readonly ColumnInfo[];
  usedColumns: ReadonlySet<string>;
  connectionId: string;
  entities: readonly EntityInfo[];
  showErrors: boolean;
  disabled: boolean;
  onChange: (draft: ChangeDraft) => void;
  onRemove: () => void;
}) {
  const column = columns.find((c) => c.logicalName === draft.column);
  const error = showErrors ? changeError(draft, columns) : null;
  const columnError = error === "Choose a column." ? error : null;
  const valueError = columnError ? null : error;
  const actions = actionsFor(column);

  const columnOptions = columns
    .filter((c) => c.updatable)
    .map((c) => ({
      value: c.logicalName,
      label: c.displayName,
      description: c.logicalName,
      disabled: c.logicalName !== draft.column && usedColumns.has(c.logicalName),
    }));

  const changeColumn = (name: string) => {
    const next = columns.find((c) => c.logicalName === name);
    const action: ChangeAction =
      draft.action === "template" && !isTextKind(next?.kind) ? "set" : draft.action;
    onChange({ ...draft, column: name, action, text: "", choices: [], lookup: null, sourceColumn: "" });
  };

  return (
    <div className="flex flex-col gap-2 rounded-sm border border-line bg-raised p-3">
      <div className="flex items-start gap-2">
        <Field label="Column" error={columnError} className="min-w-0 flex-1">
          <Combobox
            value={draft.column}
            options={columnOptions}
            onChange={changeColumn}
            placeholder="Select a column"
            disabled={disabled}
          />
        </Field>
        <Field label="Action" className="w-40 shrink-0">
          <Select
            value={draft.action}
            disabled={disabled}
            onChange={(event) => onChange({ ...draft, action: event.target.value as ChangeAction })}
          >
            {actions.map((action) => (
              <option key={action.value} value={action.value}>
                {action.label}
              </option>
            ))}
          </Select>
        </Field>
        <Tooltip content="Remove">
          <Button variant="ghost" size="sm" aria-label="Remove change" className="mt-5" disabled={disabled} onClick={onRemove}>
            <X size={14} aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>

      {column ? (
        <ValueEditor
          draft={draft}
          column={column}
          columns={columns}
          connectionId={connectionId}
          entities={entities}
          error={valueError}
          disabled={disabled}
          onChange={onChange}
        />
      ) : null}
      {column?.isSecured ? (
        <p className="text-xs text-fg-muted">
          This column is secured. Records fail if your field security profile does not allow updates.
        </p>
      ) : null}

      <label className="flex items-start gap-2 text-sm text-fg">
        <Checkbox
          checked={draft.onlyIfChanged}
          disabled={disabled}
          onChange={(checked) => onChange({ ...draft, onlyIfChanged: checked })}
          className="mt-0.5"
        />
        <span className="flex flex-col">
          Only if changed
          <span className="text-xs text-fg-muted">Skip records that already hold this value.</span>
        </span>
      </label>
    </div>
  );
}

function ValueEditor({
  draft,
  column,
  columns,
  connectionId,
  entities,
  error,
  disabled,
  onChange,
}: {
  draft: ChangeDraft;
  column: ColumnInfo;
  columns: readonly ColumnInfo[];
  connectionId: string;
  entities: readonly EntityInfo[];
  error: string | null;
  disabled: boolean;
  onChange: (draft: ChangeDraft) => void;
}) {
  switch (draft.action) {
    case "clear":
      return <p className="text-xs text-fg-muted">Sets the column to empty.</p>;
    case "copy": {
      const sources = columns
        .filter((c) => canCopy(c, column))
        .map((c) => ({ value: c.logicalName, label: c.displayName, description: c.logicalName }));
      return (
        <Field label="Copy from" hint="Copies the value from the same record." error={error}>
          <Combobox
            value={draft.sourceColumn}
            options={sources}
            onChange={(value) => onChange({ ...draft, sourceColumn: value })}
            placeholder="Select a column"
            emptyMessage="No column on this table can be copied into this one."
            disabled={disabled}
          />
        </Field>
      );
    }
    case "template":
      return (
        <Field label="Template" hint="Use {logicalname} to insert a column value from the same record." error={error}>
          <Input
            value={draft.template}
            onChange={(event) => onChange({ ...draft, template: event.target.value })}
            placeholder="{firstname} {lastname}"
            className="font-mono"
            disabled={disabled}
          />
        </Field>
      );
    default: {
      const editor = (
        <SetValueEditor
          draft={draft}
          column={column}
          connectionId={connectionId}
          entities={entities}
          disabled={disabled}
          onChange={onChange}
        />
      );
      // Lookups and multi-select choices are several controls, so they cannot share one field label.
      if (column.kind === "lookup" || column.kind === "choices") {
        return (
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-fg-muted">Value</span>
            {editor}
            {error ? <p className="text-xs text-danger">{error}</p> : null}
          </div>
        );
      }
      return (
        <Field label="Value" error={error}>
          {editor}
        </Field>
      );
    }
  }
}

function SetValueEditor({
  draft,
  column,
  connectionId,
  entities,
  disabled,
  onChange,
}: {
  draft: ChangeDraft;
  column: ColumnInfo;
  connectionId: string;
  entities: readonly EntityInfo[];
  disabled: boolean;
  onChange: (draft: ChangeDraft) => void;
}) {
  const setText = (text: string) => onChange({ ...draft, text });
  switch (column.kind) {
    case "memo":
      return <Textarea rows={3} value={draft.text} disabled={disabled} onChange={(e) => setText(e.target.value)} />;
    case "integer":
    case "bigint":
    case "decimal":
    case "double":
    case "money":
      return (
        <Input
          type="number"
          value={draft.text}
          disabled={disabled}
          step={column.kind === "integer" || column.kind === "bigint" ? 1 : "any"}
          onChange={(e) => setText(e.target.value)}
        />
      );
    case "datetime":
      return (
        <Input
          type={dateInputType(column)}
          value={draft.text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
        />
      );
    case "boolean":
      return (
        <Select value={draft.text} disabled={disabled} onChange={(e) => setText(e.target.value)}>
          <option value="">Select…</option>
          {(column.options ?? []).map((option) => (
            <option key={option.value} value={String(option.value)}>
              {option.label}
            </option>
          ))}
        </Select>
      );
    case "choice":
      return (
        <Combobox
          value={draft.text}
          options={(column.options ?? []).map((o) => ({ value: String(o.value), label: o.label }))}
          onChange={setText}
          placeholder="Select an option"
          disabled={disabled}
        />
      );
    case "choices":
      return (
        <div role="group" className="flex max-h-40 flex-col gap-1 overflow-auto">
          {(column.options ?? []).map((option) => (
            <label key={option.value} className="flex items-center gap-2 text-sm text-fg">
              <Checkbox
                checked={draft.choices.includes(option.value)}
                disabled={disabled}
                onChange={(checked) =>
                  onChange({
                    ...draft,
                    choices: checked
                      ? [...draft.choices, option.value]
                      : draft.choices.filter((value) => value !== option.value),
                  })
                }
              />
              {option.label}
            </label>
          ))}
        </div>
      );
    case "lookup":
      return (
        <LookupPicker
          connectionId={connectionId}
          column={column}
          entities={entities}
          value={draft.lookup}
          onChange={(lookup) => onChange({ ...draft, lookup })}
        />
      );
    default:
      return <Input value={draft.text} disabled={disabled} onChange={(e) => setText(e.target.value)} />;
  }
}
