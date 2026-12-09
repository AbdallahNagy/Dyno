import type {
  ChangeAction,
  ChangeDraft,
  ChangeRequest,
  ColumnInfo,
  ColumnKind,
  OptionInfo,
  StateInfo,
} from "./types";

let draftCounter = 0;

export function newChange(): ChangeDraft {
  draftCounter += 1;
  return {
    key: `change-${draftCounter}`,
    column: "",
    action: "set",
    text: "",
    choices: [],
    lookup: null,
    sourceColumn: "",
    template: "",
    onlyIfChanged: false,
  };
}

export function isTextKind(kind: ColumnKind | undefined): boolean {
  return kind === "text" || kind === "memo";
}

export function actionsFor(column: ColumnInfo | undefined): { value: ChangeAction; label: string }[] {
  const actions: { value: ChangeAction; label: string }[] = [
    { value: "set", label: "Set value" },
    { value: "clear", label: "Clear" },
    { value: "copy", label: "Copy from column" },
  ];
  if (isTextKind(column?.kind)) actions.push({ value: "template", label: "Text template" });
  return actions;
}

/** Mirrors the sidecar's copy matrix, so the source list only offers columns the run accepts. */
export function canCopy(source: ColumnInfo, target: ColumnInfo): boolean {
  if (source.logicalName === target.logicalName) return false;
  const from = source.kind;
  switch (target.kind) {
    case "text":
    case "memo":
      return from === "text" || from === "memo";
    case "bigint":
      return from === "integer" || from === "bigint";
    case "integer":
    case "decimal":
    case "double":
    case "money":
    case "boolean":
      return from === target.kind;
    case "choice":
    case "choices": {
      if (from !== target.kind) return false;
      if (source.optionSetName && source.optionSetName === target.optionSetName) return true;
      const values = new Set((target.options ?? []).map((o) => o.value));
      return (source.options ?? []).every((o) => values.has(o.value));
    }
    case "datetime":
      return from === "datetime" && source.dateBehavior === target.dateBehavior;
    case "lookup": {
      if (from !== "lookup") return false;
      const targets = new Set(target.targets ?? []);
      return (source.targets ?? []).every((t) => targets.has(t));
    }
    default:
      return false;
  }
}

export function templateColumns(template: string): string[] {
  const names = [...template.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!.trim().toLowerCase());
  return [...new Set(names)];
}

/** Input type for a date column: date for date-only columns, datetime-local otherwise. */
export function dateInputType(column: ColumnInfo): "date" | "datetime-local" {
  return column.dateBehavior === "DateOnly" || column.dateFormat === "DateOnly" ? "date" : "datetime-local";
}

function decimals(text: string): number {
  const dot = text.indexOf(".");
  return dot < 0 ? 0 : text.length - dot - 1;
}

function checkRange(value: number, column: ColumnInfo): string | null {
  const min = column.minValue;
  const max = column.maxValue;
  if ((min != null && value < min) || (max != null && value > max)) {
    return `Enter a value from ${(min ?? -Infinity).toLocaleString("en-US")} to ${(max ?? Infinity).toLocaleString("en-US")}.`;
  }
  return null;
}

function valueError(draft: ChangeDraft, column: ColumnInfo): string | null {
  const text = draft.text.trim();
  switch (column.kind) {
    case "text":
    case "memo":
      if (!draft.text) return "Enter a value, or use Clear.";
      if (column.maxLength != null && draft.text.length > column.maxLength)
        return `This column allows ${column.maxLength.toLocaleString("en-US")} characters.`;
      return null;
    case "integer":
      if (!/^-?\d+$/.test(text)) return "Enter a whole number.";
      return checkRange(Number(text), column);
    case "bigint":
      return /^-?\d+$/.test(text) ? null : "Enter a whole number.";
    case "decimal":
    case "double":
    case "money": {
      if (!/^-?\d+(\.\d+)?$/.test(text)) return "Enter a number.";
      if (column.kind !== "double" && column.precision != null && decimals(text) > column.precision)
        return `This column allows ${column.precision} decimal places.`;
      return checkRange(Number(text), column);
    }
    case "boolean":
    case "choice":
      return text === "" ? "Choose a value." : null;
    case "choices":
      return draft.choices.length === 0 ? "Choose at least one option, or use Clear." : null;
    case "datetime":
      return text === "" || Number.isNaN(new Date(text).getTime()) ? "Enter a date." : null;
    case "lookup":
      return draft.lookup ? null : "Choose a record.";
    default:
      return "This column type cannot be set.";
  }
}

/** The first problem with a change row, or null when it is ready to run. */
export function changeError(draft: ChangeDraft, columns: readonly ColumnInfo[]): string | null {
  const column = columns.find((c) => c.logicalName === draft.column);
  if (!column) return "Choose a column.";
  switch (draft.action) {
    case "set":
      return valueError(draft, column);
    case "clear":
      return null;
    case "copy": {
      const source = columns.find((c) => c.logicalName === draft.sourceColumn);
      if (!source) return "Choose a column to copy from.";
      return canCopy(source, column) ? null : "This column cannot be copied into the target.";
    }
    case "template": {
      if (!isTextKind(column.kind)) return "Text templates only fill text columns.";
      if (!draft.template.trim()) return "Enter a template.";
      const known = new Set(columns.map((c) => c.logicalName));
      const unknown = templateColumns(draft.template).find((name) => !known.has(name));
      return unknown != null ? `No column named ${unknown} on this table.` : null;
    }
  }
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Typed JSON the sidecar converts with the column metadata. Dates follow the column's time zone behavior. */
export function encodeValue(draft: ChangeDraft, column: ColumnInfo): unknown {
  const text = draft.text.trim();
  switch (column.kind) {
    case "text":
    case "memo":
      return draft.text;
    case "integer":
      return Number.parseInt(text, 10);
    case "bigint":
    case "decimal":
    case "double":
    case "money":
      return text; // Sent as text so no digits are lost on the way.
    case "boolean":
      return text === "1";
    case "choice":
      return Number.parseInt(text, 10);
    case "choices":
      return draft.choices;
    case "lookup":
      return draft.lookup ? { id: draft.lookup.id, logicalName: draft.lookup.logicalName } : null;
    case "datetime": {
      if (column.dateBehavior === "DateOnly") return text.slice(0, 10);
      if (column.dateBehavior === "TimeZoneIndependent") return text;
      // UserLocal: the user typed local time; send the instant.
      const local = dateInputType(column) === "date" ? new Date(`${text}T00:00`) : new Date(text);
      return local.toISOString();
    }
    default:
      return null;
  }
}

export function toChangeRequest(draft: ChangeDraft, column: ColumnInfo): ChangeRequest {
  const base = { column: draft.column, action: draft.action, onlyIfChanged: draft.onlyIfChanged };
  switch (draft.action) {
    case "set":
      return { ...base, value: encodeValue(draft, column) };
    case "copy":
      return { ...base, sourceColumn: draft.sourceColumn };
    case "template":
      return { ...base, template: draft.template };
    default:
      return base;
  }
}

function optionLabel(options: readonly OptionInfo[] | null | undefined, value: number): string {
  return options?.find((o) => o.value === value)?.label ?? String(value);
}

/** One line for the confirmation, such as "Industry: Set to Retail, only if changed". */
export function describeChange(draft: ChangeDraft, columns: readonly ColumnInfo[]): string {
  const column = columns.find((c) => c.logicalName === draft.column);
  const name = column?.displayName ?? draft.column;
  let action: string;
  switch (draft.action) {
    case "clear":
      action = "Clear";
      break;
    case "copy":
      action = `Copy from ${columns.find((c) => c.logicalName === draft.sourceColumn)?.displayName ?? draft.sourceColumn}`;
      break;
    case "template":
      action = `Template ${draft.template}`;
      break;
    default:
      action = `Set to ${displayValue(draft, column)}`;
  }
  return `${name}: ${action}${draft.onlyIfChanged ? ", only if changed" : ""}`;
}

function displayValue(draft: ChangeDraft, column: ColumnInfo | undefined): string {
  if (!column) return draft.text;
  switch (column.kind) {
    case "boolean":
    case "choice":
      return optionLabel(column.options, Number.parseInt(draft.text, 10));
    case "choices":
      return draft.choices.map((value) => optionLabel(column.options, value)).join(", ");
    case "lookup":
      return draft.lookup?.name ?? "";
    case "datetime": {
      if (column.dateBehavior !== "UserLocal") return draft.text.replace("T", " ");
      const date = new Date(dateInputType(column) === "date" ? `${draft.text}T00:00` : draft.text);
      return dateInputType(column) === "date"
        ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
        : `${draft.text.replace("T", " ")} (your time)`;
    }
    default:
      return draft.text;
  }
}

export function reasonsFor(states: readonly StateInfo[], statecode: string): OptionInfo[] {
  return states.find((s) => String(s.value) === statecode)?.reasons ?? [];
}

export function isBlockedState(states: readonly StateInfo[], statecode: string): boolean {
  return states.find((s) => String(s.value) === statecode)?.blocked === true;
}
