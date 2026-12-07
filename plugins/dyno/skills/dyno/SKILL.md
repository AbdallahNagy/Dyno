---
name: dyno
description: Ground rules for changing a Dataverse or Dynamics 365 environment through the Dyno MCP server (tools such as table_apply, form_apply, inspect_schema). Use at the start of any Dataverse customization, ALM or data task when Dyno's tools are available.
---

# Working with Dyno

Dyno's tools are deterministic. Each apply tool takes the state you want, shows the user a plan and runs only what differs. Your job is to write good specs in few calls. The server's own instructions already cover reading before changing, `dryRun`, `partlyApplied` and untrusted data. This skill adds what they don't.

## Use Dyno, not another route

For anything a Dyno tool covers, use the Dyno tool. Do not use pac CLI, the Web API, the Dataverse CLI or another Dataverse MCP server for it: those skip Dyno's plan and the user's approval. Use `execute_message` only for a message no other Dyno tool covers.

## Once, at the start of a task

1. Call `connections_list`. If more than one connection could be meant, ask which. Then pass `connection` on every call.
2. Find the unmanaged solution: `inspect_solution` kind `solution` with a `filter`. Ask the user when it is not obvious. Every change goes into it, and its publisher's prefix names new components.
3. Never use the Default solution or the `new` prefix. With no solution yet, create the publisher and solution with `solution_apply`; ask the user for the prefix first, because it is permanent.

## Spend few tokens

- Describe one component by `name`. List with a `filter` and a small `top`. Never list a whole kind unfiltered.
- Change what an inspect tool returns and send it back. Do not rebuild a spec from memory.
- One apply call per component with its whole spec: a table with all its columns, keys and rules; a form's whole layout with its subgrids.
- Do not `dryRun` before every apply: the user already sees the plan in the approval dialog. Use `dryRun` when the user asks for a preview, or to check a large spec before you ask.
- After `applied`, do not inspect again: the result lists every step. `unchanged` means nothing differed: do not retry. `refused` means the environment changed after the plan: inspect again, then resend.
- Read a `dyno://guides/...` resource only when you use the tool it explains.

## Pick the playbook

| Task | Skill |
| --- | --- |
| Tables, columns, choices, forms, views, apps, site maps, roles | dyno-model-app |
| Plug-in assemblies and packages, steps, Custom APIs, plug-in errors | dyno-plugins |
| Cloud flows, classic workflows, custom actions, business process flows | dyno-automation |
| Publishers, solutions, patches, environment variables, export, import, layers | dyno-alm |
| Querying, loading, fixing and deleting records | dyno-data |

## What Dyno does not build

Power Pages sites, canvas app authoring, PCF builds, Dataverse search and organization settings. Canvas apps, PCF controls and ribbons that were built elsewhere go in through `solution_import`. Say what Dyno cannot do and offer that route instead of improvising with `execute_message`.
