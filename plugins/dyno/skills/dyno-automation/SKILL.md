---
name: dyno-automation
description: Build Dataverse automation with Dyno — Power Automate cloud flows, classic workflows, custom process actions and business process flows — and debug failed runs. Use when asked to automate something when a record is created or changed, build a flow, workflow, action or BPF, or find out why one failed.
---

# Automation with Dyno

## Pick the tool

| Need | Tool | Guide |
| --- | --- | --- |
| Logic that calls other services (Outlook, Teams, SharePoint, HTTP); online | `flow_apply` | dyno://guides/cloud-flows |
| Logic inside the save, or any automation on-premises | `process_apply` kind workflow, mode realtime | dyno://guides/classic-workflows |
| Background Dataverse-only logic on-premises | `process_apply` kind workflow, mode background | dyno://guides/classic-workflows |
| A reusable message for flows, scripts or workflows, without code | `process_apply` kind action | dyno://guides/classic-workflows |
| Stages users move a record through | `bpf_apply` | dyno://guides/business-process-flows |
| Show, hide, require or default a field on forms | `businessRules` in `table_apply` (see dyno-model-app) | none |

Online, prefer a cloud flow to a background workflow for new work. Read only the guide for the tool you picked.

## Cloud flows

1. For each connector action or trigger other than Dataverse: `connector_inspect` mode search, then operations with `filter` words, then operation. Use the action block and connectionReferences entry it returns instead of writing them from memory. The guide already has the Dataverse trigger and actions.
2. `flow_apply` with the whole definition and `state` on.
3. If the result says a connection reference has no connection: `connection_apply` mode list. If there is no usable connection, mode create (always asks; a non-Microsoft connector returns a consentLink the user must open). Bind it with `config_apply` connectionReferences `connectionId`, then send the same flow spec again.

## Business process flows

- 3 to 5 stages. Each step is a column users really fill at that stage; make a step required only when it gates the next stage.
- Branch only on a choice, whole number, decimal, float or currency column that is a step of the same stage. Number columns take `operator` (greaterThan, lessOrEqual, …); make that step required, because an empty number can take a branch on the form.
- To run something when a record enters or leaves a stage, create an activated, on-demand classic workflow on the same table with `process_apply`, then name it in the stage's `workflows`.
- Give every stage at least one step, or the flow cannot be activated.
- The first flow on a table turns business process flows on for that table, which cannot be undone. Tell the user before the first apply on a table.

## When a run fails

- Cloud flow: `inspect_solution` kind flowrun with the flow's name as `filter`.
- Workflow or other background job: kind systemjob with a `filter` or `table`.
- Fix the spec and send it again.
