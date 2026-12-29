import type { EntityInfo } from "../../../shared/contracts/dataverse";
import type { ClassicProcess, ColumnInfo, ProcessListResponse, ProcessResponse, Step } from "../model/types";

export const orderWorkflow: ClassicProcess = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Order follow-up",
  kind: "workflow",
  table: "salesorder",
  status: "activated",
  mode: "background",
  scope: "organization",
  onDemand: true,
  childProcess: false,
  triggers: { onCreate: true, updateColumns: ["statuscode", "ownerid"], onDelete: false },
  isManaged: false,
  owner: "Sam Sample",
  description: "First line\nSecond line",
};

export const childWorkflow: ClassicProcess = {
  id: "00000000-0000-4000-8000-000000000002",
  name: "Check the customer",
  kind: "workflow",
  table: "account",
  status: "draft",
  mode: "realTime",
  scope: "user",
  runAs: "owner",
  onDemand: false,
  childProcess: true,
  triggers: { onCreate: false, updateColumns: ["name"], updateStage: "before", onDelete: true, deleteStage: "before" },
  isManaged: false,
  owner: "Sam Sample",
};

export const approveAction: ClassicProcess = {
  id: "00000000-0000-4000-8000-000000000003",
  name: "Approve order",
  kind: "action",
  table: "salesorder",
  status: "activated",
  enableRollback: true,
  messageName: "new_ApproveOrder",
  isManaged: false,
  owner: "Sam Sample",
};

export const managedAction: ClassicProcess = {
  id: "00000000-0000-4000-8000-000000000004",
  name: "Create flow",
  kind: "action",
  status: "activated",
  enableRollback: false,
  messageName: "msdyn_CreateFlow",
  isManaged: true,
  owner: "SYSTEM",
};

export const listFixture: ProcessListResponse = {
  items: [orderWorkflow, childWorkflow, approveAction, managedAction],
  truncated: false,
};

export const tablesFixture: EntityInfo[] = [
  { logicalName: "account", displayName: "Account", primaryIdAttribute: "accountid", primaryNameAttribute: "name", isCustom: false },
  { logicalName: "contact", displayName: "Contact", primaryIdAttribute: "contactid", primaryNameAttribute: "fullname", isCustom: false },
  { logicalName: "email", displayName: "Email", primaryIdAttribute: "activityid", primaryNameAttribute: "subject", isCustom: false },
  { logicalName: "salesorder", displayName: "Order", primaryIdAttribute: "salesorderid", primaryNameAttribute: "name", isCustom: false },
];

export const columnsFixture: Record<string, ColumnInfo[]> = {
  account: [{ logicalName: "name", displayName: "Account Name" }],
  contact: [{ logicalName: "firstname", displayName: "First Name" }],
  email: [{ logicalName: "prioritycode", displayName: "Priority", optionSet: [{ value: 1, label: "Normal" }] }],
  salesorder: [
    { logicalName: "name", displayName: "Order Name" },
    { logicalName: "customerid", displayName: "Customer" },
    { logicalName: "ownerid", displayName: "Owner" },
    { logicalName: "statecode", displayName: "Status", optionSet: [{ value: 1, label: "Submitted" }] },
    { logicalName: "statuscode", displayName: "Status Reason", optionSet: [{ value: 2, label: "Pending" }] },
    { logicalName: "isfinal", displayName: "Final", optionSet: [{ value: 1, label: "Final" }, { value: 0, label: "Open" }] },
  ],
};

const firstName = { kind: "column", column: "firstname", table: "contact", record: { kind: "related", via: "customerid", table: "contact" } } as const;

/** One of every step, with a condition inside a condition and one step that could not be read. */
export const orderSteps: Step[] = [
  {
    number: 1,
    type: "update",
    designerId: "UpdateStep1",
    label: "Mark it",
    line: 1,
    position: 40,
    table: "salesorder",
    record: { kind: "primary" },
    columns: [
      { column: "statuscode", value: { kind: "literal", type: "choice", text: "2" } },
      { column: "isfinal", value: { kind: "literal", type: "boolean", text: "false" } },
      { column: "name", value: { kind: "join", items: [{ kind: "literal", type: "text", text: "Dear " }, firstName, { kind: "literal", type: "text", text: "," }] } },
      { column: "description", value: { kind: "empty" } },
      { column: "discountamount", value: { kind: "unknown", text: "Odd(1)" } },
    ],
  },
  {
    number: 2,
    type: "condition",
    designerId: "ConditionStep2",
    branches: [
      {
        kind: "if",
        condition: {
          kind: "and",
          items: [
            { kind: "test", left: { kind: "column", column: "statuscode", table: "salesorder", record: { kind: "primary" } }, operator: "Equal", values: [{ kind: "literal", type: "choice", text: "2" }] },
            { kind: "test", left: { kind: "column", column: "name", table: "salesorder", record: { kind: "primary" } }, operator: "NotNull", values: [] },
          ],
        },
        steps: [
          { number: 3, type: "custom", activityName: "Contoso.Steps.Total", assemblyName: "Contoso.Steps", assemblyVersion: "1.0.0.0", inputs: [], outputs: [{ name: "Sum", type: "decimal" }] },
          { number: 4, type: "childWorkflow", table: "salesorder", record: { kind: "primary" }, childWorkflow: { id: childWorkflow.id, name: childWorkflow.name, found: true } },
        ],
      },
      { kind: "elseIf", condition: { kind: "unknown", text: "mystery" }, steps: [] },
      {
        kind: "else",
        condition: { kind: "always" },
        steps: [
          { number: 5, type: "unknown", typeName: "Contoso.Odd.Thing", reason: "It is new.", line: 1, position: 60, children: [{ number: 6, type: "stop", stopStatus: "canceled", message: { kind: "literal", type: "text", text: "No order.\nStopped." } }] },
        ],
      },
    ],
  },
  {
    number: 7,
    type: "wait",
    label: "Give it time",
    branches: [
      { kind: "wait", condition: { kind: "test", left: { kind: "output", name: "Sum", step: 3 }, operator: "GreaterThan", values: [{ kind: "literal", type: "decimal", text: "5" }] }, steps: [] },
      { kind: "wait", condition: { kind: "after", values: [{ kind: "duration", duration: { years: 0, months: 0, days: 3, hours: 1, minutes: 0 } }] }, steps: [] },
    ],
  },
  {
    number: 8,
    type: "sendEmail",
    table: "email",
    columns: [
      { column: "subject", value: { kind: "literal", type: "text", text: "Your order" } },
      { column: "prioritycode", value: { kind: "literal", type: "choice", text: "1" } },
      {
        column: "description",
        value: {
          kind: "join",
          items: [
            { kind: "literal", type: "text", text: "<p>Hello <img src=\"https://tracker.example.test/x.png\" alt=\"logo\"> " },
            firstName,
            { kind: "literal", type: "text", text: "</p><script>window.hacked = true</script><p>&lt;hyperlink&gt;&lt;name&gt;Open it&lt;/name&gt;&lt;value&gt;https://example.test/?id=" },
            { kind: "argument", name: "OrderId" },
            { kind: "literal", type: "text", text: "&lt;/value&gt;&lt;/hyperlink&gt;</p>" },
          ],
        },
      },
      { column: "to", value: { kind: "list", items: [firstName, { kind: "lookup", table: "account", id: "00000000-0000-4000-8000-00000000000a", name: "Sample Account" }] } },
    ],
  },
  { number: 9, type: "setState", table: "salesorder", record: { kind: "primary" }, state: { kind: "literal", type: "choice", text: "1" }, status: { kind: "literal", type: "choice", text: "2" } },
  { number: 10, type: "assign", table: "salesorder", record: { kind: "primary" }, owner: { kind: "firstOf", items: [{ kind: "column", column: "ownerid", table: "salesorder", record: { kind: "primary" } }, { kind: "literal", type: "text", text: "none" }] } },
  { number: 11, type: "childWorkflow", table: "salesorder", record: { kind: "primary" }, childWorkflow: { id: orderWorkflow.id, name: orderWorkflow.name, found: true, isSelf: true } },
  { number: 12, type: "childWorkflow", table: "salesorder", record: { kind: "primary" }, childWorkflow: { id: "00000000-0000-4000-8000-0000000000ff", found: false } },
];

export const orderFixture: ProcessResponse = {
  process: orderWorkflow,
  definition: "read",
  madeInDesigner: true,
  arguments: [],
  steps: orderSteps,
  notes: [],
};

export const childFixture: ProcessResponse = {
  process: childWorkflow,
  definition: "read",
  madeInDesigner: true,
  arguments: [],
  steps: [{ number: 1, type: "stop", stopStatus: "succeeded", message: { kind: "empty" } }],
  notes: [],
};

export const actionFixture: ProcessResponse = {
  process: approveAction,
  definition: "read",
  madeInDesigner: true,
  arguments: [
    { name: "Target", direction: "input", type: "record", table: "salesorder", required: true, isTarget: true },
    { name: "Reason", direction: "input", type: "text", required: false, description: "Why", isTarget: false },
    { name: "Approved", direction: "output", type: "boolean", required: false, isTarget: false },
  ],
  steps: [],
  notes: [],
};

export const oneLineXaml =
  '<?xml version="1.0" encoding="utf-16"?><Activity x:Class="A>B"><Workflow><Sequence><Persist /></Sequence><Odd><InArgument>a &lt; b</InArgument><Empty></Empty></Odd></Workflow></Activity>';
