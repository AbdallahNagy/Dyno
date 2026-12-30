/**
 * Guides the MCP server offers as resources. Tool descriptions stay short and link here for the detail an
 * agent needs only when it uses that tool.
 */
export interface McpGuide {
  uri: string;
  name: string;
  title: string;
  description: string;
  text: string;
}

const CLOUD_FLOWS = `# Cloud flows with flow_apply

Cloud flows exist only online (Power Automate). On-premises flow_apply answers NotSupported: build the logic as a
classic workflow with process_apply (see dyno://guides/classic-workflows).

## The spec

{
  "solution": "Core",
  "name": "New account follow-up",
  "connectionReferences": {
    "shared_commondataserviceforapps": { "logicalName": "new_dataverse", "connector": "shared_commondataserviceforapps" }
  },
  "definition": { "triggers": { ... }, "actions": { ... } },
  "state": "on"
}

- Before writing a connector action, call connector_inspect: mode operations finds the operationId, mode operation
  gives the exact parameter keys and a ready action block. flow_apply checks every connector action against the live
  connector and the definition's shape (one trigger, runAfter, expression references) before saving, and lists
  every problem at once.
- definition is the Logic Apps workflow definition: triggers and actions. Dyno adds $schema, contentVersion
  and the $connections and $authentication parameters when they are missing.
- Every action or trigger that calls a connector names it in inputs.host.connectionName. Each connectionName needs
  a key in connectionReferences with the same name. A missing key is refused before anything is written.
- A connection reference that does not exist is created in the solution. One that exists must use the same connector.
- Leave definition out to keep the flow's definition (for example, to only turn it on or off).
- state on turns the flow on; off turns it off. Left out, a new flow is off and an existing flow keeps its state.
- Changing a flow that is on turns it off, saves it, and turns it on again.

## Connections

connection_apply lists Power Platform connections, creates one signed in as the user, and signs one in again. Online only.
Microsoft connectors sign in silently; any other connector returns a consentLink the user must open. Creating or signing in
always asks. While a connection reference has no connection the flow stays off, and the result names each reference and its
connector. Bind the connection with config_apply connectionId, then send the same spec again to turn the flow on.

## Dataverse trigger and action

Trigger when a row is added (message 1 create, 2 delete, 3 update, 4 create or update; scope 4 is the organization):

"When_an_account_is_added": {
  "type": "OpenApiConnectionWebhook",
  "inputs": {
    "host": { "connectionName": "shared_commondataserviceforapps", "operationId": "SubscribeWebhookTrigger",
              "apiId": "/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps" },
    "parameters": { "subscriptionRequest/message": 1, "subscriptionRequest/entityname": "account", "subscriptionRequest/scope": 4 },
    "authentication": "@parameters('$authentication')"
  }
}

Add a row (entityName is the entity set name, item/<column> sets columns; @triggerOutputs()?['body/accountid'] reads
the trigger row):

"Add_a_task": {
  "type": "OpenApiConnection",
  "runAfter": {},
  "inputs": {
    "host": { "connectionName": "shared_commondataserviceforapps", "operationId": "CreateRecord",
              "apiId": "/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps" },
    "parameters": { "entityName": "tasks", "item/subject": "Call @{triggerOutputs()?['body/name']}",
                    "item/regardingobjectid_account_task@odata.bind": "/accounts(@{triggerOutputs()?['body/accountid']})" },
    "authentication": "@parameters('$authentication')"
  }
}

Other Dataverse operationIds: UpdateRecord (entityName, recordId, item/...), GetItem (entityName, recordId),
ListRecords (entityName, $filter, $select, $top), DeleteRecord (entityName, recordId).
A recurrence trigger needs no connection: { "type": "Recurrence", "recurrence": { "frequency": "Day", "interval": 1 } }.

## Reading a flow

inspect_solution kind flow with a name returns the flow in this same shape (name, state, connectionReferences,
definition), so an agent can change it and send it back to flow_apply.
`;

const CLASSIC_WORKFLOWS = `# Classic workflows and actions with process_apply

process_apply writes a classic workflow or a custom process action from typed steps. The XAML is the same the
classic designer writes, and it is saved by importing a small unmanaged solution that holds only the process, so it
works the same online and on-premises. The process then joins your solution, and the temporary solution is deleted.

## The spec

{
  "solution": "Core",
  "name": "Permit review",
  "kind": "workflow",
  "table": "new_permit",
  "mode": "realtime",
  "triggers": { "onCreate": true, "onUpdate": ["new_status"] },
  "runAs": "owner",
  "steps": [ ... ],
  "state": "activated"
}

- kind (workflow or action) and table cannot change once the process exists.
- Workflows: mode realtime (default) or background; triggers onDemand (default when triggers is left out), asChild,
  onCreate, onUpdate (columns; an empty list removes the update trigger); runAs owner or user (real-time only).
  The scope is always the organization.
- Actions: uniqueName is the message name with the publisher prefix (default prefix_NameWithoutSpaces) and cannot
  change; arguments are input arguments (string, integer, float, decimal, boolean, datetime, entityReference with
  table). Target is added for the table. Actions are always bound to table.
- steps replace all the steps. Leave steps out to change only properties or state.
- state activated (default) or draft. Changing an activated process saves it in draft and activates it again.

## Steps

Each step has an optional label (the text after the step in the designer) and exactly one of these:

{ "update": { "record": "new_applicantid", "values": { "new_status": 2 } } }   record: primary (default) or a lookup on it
{ "create": { "table": "task", "values": { "subject": "Call", "regardingobjectid": { "column": "new_permitid" } } } }
{ "sendEmail": { "from": <user>, "to": [<party>, ...], "cc": [...], "subject": "Hi", "body": { "column": "new_name" },
                 "regarding": <default the primary record>, "values": { "prioritycode": 1 } } }
{ "assign": { "record": "primary", "owner": { "lookup": { "table": "team", "id": "<guid>", "name": "Reviewers" } } } }
{ "setState": { "record": "primary", "state": 1, "status": 2 } }
{ "if": { "condition": <condition>, "then": [steps], "elseIf": [{ "condition": ..., "then": [...] }], "else": [steps] } }
{ "childWorkflow": "Close tasks" }        a workflow on the same table that allows running as a child
{ "action": { "name": "new_NotifyApplicant", "record": "primary" } }   an activated action bound to that record's table
{ "customActivity": { "type": "Contoso.Steps.CloseTasks", "inputs": [{ "name": "Reason", "type": "string", "value": "Done" }] } }
{ "stop": { "status": "succeeded", "message": "Nothing to do" } }
{ "keep": "CustomActivityStep3" }         a step read back that Dyno cannot write, kept as it is

## Values

- A literal: text "Hello", a choice number 2, a yes/no true, or a lookup { "lookup": { "table", "id", "name" } }.
- A column of the primary record or a record a lookup points to: { "column": "emailaddress1", "from": "new_applicantid",
  "default": "none" }. default (a literal) is used when the column is empty.
- An action's input argument: { "argument": "Reason" }.
- The current time: { "now": true } (date columns).
- Text joined from parts: { "concat": ["Permit ", { "column": "new_name" }] }.

Literal numbers, dates and money are not written yet: copy them from a column instead.

## Conditions

{ "column": "new_status", "from": "new_applicantid", "operator": "equals", "value": 2 }
Operators: equals, notEquals, null, notNull, in (with values), and for text contains, notContains, beginsWith,
notBeginsWith, endsWith, notEndsWith. Actions can test { "argument": "StageId", ... }.
Combine with { "all": [conditions] } (and) or { "any": [conditions] } (or), nested as needed.

## Reading a process

inspect_solution kind process with a name returns the process in this shape (child workflows by name). Change it and
send it back with solution added. Steps Dyno cannot express come back as { "keep": id, "summary": ... }: leave
them where they are (or remove them) and they are saved exactly as they were. A process with output arguments cannot
be written back.

## Not written yet

Wait conditions and timeouts, delete triggers and user or business unit scope (an existing process keeps them),
action output arguments, global (unbound) actions, date and number comparison operators (on or after, greater
than), custom step outputs (kept as they are), and literal number, date or money values. Build those in the
classic designer.
`;

const BUSINESS_PROCESS_FLOWS = `# Business process flows with bpf_apply

A business process flow guides a record of one table through stages. Each stage lists data steps: columns of that
table the user fills in, shown in the stage's flyout. bpf_apply writes the flow with SDK messages, the same way
online and on-premises.

## The spec

{
  "solution": "ContosoCore",
  "name": "Permit review",
  "table": "contoso_permit",
  "description": "Moves a permit from application to closing.",
  "stages": [
    { "name": "Apply", "steps": [ { "column": "contoso_applicantid", "required": true }, { "column": "contoso_name" } ] },
    { "name": "Review", "steps": [ { "column": "contoso_decision", "label": "Decide" } ] },
    { "name": "Close", "steps": [ { "column": "contoso_closedon" } ] }
  ],
  "state": "active"
}

- Stages run in the order given, unless a stage says otherwise (see Branches). Stage names are unique in the flow.
- A step's label defaults to the column's display name; required defaults to false.
- Steps can show text, number, money, date, yes/no, choice, choices, status reason and lookup (customer and owner
  too) columns. A column can appear in more than one stage.
- The stages replace the flow's stages. A stage that keeps its name keeps its id, so records at it stay there; a
  renamed stage is a new stage. A step that keeps its column keeps its label and required setting unless given.
- Dataverse activates a flow only when every stage has at least one step. A draft can have stages without steps.
- Removing a stage is destructive: records at it lose their place in the flow.

## Branches

A stage can send a record down another path depending on a choice or number column that is a step of that stage:

{
  "name": "Apply",
  "steps": [ { "column": "contoso_kind", "required": true } ],
  "branches": [ { "column": "contoso_kind", "value": 2, "stage": "Event check" } ]
},
{ "name": "Site visit", "steps": [ { "column": "contoso_visitdate" } ], "next": "Decide" },
{ "name": "Event check", "steps": [ { "column": "contoso_urgent" } ] },
{ "name": "Decide", "steps": [ { "column": "contoso_decision" } ] }

An amount that decides who approves:

{
  "name": "Request",
  "steps": [ { "column": "contoso_amount", "required": true } ],
  "branches": [ { "column": "contoso_amount", "operator": "greaterThan", "value": 100000, "stage": "Board review" } ],
  "next": "Manager review"
}

- Branches are checked in order; the first that matches wins. Otherwise the record goes to next.
- operator is equals (the default), notEquals, greaterThan, greaterOrEqual, lessThan or lessOrEqual. Whole number,
  decimal, float and currency columns take all six; a choice column takes equals only, with the option's value.
- Two branches may share a value when their operators differ. Currency is compared as the number in the column.
- next defaults to the stage after this one in the list, so a stage at the end of a branch usually needs next (to
  join the main path) or end: true (to finish the flow there).
- All branches of a stage test the same column, one value each. Other conditions (and, or, comparing two columns, and
  text, date, yes/no, lookup or status reason columns) are not written yet.
- Make the number step required. On the server an empty column takes the default path, except that it matches
  notEquals. The script Dataverse writes for the form compares an empty column as 0, so there it also matches a test
  that 0 passes, such as lessThan 500. The plan warns about such a branch when the step is not required.
- bpf_apply refuses a path that reaches a stage twice, a stage no path reaches, and a path that branches more than
  five times. The designer also wants peer branches to all join one stage or all end; keep to that, it is not
  checked.

## Stage workflows

A stage can run classic workflows when a record enters or leaves it:

{
  "name": "Board review",
  "steps": [ { "column": "contoso_decision" } ],
  "workflows": [ { "name": "Notify the board", "on": "enter" }, { "name": "Log the decision", "on": "exit" } ]
}

- The workflow must exist, run on the flow's table, be activated, be available to run on demand (onDemand in
  process_apply), and be the only one with that name on the table. bpf_apply links it and never changes it.
- Background and real-time workflows both work. Create one with process_apply first.
- Leave workflows out to keep a stage's links; an empty list removes them.
- Per Microsoft, finishing the process does not count as leaving the last stage, so do not rely on exit there.

## What happens

- If the table does not allow business process flows yet, the plan turns them on first. That cannot be undone.
- A new flow is active unless state is draft. Activating creates the table that keeps each record's progress
  (named like contoso_bpf_<id>); bpf_apply adds it to the solution so the flow exports whole.
- An active flow is deactivated while it is saved and activated again after.
- order puts the flow at that place (from 1) among the table's business process flows; new records get the first
  one the user can use. bpf_apply numbers the table's flows 1, 2, … in that order, as Order Process Flow does.
- The flow joins the solution and gets a name of its own from the solution's publisher.

## Reading and removing

inspect_solution kind bpf lists the flows; with a name it returns one in the shape bpf_apply takes, plus its
progressTable. Add solution and send it back. Remove a flow with remove kind process.

## Not written yet

Conditions other than the comparisons above, cloud flows, actions and workflows that are not tied to one stage,
stages on other tables, and task flows. A flow that has them reads back with problems, and bpf_apply refuses to rewrite its stages (it can still activate or
deactivate it). Build those in the designer.
`;

export const MCP_GUIDES: readonly McpGuide[] = [
  {
    uri: "dyno://guides/cloud-flows",
    name: "cloud-flows",
    title: "Cloud flows",
    description: "How to write a flow_apply spec: definition, connection references, connections and turning a flow on.",
    text: CLOUD_FLOWS,
  },
  {
    uri: "dyno://guides/classic-workflows",
    name: "classic-workflows",
    title: "Classic workflows and actions",
    description: "How to write a process_apply spec: kinds, triggers, steps, values, conditions and reading a process back.",
    text: CLASSIC_WORKFLOWS,
  },
  {
    uri: "dyno://guides/business-process-flows",
    name: "business-process-flows",
    title: "Business process flows",
    description: "How to write a bpf_apply spec: stages, data steps, activation, the progress table and reading a flow back.",
    text: BUSINESS_PROCESS_FLOWS,
  },
];

export function findGuide(uri: string): McpGuide | undefined {
  return MCP_GUIDES.find((g) => g.uri === uri);
}
