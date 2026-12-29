import type { Labels } from "./labels";
import type { Duration, StepRecord, StepValue } from "./types";

/** What a value needs to be shown: display names, and the table the process runs on. */
export interface ValueContext {
  labels: Labels;
  primaryTable: string | undefined;
}

export interface Token {
  text: string;
  /** Logical names, for the tooltip. */
  title: string;
}

function primaryName({ labels, primaryTable }: ValueContext): string {
  return primaryTable ? labels.table(primaryTable) : "Record";
}

/** Names a record a step works on, such as "Account: Primary Contact". Null when Dyno could not read it. */
export function recordToken(record: StepRecord, context: ValueContext): Token | null {
  const { labels, primaryTable } = context;
  switch (record.kind) {
    case "primary":
      return { text: primaryName(context), title: primaryTable ?? "The record the process runs on" };
    case "related":
      return {
        text: `${primaryName(context)}: ${labels.column(primaryTable, record.via ?? "")}`,
        title: `${primaryTable ?? ""}.${record.via ?? ""} (${record.table ?? ""})`,
      };
    case "step":
      return {
        text: `Step ${record.step ?? "?"}${record.name ? `: ${record.name}` : ""}`,
        title: record.table ? `The ${record.table} record of step ${record.step ?? "?"}` : `Output of step ${record.step ?? "?"}`,
      };
    case "argument":
      return { text: record.name ?? "Argument", title: `Argument of the action${record.table ? ` (${record.table})` : ""}` };
    case "unknown":
      return null;
  }
}

/** Names a value that is only known when the process runs, or null for a value of another kind. */
export function runtimeToken(value: StepValue, context: ValueContext): Token | null {
  switch (value.kind) {
    case "column":
    case "recordUrl": {
      const record = value.record && recordToken(value.record, context);
      if (!record || !value.record) return null;
      const table = value.table ?? (value.record.kind === "primary" ? context.primaryTable : value.record.table);
      const name = value.kind === "recordUrl" ? "Record URL" : context.labels.column(table, value.column ?? "");
      // "Account: Primary Contact > Full Name", but "Step 2: Subject".
      const nested = value.record.kind === "related" || (value.record.kind === "step" && value.record.name);
      const path = value.record.kind === "related" ? `${context.primaryTable ?? ""}.${value.record.via ?? ""} > ` : "";
      return {
        text: `${record.text}${nested ? " > " : ": "}${name}`,
        title: `${path}${table ?? ""}.${value.column ?? "Record URL"}`,
      };
    }
    case "argument":
      return { text: value.name ?? "", title: "Argument of the action" };
    case "output":
      return { text: `Step ${value.step ?? "?"}: ${value.name ?? ""}`, title: `Output ${value.name ?? ""} of step ${value.step ?? "?"}` };
    case "now":
      return { text: "Execution Time", title: "The time the step runs" };
    default:
      return null;
  }
}

export function durationText(duration: Duration | undefined): string {
  if (!duration) return "0 minutes";
  const parts = (["years", "months", "days", "hours", "minutes"] as const).flatMap((unit) => {
    const amount = duration[unit];
    return amount === 0 ? [] : [`${amount} ${amount === 1 ? unit.slice(0, -1) : unit}`];
  });
  return parts.length === 0 ? "0 minutes" : parts.join(" ");
}

export const OPERATION_SIGNS: Record<string, string> = { Add: "+", Subtract: "−", Multiply: "×", Divide: "÷" };

/** The column a value is for, which gives a choice its label. */
export interface ColumnContext {
  table: string | undefined;
  column: string;
}

export function literalText(value: StepValue, labels: Labels, column?: ColumnContext): string {
  const text = value.text ?? "";
  const label = column ? labels.option(column.table, column.column, text) : null;
  switch (value.type) {
    case "choice":
      return label ? `${label} (${text})` : text;
    case "boolean":
      return label ?? (text === "true" ? "Yes" : "No");
    default:
      return text;
  }
}

/** Whether any part of a value could not be read. */
export function isUnread(value: StepValue | undefined): boolean {
  if (!value) return false;
  return value.kind === "unknown" || value.record?.kind === "unknown" || (value.items?.some(isUnread) ?? false);
}
