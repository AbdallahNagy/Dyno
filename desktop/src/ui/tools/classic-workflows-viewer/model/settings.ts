import type { Labels } from "./labels";
import type { ClassicProcess, Stage } from "./types";

function listed(items: readonly string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]!}`;
}

/** The parts of the sentence under a process name. An action's message name is shown apart, so it can be copied. */
export interface RunSentence {
  before: string;
  messageName?: string;
  after: string;
}

/** One plain sentence that says when a process runs. */
export function runSentence(process: ClassicProcess, labels: Labels): RunSentence {
  const table = process.table ? labels.table(process.table) : null;
  const draft = process.status === "draft" ? " It is a draft, so it does not run now." : "";
  if (process.kind === "action") {
    const on = table ? ` on ${table}` : "";
    return process.messageName
      ? { before: "Runs when ", messageName: process.messageName, after: ` is called${on}.${draft}` }
      : { before: `Runs when its message is called${on}.`, after: draft };
  }

  const events = startEvents(process, labels);
  const others = [
    ...(process.onDemand ? ["when a user starts it"] : []),
    ...(process.childProcess ? ["when another workflow starts it"] : []),
  ];
  if (events.length + others.length === 0) return { before: `Nothing starts this workflow.${draft}`, after: "" };
  const how = process.mode === "realTime" ? "in real time" : "in the background";
  const lead = `Runs ${events.length > 0 ? `${how} ` : ""}${table ? `on ${table}` : ""}`.trimEnd();
  const starts = [...events, ...others].map((start, index, all) => (index > 0 && index === all.length - 1 ? `or ${start}` : start));
  // "Runs …, before a record is deleted", but "Runs … when a record is created".
  return { before: `${lead}${starts[0]!.startsWith("when") ? " " : ", "}${starts.join(", ")}.${draft}`, after: "" };
}

function startEvents(process: ClassicProcess, labels: Labels): string[] {
  const { triggers } = process;
  if (!triggers) return [];
  const columns = listed(triggers.updateColumns.map((column) => labels.column(process.table, column)));
  const word = (stage: Stage | undefined) => stage ?? "when";
  return [
    ...(triggers.onCreate ? [`${word(triggers.createStage)} a record is created`] : []),
    ...(triggers.updateColumns.length > 0 ? [`${word(triggers.updateStage)} ${columns} changes`] : []),
    ...(triggers.onDelete ? [`${word(triggers.deleteStage)} a record is deleted`] : []),
  ];
}

export interface StartLine {
  text: string;
  /** For a change: every column that starts the process, by logical name. */
  columns?: string[];
}

/** One line per way the process starts, for the Settings tab. */
export function startLines(process: ClassicProcess): StartLine[] {
  const { triggers } = process;
  const lines: StartLine[] = [];
  const line = (stage: Stage | undefined, text: string) =>
    stage ? `${stage === "before" ? "Before" : "After"} ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
  if (triggers?.onCreate) lines.push({ text: line(triggers.createStage, "A record is created") });
  if (triggers && triggers.updateColumns.length > 0) {
    lines.push({ text: line(triggers.updateStage, "These columns change"), columns: triggers.updateColumns });
  }

  if (triggers?.onDelete) lines.push({ text: line(triggers.deleteStage, "A record is deleted") });
  if (process.onDemand) lines.push({ text: "A user starts it" });
  if (process.childProcess) lines.push({ text: "Another workflow starts it" });
  return lines;
}

export const MODE_LABELS = { background: "In the background", realTime: "In real time" } as const;

export const SCOPE_LABELS = {
  user: "User",
  businessUnit: "Business unit",
  parentChildBusinessUnits: "Parent and child business units",
  organization: "Organization",
} as const;

/**
 * Whose rights the steps use. Only a real-time workflow has a setting for it. A background one uses its owner's when an
 * event starts it, and those of the person who starts it otherwise.
 */
export function runsAsLines(process: ClassicProcess): string[] {
  if (process.kind === "action") return [];
  if (process.mode === "realTime") {
    return process.runAs ? [process.runAs === "owner" ? "The owner of the workflow" : "The user who caused it"] : [];
  }

  const { triggers } = process;
  const byEvent = !!triggers && (triggers.onCreate || triggers.onDelete || triggers.updateColumns.length > 0);
  if (byEvent && process.onDemand) {
    return ["The owner of the workflow, when an event starts it", "The person who starts it, when it runs on demand"];
  }

  return [...(byEvent ? ["The owner of the workflow"] : []), ...(process.onDemand ? ["The person who starts it"] : [])];
}

const ARGUMENT_TYPES: Record<string, string> = {
  text: "Text",
  integer: "Whole number",
  float: "Floating point number",
  decimal: "Decimal number",
  boolean: "Yes or no",
  date: "Date and time",
  money: "Money",
  choice: "Choice",
  record: "Record",
  entity: "Entity",
  entities: "Entity collection",
  records: "Record collection",
  guid: "Unique identifier",
};

export function argumentType(type: string, table?: string): string {
  const label = ARGUMENT_TYPES[type] ?? type;
  return table ? `${label} (${table})` : label;
}
