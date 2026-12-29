import type { Labels } from "./labels";
import type { Condition, Step, StepRecord, StepValue, UnreadPart } from "./types";
import { isUnread } from "./values";

/** Every step in reading order, nested ones included. */
export function allSteps(steps: readonly Step[]): Step[] {
  return steps.flatMap((step) => [
    step,
    ...(step.branches ?? []).flatMap((branch) => allSteps(branch.steps)),
    ...allSteps(step.children ?? []),
  ]);
}

function isConditionUnread(condition: Condition | undefined): boolean {
  if (!condition) return false;
  return (
    condition.kind === "unknown" ||
    isUnread(condition.left) ||
    (condition.values?.some(isUnread) ?? false) ||
    (condition.items?.some(isConditionUnread) ?? false)
  );
}

/** Whether this step, not the ones inside it, has anything Dyno could not read. */
export function isStepUnread(step: Step): boolean {
  return (
    step.type === "unknown" ||
    step.record?.kind === "unknown" ||
    (step.unread?.length ?? 0) > 0 ||
    (step.type === "stop" && !step.stopStatus) ||
    (step.type === "childWorkflow" && !step.childWorkflow) ||
    (step.type === "action" && !step.messageName) ||
    [step.owner, step.state, step.status, step.message, step.value].some(isUnread) ||
    (step.columns?.some((column) => isUnread(column.value)) ?? false) ||
    (step.inputs?.some((input) => isUnread(input.value)) ?? false) ||
    (step.branches?.some((branch) => isConditionUnread(branch.condition)) ?? false)
  );
}

/** What the parts of a step are called that could not be read. */
export function unreadLabel(step: Step, { part }: UnreadPart): string {
  switch (part) {
    case "columns":
      return step.columns?.length ? "Other columns" : "Columns";
    case "template":
      return "Template";
    case "argument":
      return "Another argument";
    case "wait":
      return "Whether this step waits";
  }
}

export interface StepSummary {
  count: number;
  /** Numbers of the steps with something unread, in reading order. */
  unread: number[];
}

/** Stages and named groups are headings, so they do not count. */
export function summarize(steps: readonly Step[]): StepSummary {
  const numbered = allSteps(steps).filter((step) => step.number !== undefined);
  return { count: numbered.length, unread: numbered.filter(isStepUnread).map((step) => step.number!) };
}

export function countLabel(count: number): string {
  return `${count} ${count === 1 ? "step" : "steps"}`;
}

/** The last part of a class name: Contoso.Steps.CloseTasks is CloseTasks. */
export function shortName(typeName: string): string {
  return typeName.slice(typeName.lastIndexOf(".") + 1);
}

/** What a step does, in words. */
export function stepTitle(step: Step, labels: Labels): string {
  const table = step.table ? labels.table(step.table) : "record";
  switch (step.type) {
    case "update":
      return `Update ${table}`;
    case "create":
      return `Create ${table}`;
    case "sendEmail":
      return "Send email";
    case "assign":
      return `Assign ${table}`;
    case "setState":
      return `Change status of ${table}`;
    case "condition":
      return "Condition";
    case "wait":
      return "Wait";
    case "stage":
      return "Stage";
    case "group":
      return "Steps";
    case "childWorkflow":
      return "Start child workflow";
    case "action":
      return `Call action ${step.messageName ?? ""}`.trim();
    case "custom":
      return `Run custom step ${shortName(step.activityName ?? "")}`.trim();
    case "stop":
      return "Stop workflow";
    case "setArgument":
      return `Set variable or argument ${step.argumentName ?? ""}`.trim();
    case "unknown":
      return step.typeName ? shortName(step.typeName) : "Unknown step";
  }
}

/** Whether a step has details to open. A condition is all branches, which always show. */
export function hasDetails(step: Step): boolean {
  return !["condition", "wait", "stage", "group"].includes(step.type);
}

const EMAIL_FIRST = ["from", "to", "cc", "bcc", "regardingobjectid", "subject", "description"];

/** The columns of an email in the order a person reads one, then the rest in the definition's order. */
export function emailColumns(step: Step): NonNullable<Step["columns"]> {
  const columns = step.columns ?? [];
  const rank = (column: string) => {
    const index = EMAIL_FIRST.indexOf(column);
    return index < 0 ? EMAIL_FIRST.length : index;
  };
  return columns
    .map((column, index) => ({ column, index }))
    .sort((a, b) => rank(a.column.column) - rank(b.column.column) || a.index - b.index)
    .map(({ column }) => column);
}

/** Every table whose names the steps need. */
export function tablesIn(steps: readonly Step[], primaryTable: string | undefined): string[] {
  const names = new Set<string>();
  const add = (name: string | undefined) => {
    if (name) names.add(name);
  };
  const record = (value: StepRecord | undefined) => add(value?.table);
  const visit = (value: StepValue | undefined) => {
    if (!value) return;
    add(value.table);
    record(value.record);
    value.items?.forEach(visit);
  };
  const visitCondition = (condition: Condition | undefined) => {
    visit(condition?.left);
    condition?.values?.forEach(visit);
    condition?.items?.forEach(visitCondition);
  };
  add(primaryTable);
  for (const step of allSteps(steps)) {
    add(step.table);
    record(step.record);
    [step.owner, step.state, step.status, step.message, step.value].forEach(visit);
    step.columns?.forEach((column) => visit(column.value));
    step.inputs?.forEach((input) => visit(input.value));
    step.branches?.forEach((branch) => visitCondition(branch.condition));
  }

  return [...names].sort();
}
