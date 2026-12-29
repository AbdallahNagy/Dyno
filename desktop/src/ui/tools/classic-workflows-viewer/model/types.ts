/** Shapes of /api/classic-workflows. The sidecar leaves out a property that has no value. */

export type ProcessKind = "workflow" | "action";
export type Stage = "before" | "after";

export interface Triggers {
  onCreate: boolean;
  createStage?: Stage;
  updateColumns: string[];
  updateStage?: Stage;
  onDelete: boolean;
  deleteStage?: Stage;
}

/** Mode, scope, run-as and starts are missing for an action. */
export interface ClassicProcess {
  id: string;
  name: string;
  kind: ProcessKind;
  table?: string;
  status: "activated" | "draft";
  mode?: "background" | "realTime";
  scope?: "user" | "businessUnit" | "parentChildBusinessUnits" | "organization";
  runAs?: "owner" | "caller";
  onDemand?: boolean;
  childProcess?: boolean;
  triggers?: Triggers;
  enableRollback?: boolean;
  messageName?: string;
  isManaged: boolean;
  owner?: string;
  modifiedOn?: string;
  modifiedBy?: string;
  description?: string;
}

export interface ProcessListResponse {
  items: ClassicProcess[];
  truncated: boolean;
}

export interface Duration {
  years: number;
  months: number;
  days: number;
  hours: number;
  minutes: number;
}

export interface StepRecord {
  kind: "primary" | "related" | "step" | "argument" | "unknown";
  table?: string;
  via?: string;
  name?: string;
  text?: string;
  step?: number;
}

export interface StepValue {
  kind:
    | "literal"
    | "lookup"
    | "column"
    | "recordUrl"
    | "firstOf"
    | "join"
    | "list"
    | "operation"
    | "now"
    | "duration"
    | "argument"
    | "output"
    | "empty"
    | "unknown";
  type?: string;
  text?: string;
  table?: string;
  id?: string;
  name?: string;
  column?: string;
  record?: StepRecord;
  operator?: string;
  items?: StepValue[];
  duration?: Duration;
  step?: number;
}

export interface Condition {
  kind: "test" | "and" | "or" | "always" | "after" | "until" | "unknown";
  left?: StepValue;
  operator?: string;
  values?: StepValue[];
  items?: Condition[];
  text?: string;
}

export interface Branch {
  kind: "if" | "elseIf" | "else" | "wait";
  label?: string;
  condition?: Condition;
  steps: Step[];
}

export interface ColumnValue {
  column: string;
  value: StepValue;
}

export interface StepArgument {
  name: string;
  type?: string;
  value?: StepValue;
}

/**
 * Something about a step Dyno could not read that has no value to mark: `columns` (it may set others too), `template`,
 * `argument` or `wait` (whether it waits or only checks).
 */
export interface UnreadPart {
  part: "columns" | "template" | "argument" | "wait";
  text?: string;
}

/** `found` is false when the environment has no such row, and missing when that could not be checked. */
export interface Reference {
  id: string;
  name?: string;
  found?: boolean;
  isSelf?: boolean;
}

export interface Step {
  number?: number;
  type:
    | "update"
    | "create"
    | "sendEmail"
    | "assign"
    | "setState"
    | "condition"
    | "wait"
    | "stage"
    | "group"
    | "childWorkflow"
    | "action"
    | "custom"
    | "stop"
    | "setArgument"
    | "unknown";
  designerId?: string;
  label?: string;
  line?: number;
  position?: number;
  table?: string;
  record?: StepRecord;
  columns?: ColumnValue[];
  owner?: StepValue;
  state?: StepValue;
  status?: StepValue;
  template?: Reference;
  childWorkflow?: Reference;
  activityName?: string;
  assemblyName?: string;
  assemblyVersion?: string;
  messageName?: string;
  inputs?: StepArgument[];
  outputs?: StepArgument[];
  stopStatus?: "succeeded" | "canceled";
  message?: StepValue;
  argumentName?: string;
  value?: StepValue;
  branches?: Branch[];
  children?: Step[];
  unread?: UnreadPart[];
  typeName?: string;
  reason?: string;
}

export interface ActionArgument {
  name: string;
  direction: "input" | "output";
  type: string;
  table?: string;
  required: boolean;
  description?: string;
  isTarget: boolean;
}

export interface ProcessResponse {
  process: ClassicProcess;
  definition: "read" | "unreadable" | "missing";
  problem?: string;
  madeInDesigner: boolean;
  arguments: ActionArgument[];
  steps: Step[];
  notes: string[];
}

export interface DefinitionResponse {
  xaml?: string;
}

/** A place in the raw definition, as the sidecar gives it. */
export interface DefinitionPosition {
  line: number;
  position: number;
}

export interface ColumnInfo {
  logicalName: string;
  displayName: string;
  optionSet?: { value: number; label: string }[] | null;
}
