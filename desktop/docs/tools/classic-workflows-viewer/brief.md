### Match

**Primary plugin: Dataverse Process Mapper**
- Catalog: https://www.xrmtoolbox.com/plugins/CasasHern.DataverseProcessMapper/ (marked open source)
- NuGet id: `CasasHern.DataverseProcessMapper`, version 1.0.36, released 2026-12-17. Author: Cristian Casas.
- Source: https://github.com/caschern/Dataverse-Process-Mapper, read at commit `2ac61aea`.
- **License: none.** There is no LICENSE file, GitHub reports no license, and the release notes say the SPDX element was removed. Treat it as all rights reserved: inspiration only, copy nothing.
- It is the closest match to the job: list classic workflows, search inside definitions, show steps, conditions and trigger. **It does not list actions**, which the user asked for.

**Best parser reference: `HamzaBarrak.Xrm.Workflow.Core`** ("XWC" below)
- Source: https://github.com/HamzaBARRAK/XrmWorkflowCore, read at commit `41ca52d9`. Version 1.2026.12.25. **MIT** (LICENSE file and NuGet expression).
- It is the parsing library of the XrmToolBox plugin Dataverse Workflow Migrator (`HamzaBarrak.XrmToolBox.DataverseWorkflowMigrator`, MIT, https://github.com/HamzaBARRAK/DataverseWorkflowMigrator). That plugin audits workflows for conversion to cloud flows, which is a different job.
- netstandard2.0, no dependencies, reads XAML as XML and never executes it. It is very new: first published 2026-12-21, one maintainer.

**Related plugins considered**

| Plugin | Why it is not primary |
| --- | --- |
| BridgeNexa Workflow Documenter, `BN.WorkflowDoc.XrmToolBox` 1.0.6 (Dave Burrell, [repo](https://github.com/DaveBurrell/XRMToolBox-Classic-Workflow-Documenter), no license) | Covers workflows, dialogs and actions, but flattens each definition to at most 60 labels, losing branches. It has no `type` filter, so running copies would appear as duplicates. |
| Workflows Viewer, `WorkflowsViewer` 1.2019.9.95 (BioProfe, [repo](https://github.com/BioProfe/WorklowsViewer), **GPL-3.0-or-later**) | Shows dependencies between workflows. GPL, so not used and not read in depth. |
| Process Inspector, `ProcessInspector.XrmToolBox` 1.0.17 | No license. |
| WF2Flow, ProcessSearch, Flow and Process Definition Searcher, Workflow Explorer | Proprietary, no published source or no repository link, or not needed beyond the above. |

**Confidence: high** on the match and on the Dataverse calls. **Medium** on parser coverage of waits, dates and on-premises exports, because no real sample of those was available.

**The cause of the user's problem**
- Chrome stops supporting **XSLT** on Stable from version 158 (17 November 2026). The enterprise policy that restores it ends with version 176 (17 August 2027). Source: https://developer.chrome.com/docs/web-platform/deprecating-xslt
- Microsoft message MC1592704 (15 December 2026, updated 18 December) says legacy Power Platform and Dynamics features may appear blank or unusable, and that affected legacy experiences will not be updated online. An on-premises patch is planned by March 2027. Read through an archive: https://mc.merill.net/message/MC1592704
- The message does not name the classic workflow designer. That the designer is affected is a strong inference. "Duplicating" in the request most likely means "deprecating".

### What it does

- List classic workflows and actions in the tab's environment, including drafts.
- Search by name, and narrow by kind, table, status, and custom or managed.
- Show a process's settings: table, status, owner, background or real-time, scope, run as, description, and when it starts.
- Show its steps in order, with nested conditions, waits and branches.
- Show what each step does in full: the columns it sets **and their values**, email recipients, subject and body, custom step inputs and outputs, child workflow, and stop status and message.
- Show an action's input and output arguments and its message name.
- Follow a child workflow to its own definition.
- Never hide what cannot be read: say so in place and offer the raw definition.
- Read only. No editing, activating or running.

No existing Dyno tool covers this. Bulk Workflow Execution lists only activated, on-demand workflows, in order to run them. Workflow Activities Viewer lists custom workflow activities and where they are used. The MCP tool `inspect_solution` (kind `process`) describes a process, but has no screen and hides some steps (see below).

### Backend findings

**Listing**

- Process Mapper uses `RetrieveMultiple` with `QueryExpression("workflow")` (`Data/WorkflowRepository.cs` 32-70): `type = 1`, categories 0 and 5, page size 500 with the paging cookie. It leaves `xaml` out of the list and loads it on demand, 50 ids per request (77-106).
- **Keep:** no `xaml` in the list query, load on demand. **Change:** categories must be 0 (workflow) and 3 (action).
- **`type = 1` is required.** `type` is 1 for the definition, 2 for its running copy and 3 for a template.
- Order by `name`, then `workflowid`. Process Mapper orders by name only, which is not stable across pages when names repeat.
- For actions, use an outer link `sdkmessageid` to `sdkmessage.name`. The `uniquename` column does not hold the callable name.
- Solution filter, if wanted: inner link to `solutioncomponent` on `objectid = workflowid`, `componenttype = 29` (the Migrator's `DataverseWorkflowSource.cs` 40-68).

**Observed in AB400 · dev (read only; formerly named PL400 · dev)**

| Finding | Consequence |
| --- | --- |
| 6 workflow definitions with 5 running copies. 103 action definitions with 103 running copies and 1 template. No dialogs. | Without `type = 1`, almost everything appears twice. |
| All 103 action definitions are managed. | Microsoft's own actions swamp the list. A kind filter and a custom/managed filter are needed. |
| Global actions have `primaryentity = "none"`, a string and not null. | Show "No table (global)". |
| Action `uniquename` is `RetrieveSearchProviders` while its message is `msdyn_RetrieveSearchProviders`. | Show the message name. |
| 4 of 5 sampled actions have an empty body. | Say "This action has no steps", and that its logic may be in plug-in steps registered on its message. |
| `istransacted` holds an action's rollback setting. `createstage` and `updatestage` hold the real-time stage. | Show both in settings. |
| One workflow's email body is encoded twice and contains hyperlink markup. | Decode it and show it as text. **Never inject it as HTML.** |

**Reading the definition (`xaml` column)**

Classic XAML is not a readable list of steps. A step is recognised by its label, such as `UpdateStep3: Set the owner`. Its values pass through temporary variables, so the reader must replay the data flow. XWC's `src/Xrm.Workflow.Core/Parsing/WorkflowXamlParser.cs` shows a sound method:

- Match activities by class name only, so 5.0.0.0 and 9.0.0.0 assemblies both work (header remarks, 877-884).
- Index every variable's producer first, then resolve values on demand, with a cycle guard (171-222, 241-258).
- Treat `GetEntityProperty`, `EvaluateExpression`, `ConvertCrmXrmTypes`, `Assign`, `Persist` and similar as plumbing, not steps (119-124).
- A variable declared and never written means "set to empty" (250-251).
- `CreateCrmType` takes a property type, the value parts, and a trailing target type to drop (306-357).
- `Add` with target type String is joined text. Otherwise it is date or number arithmetic (293-299).
- Durations are `XrmTimeSpan` variables, and waits use `duration.Add(date)` (201-206, 419-422).
- Outputs of custom steps and actions are tracked, so later steps can say which output they use (210-220).
- `ConditionSequence` with `Wait = True` is a wait, with parallel branches and timeouts (651-673). Otherwise it is a condition (681-703).
- An unknown activity becomes a visible unknown step (646-647).

`docs/xaml-activities.md` in the same repo lists each activity and argument and whether it was seen on a real environment. A wait with several branches is marked as not yet seen.

**Gaps in both sources that Dyno should beat**

- Process Mapper shows only the *names* of the columns a step sets, not the values (`ClassicDesignerWalker.cs` 189-195). It shows a child workflow as a raw id (203) and a custom step without its inputs (214-238).
- XWC keeps only the table and id of a fixed lookup and drops the record name stored beside them (347-353). It drops branch descriptions, and in the code read it does not read an action's declared arguments.
- Process Mapper does better on two of these: it shows the stored lookup name (`ClassicConditionText.cs` 142-165) and the branch description (`ClassicDesignerWalker.cs` 419-425).

**Dyno's own `ProcessXamlReader` cannot be used as is**

`api/Dyno/Dyno.Api/Tools/Agent/Components/Processes/ProcessXamlReader.cs` feeds `process_apply`, so it must reproduce exactly what it reads. A step it cannot write back becomes a "keep" marker with a reason. That is right for editing and wrong for viewing: one unread part hides the whole step, or a whole condition with everything inside it.

| Sample | Designer steps | Hidden | Files affected |
| --- | --- | --- | --- |
| 12 test fixtures | 108 | 7 | 5 of 12 |
| 6 live workflows, AB400 · dev | 19 | 5 | 2 of 6 |

In one live workflow ("Send Invitation"), 3 of 4 steps were hidden. In another, a "less than" operator hid a condition and the step inside it.

What it leaves unread:
- Waits, postpones and timeouts.
- Comparison and date operators. It reads equality, null, in, contains, begins with and ends with, and their negatives (517-531).
- Conditions that compare with something other than fixed values.
- Email templates, and dynamic single senders or recipients.
- Custom step outputs, and later use of any step's output or created record.
- Action arguments other than Target, and child workflows on a related record.
- The record URL value (`!Process_Custom_Attribute_URL_`).
- Whole number, decimal, money and date literals, and arithmetic other than joining text.
- Output arguments (reported only as a problem, 128-131) and branch descriptions.
- Assemblies other than version 9.0.0.0 (fixed in `ProcessValues.cs` 15-19).

**Text search inside definitions**

Process Mapper downloads XAML in batches of 50 and searches it on the client, ignoring case, with cancel between batches and a memory limit (`Data/DefinitionStore.cs` 26-246). Keep that approach and run it in the sidecar.

**Limits, privileges and failures**

- Read on `workflow` is needed, plus `sdkmessage` for action names and `template` for email template names. `workflow` is user-owned, so a caller with less than organization-level read sees a partial list with no error.
- Missing lookups (deleted child workflow, no access to `template`) must fall back to the id, not fail the request.
- Service protection errors should return 429 with Retry-After, as `WorkflowActivitiesFaults.cs` already does.
- Separate cases to handle: no XAML, invalid XML, no workflow body, empty body, unknown id (404).
- XAML is untrusted input: load it with DTDs prohibited and limit nesting depth.

**Leave behind:** diagram export, cloud flow parsing, flow migration scoring, and all WinForms layout.

**Not checked**
- On-premises environments. All live XAML used version 9.0.0.0.
- Real samples of waits, dialogs, unmanaged actions or delete-triggered workflows. AB400 · dev and the fixtures have none.
- **XWC's actual results on Dyno's fixtures.** Its behavior above comes from reading its code. A scratch project that would have downloaded the NuGet package and run its parser on the fixtures and the 6 live definitions was blocked by the auto mode permission check. Someone must approve that run before XWC's coverage is relied on.

### Dyno mapping

**New activity-bar tool, not an extension**

- Tool id: `classic-workflows-viewer`
- Title: `Classic Workflows Viewer`
- Tooltip: `Search classic workflows and actions and read their steps`
- Registry position: between `bulk-workflow-execution` and `data-migration`
- `showInActivityBar: true`, `allowMultipleInstances: true`

```
desktop/src/ui/tools/classic-workflows-viewer/
  tool.ts
  ClassicWorkflowsViewer.tsx
  api/         list and definition queries
  model/       types, filtering, step and value text
  components/  list, settings, step tree, arguments, raw definition
  tests/
```

**Reuse**

- `useTabConnection` with `meta.connectionId`, `useToolStatus`, and `apiGet` from the shared client.
- `ToolSurface`, `SearchInput`, `Combobox`, `DataTable`, `Tabs`, `Badge`, `Alert`, `EmptyState`, `Spinner`, and `CodeEditor` for the raw definition.
- `GET /api/metadata/entities` and `GET /api/metadata/entities/{logicalName}/attributes` for table, column and choice labels. Fall back to logical names and values.
- Sidecar file pattern from `api/Dyno/Dyno.Api/Tools/WorkflowActivities/`: Client, Dtos, Endpoints, Faults, Mapper, Queries, Service.
- No Electron IPC and no shared contract is needed.

**New sidecar endpoints**

Folder `api/Dyno/Dyno.Api/Tools/ClassicWorkflows/`, group `/api/classic-workflows`, with `DataverseContextFilter`, registered in `Program.cs`. One connection.

| Endpoint | Dataverse call | Response |
| --- | --- | --- |
| `GET /` | `RetrieveMultiple` on `workflow`: `type = 1`, `category in (0, 3)`, all `statecode` values, outer link to `sdkmessage`. Page 500 with cookie. No `xaml`. | `{ items, truncated }`. Item: `id, name, kind, table, status, mode, scope, runAs, onDemand, childProcess, triggers, messageName, isManaged, owner, modifiedOn, modifiedBy, description` |
| `GET /{workflowId}` | `Retrieve` on `workflow` with `xaml` and settings columns. Then `RetrieveMultiple` for child workflow and email template names. | `{ process, settings, arguments, steps, problems }` |
| `GET /{workflowId}/xaml` | `Retrieve` with `xaml` only | `{ xaml }` |
| `GET /search?text=` (later phase) | `RetrieveMultiple` with `xaml`, page 50, matched in the sidecar, cancellable | `{ matches: [{ id, count }], truncated }` |

Extra settings columns for the definition: `createstage`, `updatestage`, `deletestage`, `istransacted`, `asyncautodelete`, `syncworkflowlogonfailure`, `triggeroncreate`, `triggerondelete`, `triggeronupdateattributelist`. Filter by name and table in the renderer, since the list is small.

**Step shape**

- Step: `id`, `type`, `label`, type-specific details, `children`, and `notes` for parts that were not read.
- Branch (conditions and waits): `label`, `condition`, `steps`.
- Values are typed, not finished sentences, so the renderer can add labels: literal, lookup with name, column, first non-empty, joined text, current time, duration, operation, argument, step output, record URL, or `unknown` with its source text.
- **Rule:** an unread *value* never hides its step, and an unread *step* never hides its children.

### Recommended implementation

1. **Contracts and list endpoint.** Add the DTOs, query, paging, fault mapping and endpoint. Test the filters, stable order, paging cookie, 429 mapping and `"none"` table handling.
2. **Display reader.** Write a separate `ClassicProcessReader` in the ClassicWorkflows folder.
   - Reuse the existing low-level XAML and Visual Basic text helpers where they fit. Do not loosen `ProcessXamlReader`, because `process_apply` depends on its strictness.
   - Use XWC's documented method, without depending on the package: it is days old, has one maintainer, and still misses arguments, lookup names and branch descriptions.
   - If any XWC code or test file is adapted, add its MIT notice to `THIRD-PARTY-NOTICES.txt`.
3. **Definition and raw XAML endpoints.** Resolve child workflow and template names in batches, falling back to ids.
4. **Tool module.** Build the list, filters, settings, step tree, arguments, raw definition and the empty and error states, following the UX section.
5. **Registration.** Add one entry in `registry.tsx`, one in `publicCatalog.ts` with `unreleased: true`, `website/src/content/tools/classic-workflows-viewer.md`, a line under `## [Unreleased]` in `CHANGELOG.md`, then run `node scripts/sync-readme-tools.mjs`.
6. **Tests.**
   - Run all 12 fixtures in `api/Dyno/Dyno.Api.Tests/Tools/Agent/TestFixtures/ClassicWorkflows/` and assert that every designer step appears.
   - Add cases for waits with timeout and parallel branches, "less than" and date operators, step outputs, record URL, email template, dynamic recipients, output arguments, empty body, version 5.0.0.0 assemblies, an unknown activity with nested steps, and malformed XML. XWC's MIT corpus covers several of these.
   - Desktop tests: filtering, step rendering, unknown values, and email body shown as text.
7. **Live check on AB400 · dev.** Read the 6 workflows and several actions, and confirm the 5 previously hidden steps are visible. Create a sample with a wait and an action with output arguments, then remove both.
8. **Later phase.** Search inside definitions.

**Risks**
- Rare step shapes will be missing at first. The visible "not recognised" step and the raw definition keep that honest.
- On-premises XAML is unverified.
- Do not copy anything from Process Mapper, Workflow Documenter or Process Inspector (no license) or Workflows Viewer (GPL). This includes operator wording, labels and icons.

### Open questions

1. **Managed actions:** hide them by default? Recommended: yes, with a visible filter, since all 103 in AB400 · dev were managed.
2. **Dialogs and business rules:** include them? Recommended: no for the first version. The user asked for workflows and actions.
3. **Search inside definitions:** in the first version? Recommended: a later phase. Name search meets the request as written.
4. **Link to the classic designer:** include it? Recommended: leave it out. It opens the page that is failing, and the browser policy workaround ends in August 2027.
5. **Steps as an indented list or a diagram?** For the UX stage. The endpoint shape supports both.

**Defaults taken (not user answers).** None of these meets the pipeline's conditions for stopping, so the recommended option applies to 1 to 4: managed processes are filtered out by default with a visible filter, dialogs and business rules are out, search inside definitions is a later phase, and there is no link to the classic designer. Question 5 is decided in `### UX`. The user can change any of them.

### UX

Scope is the capability list in `### What it does`: find a classic workflow or action, and read all of it without a browser. Labels below are final copy.

#### Opening the tool

- Sidebar entry in `ActivityBar.tsx`, found by sidebar search like the other tools. `showInActivityBar: true`.
- Title: `Classic Workflows Viewer`. Tooltip: `Find classic workflows and actions and read their steps`.
- `allowMultipleInstances: true`. Choosing the sidebar entry again opens another tab, so two workflows can be read next to each other. Each tab keeps its own search, filters, sort, open process, history and detail tab.
- No title-bar menu item. File, Edit, View and Help stay unchanged.
- Icon: an original single-color SVG drawn through `ToolIcon`, for example a short list of steps where one line branches into two indented lines. It must differ from the Workflow Activities Viewer and Bulk Workflow Execution icons at 16 px. No ring or circle motif, no Dyno logo, no plugin icon.
- Public listing, added to `PUBLIC_TOOLS` with `unreleased: true`:
  - Description: `Find any classic workflow or action and read its trigger, conditions, steps and the values each step sets, without opening the classic designer.`
  - Summary: `Read classic workflows and actions in full.`

#### Decision: an indented list, not a diagram

Steps are an indented outline that reads from top to bottom. People open this tool to answer "what does this set, and when", and the answer is in the values. An outline shows them in place, can be selected and copied, works with a keyboard and screen reader, and handles deep nesting. A diagram would hide the values behind a click on each box, which is the classic designer's weakness.

#### Layout

`ToolSurface` with `bleed`: a `Toolbar` across the top, then a horizontal split.

- `Group` with `orientation="horizontal"`. Left `Panel`: the process list, `defaultSize="38%"`, `minSize="22%"`. Right `Panel`: the open process, `minSize="38%"`.
- `Separator` with `aria-label="Resize panes"` and `w-1 cursor-col-resize bg-raised hover:bg-accent active:bg-accent`.
- There is no connection picker. The tab follows its own connection, like every tool.

#### Toolbar: search and filters

Controls keep this order and wrap to a second row in a narrow window. The three `Select`s and the `Combobox` have the accessible names given here.

| Control | Options | Default |
|---|---|---|
| `SearchInput`, `aria-label` and placeholder `Search by name` | Free text | Empty |
| `Select` `Kind` | `Workflows and actions`, `Workflows`, `Actions` | `Workflows and actions` |
| `Combobox` `Table` | `All tables`, `No table`, then each table that has a process in the loaded list, as display name with the logical name as `description` | `All tables` |
| `Select` `Status` | `Any status`, `Activated`, `Draft` | `Any status` |
| `Select` `Source` | `Custom`, `Managed`, `Custom and managed` | `Custom` |
| `Button` ghost, icon only (`RotateCw`), with `Tooltip` and `aria-label` `Refresh`, in the toolbar's `end` | | |

- Search ignores case. Every typed word must appear in the name, in any order. For an action, the message name is searched too.
- Search and filters act at once on the loaded list. They never reload it, and they never close the open process.
- `Custom` means not managed. In a production environment the team's own workflows are often managed, so the default can hide exactly what the user wants. The hidden count described below must therefore always be visible.
- **Refresh** reloads the list and the open process. It keeps the search, filters, sort, history and detail tab. It is disabled while either loads.

#### Process list (left)

A line above the table, `text-xs text-fg-muted`, in a `role="status"` element: `12 of 48 processes`. When the search and the other filters also match processes that `Source` leaves out, the same line adds `· 103 managed hidden` and a link-style button `Show`, which sets `Source` to `Custom and managed`. With `Source` on `Managed` it reads `· 48 custom hidden` in the same way.

`DataTable` with `layout="fixed"`, one row per process (row key = process id):

| Header | Content |
|---|---|
| `Name` | Process name, cut with an ellipsis, full name in `title`. A managed process has a `Badge` tone `neutral` `Managed` after it. |
| `Kind` | `Workflow` or `Action` |
| `Table` | Display name, with the logical name in `title`. `None` in `text-fg-muted` for an action without a table. |
| `Status` | `Badge` tone `ok` `Activated`, or tone `neutral` `Draft` |

- All four headers sort. The first click sorts ascending, the same header again descending, with the arrow `DataTable` draws. Default: `Name` ascending.
- A click anywhere on a row opens the process. `DataTable` rows do not take keyboard focus, so the name itself is a button in the cell (`text-left`, no link color) that does the same. After opening, focus stays in the list so the next process is one key away.
- The open process is the selected row (`selectedKey`). When filters hide it, no row is highlighted and the right pane stays as it is.

#### Open process (right)

**Header**, always visible above the tabs:

1. When the user followed a child workflow here: `Button` ghost `sm` with `ArrowLeft`, labeled `Back to <previous process name>`, cut with an ellipsis.
2. The name, `text-base font-semibold text-fg-strong`, able to wrap, then `Badge`s for kind, status and `Managed`.
3. One plain sentence that says when it runs, in `text-sm text-fg`. Build it from the settings, and leave out what does not apply:
   - Workflow: `Runs in the background on Account when a record is created, or when Status or Owner changes.`
   - Real-time workflow: `Runs in real time on Account, before a record is deleted.`
   - Other starts: `Runs on Account when a user starts it.` and `Runs on Account when another workflow starts it.`
   - No start at all: `Nothing starts this workflow.`
   - Action: `Runs when new_ApproveOrder is called on Order.` or, without a table, `Runs when new_ApproveOrder is called.` The message name uses `font-mono` and has a ghost icon button (`Copy`), `aria-label` `Copy message name`, toast `Message name copied.`
   - Draft: add ` It is a draft, so it does not run now.`

**Tabs**, `aria-label="Process details"`: `Steps`, `Settings`, `Arguments` (actions only), `Definition`. A newly opened process starts on `Steps`. Each tab scrolls on its own, and the header stays in place.

##### Steps

A small bar above the outline:

- Left: the count, for example `14 steps`, in `text-xs text-fg-muted`. When some could not be read, add a `text-warn` button `2 could not be read`. It moves to the first of them, and to the next one on each further click.
- Right: `Switch` size `sm` labeled `Show details`, on by default. It opens or closes the details of every step at once. Conditions and branches stay visible either way, so turning it off gives a one-screen overview.

The outline is a nested ordered list (`ol`/`li`), so its depth is announced. Each level is indented 20 px with a `border-l border-line` guide. Deep nesting scrolls the pane sideways. It never squeezes the text below about 320 px and never flattens a level.

**Step row.** Number, icon (`size={14}`, `text-fg-muted`), title, then an expand button (`ChevronRight` or `ChevronDown`) when there are details.

- Numbers run 1 to N in reading order through the whole process, nested steps included, so people can say "step 7". Branch lines have no number.
- The title says what happens, with the table: `Update Account`, `Create Task`, `Send email`, `Assign Case`, `Change status of Order`, `Start child workflow`, `Run custom step <activity name>`, `Call action <message name>`, `Set variable or argument <name>`, `Stop workflow`.
- When the author wrote a step description, it is the title in `text-fg-strong` and the generated title follows in `text-fg-muted`.
- A step that is switched off in the definition has a `Badge` tone `neutral` `Disabled`.

**Structure.**

- A stage is a heading line, `Stage: <name>`, with its steps nested below it.
- A condition is one numbered step titled `Condition`, or the author's description. Its branches are nested below in order, each with a lead line: `If <condition>`, `Otherwise, if <condition>`, `Otherwise`. The lead word is `font-medium text-fg-strong`, the condition `text-fg`.
- A wait works the same way: `Wait until <condition>`, and for parallel branches `Or wait until <condition>`. A timeout reads `Or wait 3 days` or `Or wait until <date value>`.
- A branch without steps shows `No steps in this branch` in `text-fg-muted`. Never drop it.
- Conditions are written out: `[Account: Status] equals Active`. With several, put each on its own line with `and` or `or` in front and indent nested groups, so the grouping is never in doubt.

**Step details.** Shown under the row. Labels are `text-fg-muted`, values `text-fg`.

| Step | Details |
|---|---|
| Create, update | One line per column: display name, logical name in `font-mono text-xs text-fg-muted`, and the value. Keep every column the step sets, in the definition's order. |
| Assign, change status | The record it acts on, and the new owner or status. |
| Send email | From, To, Cc, Bcc, Regarding, Subject, then the body. For a template: the template name and the record it uses. A template or an existing email the definition only points to is named, and its text is not guessed. |
| Custom step | Activity name, assembly in `text-xs text-fg-muted`, then `Inputs` and `Outputs`, each with name and value. |
| Call action | Message name, `Inputs` and `Outputs`. |
| Start child workflow | The record it runs on, and the child's name as a link (`text-accent-text hover:underline`). |
| Stop workflow | `Succeeded` or `Canceled`, and the full message. |

A step with nothing to list shows `This step has no settings.` An empty group shows `None`.

**Values.** One set of rules for columns, inputs, conditions, recipients and messages:

- Fixed text is shown as text. Line breaks are kept.
- A value taken from a record at run time is an inline token, `bg-accent-soft text-accent-text` with rounded corners: `[Account: Primary Contact > Full Name]`. It sits inside the fixed text around it, so `Dear [Contact: First Name],` reads naturally. Its `title` holds the logical names. Output of an earlier step names that step: `[Step 4: Total]`.
- Several sources in order, with a default: `[Account: Email] or [Contact: Email] or "none"`.
- A calculation is written out, such as `[Order: Created On] + 3 days`.
- A choice shows its label and number: `Active (1)`. A fixed record shows its name and table. When the name cannot be found, show the table and the ID in `font-mono`.
- A cleared column shows `Cleared`, in italic `text-fg-muted`. It must not look like a value that could not be read.
- Email bodies are shown as readable text, never rendered as live HTML, so nothing in them loads or runs. Links keep their address in view. A body longer than about 12 lines is cut with a `Show full message` button.

**What cannot be read.** Never leave a gap.

- A step: keep its number and place, titled with whatever type name the definition gives. Under it, `Alert` tone `warn`: `Dyno could not read this step.` plus the reason when there is one, with `Button` secondary `sm` `Show in definition` as its action. That opens `Definition` at the step's line, or at the top when the line is unknown.
- One value inside a readable step: `Could not be read` in `text-warn` in the value's place, followed by a link-style `Show in definition`.
- A condition that is only partly readable shows the parts that are, with `Could not be read` for the rest. Never show a shortened condition as if it were whole.

**Child workflow.** Its link opens the child in the same right pane and adds the current process to this tab's history. `Back` returns to it at the same scroll position. The list's search and filters do not change. Opening a process from the list clears the history. A workflow that starts itself shows `This workflow` as plain text instead of a link. When the child is missing or cannot be opened, show its name or ID followed by `Not found in this environment` in `text-warn`, without a link.

##### Settings

A two-column description list, `text-fg-muted` labels and `text-fg` values:

- `Description`: line breaks kept.
- `Table`: display name and logical name.
- `Status`, `Owner`, `Source` (`Custom` or `Managed`).
- `Runs`: `In the background` or `In real time`.
- `Starts when`: one line per start, such as `A record is created`, `These columns change` followed by every column, `A record is deleted`, `A user starts it`, `Another workflow starts it`. For real time, each line says `before` or `after`.
- `Scope`: `User`, `Business unit`, `Parent and child business units` or `Organization`.
- `Runs as`: `The owner of the workflow` or `The user who caused it`.
- `Message name`, for actions, with the same copy button as the header.

A setting that does not apply to the process is left out. One that applies but is empty shows `None`.

##### Arguments

For actions only. Two headings, `Input arguments` and `Output arguments`, each with a `DataTable`: `Name` (`font-mono`), `Type` (a record type includes its table, such as `Record (account)`), `Required` (`Yes` or `No`), `Description`. Keep the action's own order, so the headers do not sort. Empty messages: `This action has no input arguments.` and `This action has no output arguments.`

##### Definition

The raw definition, unchanged, in a read-only `CodeEditor` with `lineNumbers` and `folding`, filling the pane, `aria-label` `Raw definition`. Above it, `Button` ghost `sm` `Copy` with the toast `Definition copied.` This tab is always there, also when every step could be read.

#### States

| State | What the user sees |
|---|---|
| No environment | One `EmptyState` across the tool: `Select an environment`, `Choose an environment in the connection control at the bottom of the sidebar.` Every toolbar control is disabled. |
| List loading | `Spinner` in the left pane. Search and filters already work and apply when the list arrives. On a refresh, the old list stays until the new one replaces it. |
| Nothing open | Right pane `EmptyState`: `Select a workflow or action`, `Its trigger, settings and steps appear here.` |
| No processes at all | Left `EmptyState`: `No classic workflows or actions`, `This environment has none that you can read. Cloud flows are not listed here.` |
| Only the other source matches | Left `EmptyState`: `No custom processes match`, `103 managed ones do.` with `Button` secondary `Show managed`, which sets `Source` to `Custom and managed`. With `Source` on `Managed`, the same the other way round with `Show custom`. |
| No match | Left `EmptyState`: `No processes match`, with `Button` secondary `Clear search and filters`, which restores the defaults. |
| List is incomplete | `Alert` tone `warn` above the table: `Only the first N processes were loaded, so this list is not complete.` Counts then say `loaded`. |
| Process loading | The header shows the name and badges from the list row at once. `Spinner` below. Never show the previous process's steps under the new name, and ignore an answer for a process that is no longer open. |
| No steps | `Steps` shows `EmptyState` `This process has no steps`. |
| Whole definition unreadable | `Steps` shows `Alert` tone `warn`: `Dyno could not read the steps of this process.` with the reason and `Show definition`. `Settings` still works. |
| Definition missing | `Steps` and `Definition` show `EmptyState` `Dataverse returned no definition for this process`. `Settings` still works. This is not the same as having no steps. |
| Process gone after a refresh | Right pane `EmptyState`: `This process no longer exists`. |
| List failed | `Alert` tone `danger` in the left pane with the error text and `Button` secondary `Try again`. After a failed refresh, keep the old list under the `Alert`. |
| Process failed | `Alert` tone `danger` under the header with the error text and `Try again`. The list and `Back` keep working. |
| No permission | The same `Alert`, saying which rights are missing: `You do not have permission to read processes in this environment.` |

- **Environment changed.** Clear the search, filters, open process and history, then load the new list.
- **Status bar**, through `useToolStatus`: `No environment selected`, `Loading processes…`, `12 of 48 processes`, `Loading <name>…`, `<name>: 14 steps`, `<name>: 14 steps, 2 could not be read`, `Could not load processes`, `Could not load <name>`.
- Success needs no toast. Toasts are only for copying. Load errors use the `Alert`, not a toast.

#### Shared controls

`Alert`, `Badge`, `Button`, `CodeEditor`, `Combobox`, `DataTable`, `EmptyState`, `SearchInput`, `Select`, `Spinner`, `Switch`, `Tabs`, `Toolbar`, `ToolSurface`, `Tooltip`, and `useToast` through `ToastProvider`. The split uses `react-resizable-panels`. Icons come from `lucide-react`. The step outline and the inline value token are private to the tool folder, not new shared controls.

Existing color tokens cover everything. `accent-soft` and `accent-text` mark run-time values and links, `warn` marks what could not be read, `danger` only marks failed loads, and nesting guides use `line` at every depth. Color never carries meaning alone.

#### What not to build

- Editing, activating, deactivating, running, assigning, deleting or exporting a process, including disabled buttons for them.
- Dialogs, business rules, business process flows and cloud flows, and a filter for them.
- Search inside definitions, steps or values. Placeholder text must not suggest it.
- A link to the classic designer or any other browser page. It opens the page that fails.
- A diagram, minimap or zoom, or a switch between outline and diagram.
- Run history, system jobs, or a "used by" list of parent workflows.
- Comparing processes, versions or environments. A second tab covers reading two at once.
- Conversion to a cloud flow, complexity scores or migration advice.
- Live rendering of email HTML.
- A connection picker in the tab, a title-bar menu item, saved filters, or a separate row of sort buttons.
- WinForms layouts, docked property grids, XrmToolBox host chrome, plugin icons or plugin wording.
- New controls in `desktop/src/ui/shared/ui`.

### Dataverse review

Checked read only against AB400 · dev (online) on 2026-12-29, Microsoft's `workflow` table reference, and Dyno's own sidecar code. **Live** means seen in AB400 · dev. **Docs** means Microsoft Learn. Where this section and an earlier one disagree, follow this one.

#### Corrections that change the code

1. **Never show mode, triggers, stage, scope or run-as for an action.** Dataverse stores these columns on actions, but the values are leftovers. Live, of 103 action definitions: 102 have `mode = 0` (Background), all 103 have `createstage = 40`, 3 have `triggeroncreate = true`, and 3 have `ondemand = true`. Docs: custom process actions are always synchronous. They start when their message is called. Read as they are, the columns would say "runs in the background when a record is created", which is false.
   - Return `mode`, `scope`, `runAs`, `triggers`, `onDemand`, `childProcess`, `asyncautodelete` and `syncworkflowlogonfailure` as `null` for `category = 3`.
   - Show `istransacted` **only** for actions ("Enable rollback"). It is also `true` on every workflow here, where it says nothing useful. Live: 4 of the 103 actions have it off.

2. **`runas` only means something for real-time workflows.** Every background workflow definition in AB400 · dev stores `runas = 1` (Calling User). Docs: "Execute As" exists only for real-time workflows. A background workflow started by an event runs as its **owner**. Started on demand, it runs as **the person who started it**. Derive the text from `mode` first and use `runas` only when `mode = 1`. A background workflow can need both lines.

3. **Add `rendererobjecttypecode` is null to the list query.** The brief misses it. Live: Microsoft's own "All Processes", "Activated Processes", "Draft Processes", "Child Workflows", "On Demand Workflows" and "Process Lookup View" all use it, and so does Dyno's `WorkflowActivitiesQueries.Processes`. A value there marks a process that another feature owns and renders, not one a user made in the designer (SLA and record creation rules are the likely sources, not confirmed). No row in AB400 · dev has a value, so the filter could not be seen working. Without it, a Customer Service environment may list generated workflows.

4. **Do not join `sdkmessage` in the list query. Read it separately.**
   - The `sdkmessageid` lookup comes back **without a name** (live), so a second read is needed.
   - A join, even an outer one, is expected to need read privilege on the joined table, and to fail the whole query without it. Not reproduced here, because it needs a restricted user.
   - Collect the distinct ids and read `sdkmessage` (`name`) with `In`, at most 500 ids at a time. On a privilege fault, return `messageName: null` and keep the list.
   - The callable name is `sdkmessage.name`. Live: `uniquename` `CreateActionFlow` is message `msdyn_CreateActionFlow`. Never build it by adding a prefix, because `PvaDeleteBot` has none.

5. **An email template's name is in `template.title`**, not `name`. The privilege is `prvReadEmailTemplate`.

6. **Read action arguments from the XAML.** They are `x:Members/x:Property`, with `ArgumentRequiredAttribute`, `ArgumentDirectionAttribute`, `ArgumentDescriptionAttribute`, `ArgumentTargetAttribute` and `ArgumentEntityAttribute` (live, inputs and an output). Skip `InputEntities` and `CreatedEntities`. `inputparameters` is **not** a source: it is empty on the actions read and `<parameters />` on workflows.
   - The property with `ArgumentTargetAttribute = True` is the bound record. Show it as "Target", not as an argument the author added.
   - An action can have arguments and **no steps**: `BatchGetFlowMachineStatus` has 3 arguments and `<mxswa:Workflow />`.

7. **Constrain the id route:** `/{workflowId:guid}`. This keeps it apart from `/search` and rejects malformed ids.

#### List query

- `QueryExpression("workflow")`, `type = 1`, `category in (0, 3)`, `rendererobjecttypecode` null, both `statecode` values. Order by `name`, then `workflowid`. Never order by a choice column.
- `componentstate = 0` is harmless and matches the existing tool. Every row here has it.
- Page size 500 with `PagingInfo.PagingCookie`, one page after another. The cookie is only valid with the same query and order. The brief has `truncated` but no limit: stop after 20 pages (10,000 rows) and set it.
- Keep `xaml` out. Its maximum length is 1,073,741,823 characters.
- `EntityReference.Name` is filled in for `ownerid` (live), so `systemuser` needs no join. `modifiedby` should behave the same.
- `primaryentity` is the string `none` for global actions, with no formatted value (live).
- `triggeronupdateattributelist` is one comma-separated string of logical names. The designer's "Record status changes" and "Record is assigned" have no columns of their own. They are expected in this list as `statecode` and `ownerid`. Not checked on a sample.
- `createstage`, `updatestage` and `deletestage` are 20 (before) or 40 (after), or absent. They only matter when `mode = 1` **and** the matching trigger is set. Docs: create always runs after, delete always runs before, and only update can be either.

#### Definition query

- `Retrieve` returns any `workflow` row, so check it: category must be 0 or 3, or answer 404. Otherwise the endpoint would try to parse cloud flows and business rules.
- If the row has `type = 2` (running copy), read `parentworkflowid` instead. That is the definition. `activeworkflowid` points the other way (both live).
- `StartChildWorkflow` stores the **definition** id: in the fixtures it matches the child's own `workflowid`. Resolve names with one `In` query, and map a `type = 2` hit to its parent in case older XAML holds a running copy's id.
- "Perform action" steps already hold `SdkMessageName` in the XAML (fixture), so the name needs no lookup.
- **Managed definitions can be read.** `BatchGetFlowMachineStatus` is managed with `iscustomizable = false`, and its full `xaml` came back. Being locked against editing does not stop this tool from showing a process.
- Live XAML starts with `<?xml version="1.0" encoding="utf-16"?>`. The fixtures do not. Parse it from a string (`StringReader`), never from UTF-8 bytes, or the declared encoding will not match. Add a test with the declaration.
- Prohibit DTDs and set `XmlResolver = null`. Never pass the text to `XamlServices` or `ActivityXamlServices`, which create objects.
- `iscrmuiworkflow = false` means the process was not made in the web designer (docs). Its XAML can have any shape. None here, but it is a useful reason to give when many steps are unknown.

#### Step reading

- Docs confirm shapes the brief does not list. Give each a test, and never let one hide its children:
  - **Stages.** A process with stages keeps every step inside a stage. No sample was found here or in the fixtures, and XWC does not mention them, so the XAML shape is **unverified**.
  - **Assign Value.** Only actions (and dialogs) have this step. It is how an action fills its output arguments. No sample was found, so its XAML is **unverified**. A plain `Assign` must not always be dropped as plumbing: keep it as a step when its target is a declared argument.
  - **Under / Not under** operators (hierarchical tables).
  - Update can **append, increment, decrement, multiply or clear**, not only set. Showing "Set to 5" for "Increase by 5" would be wrong. Resolve the expression, or mark the value unread.
- Waits exist only in background workflows (docs).
- Real bodies mix three encodings: XML, Visual Basic (`""` for a quote) and HTML entities. `Send Password Reset To Contact` holds a nested `<hyperlink><name>…</name><value>…</value></hyperlink>` **split across several literals with a run-time value in the middle**. Undo XML, then Visual Basic, then join the parts, then read the HTML. Decoding part by part breaks the link.
- `CustomOperationArguments` is how a step reads an action's input (live: `CallbackUrl`). Show the argument name.
- The UX section has a `Disabled` badge for a switched-off step. Nothing in the Microsoft pages read, the live samples or XWC shows that a classic step can be switched off. Leave it out unless a sample proves it.

#### Managed and solution limits

- **The managed default hides nearly everything.** Live: 108 of 109 definitions are managed, including 5 of the 6 workflows. In test and production, a team's own processes usually arrive in managed solutions, so `Custom` can show an empty list. The hidden count and empty state in the UX section are therefore required.
- A better split needs one more read: `workflow.solutionid` to `solution` to `publisher.uniquename`. Live, this resolved all 109, and every managed one belongs to `MicrosoftCorporation`, `microsoftdynamics`, `microsoftfirstparty` or `adxstudio` (Power Pages). That tells "Microsoft" from "yours", which `ismanaged` cannot. The names are what this environment shows, not a complete list. Basic User has no read privilege on `solution` or `publisher` here, so it must be a separate, optional read. The UX does not need it for the first version.
- `ismanaged` on a **running copy** is `false` even when its definition is managed (live). Read it from the definition only.
- The definition shown is the effective top layer. An unmanaged change on a managed process is included and is not marked. Whether `solutionid` changes in that case is unverified. The Solution Layers tool answers it.

#### Privileges

| Table | Needed for | Effect when missing |
| --- | --- | --- |
| `workflow` | Everything | Fault. At less than organization level: a shorter list and **no error**. |
| `sdkmessage` | Message name | Show the action without it |
| `template` | Template title | Show the id |
| Table metadata | Labels | Logical names |

- **Common, not rare:** live, Basic User **and Environment Maker** hold `prvReadWorkflow` at user level only. With that role alone, a maker sees only processes they own or that are shared with them. System Customizer has organization level. When the list is empty, say that the user may only be allowed to see their own processes.
- No impersonation or `CallerId`. The tool reads as the connection's own user, and `WhoAmI` is not needed.

#### Search inside definitions (later phase)

- Dataverse **can** filter `xaml` itself: `like '%sendemail%'` returned 4 definitions and ignored case (live). The brief assumes a download is the only way.
- Still scan in the sidecar. Docs name both halves of that filter as anti-patterns, a leading wildcard and a condition on a large text column. Leading wildcards are heavily throttled (`0x80048573`, `0x80048644`), and large-column filters have their own timeout error (`0x80048575`).
- Match against the **read** steps and values, not the raw XML. Raw text matches type names (`Entity`, `String`) in every file and misses encoded text.

#### Online and on-premises

- Online uses `ServiceClient` with the user's token. On-premises uses `OnPremiseClient` over SOAP. Both take the same `QueryExpression`, so use the SDK path only, not the Web API.
- `ServiceClient` waits and retries by itself on service protection errors, so a request can hang before any 429 appears. Pass the request's `CancellationToken` through. `Retry-After` arrives as a `TimeSpan`. Do not rely on it on-premises.
- **Unverified on-premises:** every column in the query. Microsoft's on-premises link for this table now leads to the online reference. The columns are believed to exist in 9.x, but one unknown column fails the whole query. Do not add online-only ones such as `modernflowtype` or `connectionreferences`.
- Dialogs (category 1) may still exist on-premises. They stay out, but the empty state must not claim that the environment has no processes at all.
- Processes upgraded from older versions may keep older assembly versions. Match by class name, as the brief says. Live: every definition references version 9.0.0.0.

#### Failure modes

| Case | Result |
| --- | --- |
| Unknown or deleted id | `0x80040217` (live): 404 |
| No read privilege | Expected `0x80040220`, not reproduced: 403 with the missing right. `WorkflowActivitiesFaults` maps this to 400 today, so do not copy it unchanged. |
| Service protection `0x80072321`, `0x80072322`, `0x80072326` | 429 with the wait time |
| Message, template or child name read fails | 200 with ids and a note. Never fail the definition. |
| Missing `xaml` | 200, reported apart from "no steps" |
| Invalid XML or no workflow body | 200 with settings and a problem. The raw definition must still open. |
| A later list page fails | Fail the list. Do not return a partial list as if it were complete. |

All calls are reads. No transaction, `ExecuteMultiple` or publish is involved.

**Labels cost calls.** `GET /api/metadata/entities/{logicalName}/attributes` reads all columns **and** the default view for one table. A definition that touches many tables needs one call each: load only the tables in the open process, reuse the answers, and show logical names until they arrive. `GET /api/metadata/entities` leaves out private and intersect tables, so some names will always need the fallback.

#### Plugin claims that are wrong

- **Process Mapper:** categories 0 and 5 leave out actions (3) and add cloud flows. Ordering by `name` alone is unstable across pages. The query described has no renderer filter.
- **Workflow Documenter:** without `type = 1` it returns running copies as duplicates. Live: 5 for 6 workflows and 103 for 103 actions.
- **XWC:** nothing it documents contradicts the live XAML that was read, but its table of activities has no stages and no declared action arguments.

#### Plugin and research claims still unverified

- Any on-premises environment. This needs a read of a real one before the tool is announced for on-premises.
- XAML of stages, Assign Value, waits with several branches, hierarchical operators, increment and multiply, and delete triggers.
- XWC's results on Dyno's fixtures. This does not block the work, since the package is not a dependency.
- That the classic designer fails because of XSLT. The archived copy of MC1592704 names Advanced Find, the report viewer, the on-premises form editor and Manage Roles, not the process designer. Do not state it as fact in the changelog or on the website.
- Results for a user with less than organization-level read. The privilege levels were read, but no restricted user was tried.

Sources: [workflow table](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/entities/workflow), [workflow processes and security context](https://learn.microsoft.com/en-us/dynamics365/customerengagement/on-premises/customize/workflow-processes?view=op-9-1), [workflow steps](https://learn.microsoft.com/en-us/power-automate/configure-workflow-steps), [workflow extensions, including the activity list and real-time stages](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/workflow/workflow-extensions), [query anti-patterns](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/query-antipatterns), [service protection limits](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/api-limits), [MC1592704](https://mc.merill.net/message/MC1592704).

### Agent tools

None. The tool only reads, and agents can already read a process with `inspect_solution` kind `process`.

### Build decisions

Where sections above disagree, these apply:

- The Dataverse review wins over the UX and research sections.
- No `Disabled` step badge.
- For an action, `Settings` shows the description, table, status, owner, source, message name and `Enable rollback` (`Yes` or `No`). It shows no run mode, start, scope or run-as.
- `Runs as` depends on the mode. Real time: from `runas`. Background: `The owner of the workflow` when an event starts it, and `The person who starts it` when it runs on demand, with both lines when both apply.
- The empty list state also says that the user may only be allowed to see their own processes, and does not claim that the environment has no processes of any other kind.
- The changelog, website and pull request do not name XSLT or a browser change as the confirmed cause of the designer problem.

### Implementation notes and test evidence

**Files and endpoints added**

- Sidecar, `api/Dyno/Dyno.Api/Tools/ClassicWorkflows/`, registered in `Program.cs`:
  - `GET /api/classic-workflows/`: the list, without definitions.
  - `GET /api/classic-workflows/{workflowId}`: settings, arguments and steps of one process, with the names its steps refer to.
  - `GET /api/classic-workflows/{workflowId}/xaml`: the original definition.
- Sidecar tests, `api/Dyno/Dyno.Api.Tests/Tools/ClassicWorkflows/`.
- Renderer, `desktop/src/ui/tools/classic-workflows-viewer/`, with its own model, API hooks, components, icon and tests.
- One entry each in `registry.tsx`, `publicCatalog.ts` (`unreleased: true`) and `desktop/src/electron/communityTools/builtInToolIds.ts`, and the fixed list in `desktop/test/toolRegistry.test.ts`.
- `website/src/content/tools/classic-workflows-viewer.md` and a line in `CHANGELOG.md`. `node scripts/sync-readme-tools.mjs` ran and changed nothing, because the tool is unreleased.

**Behavior taken from the brief**

- The step reader is new and separate. `ProcessXamlReader`, which `process_apply` depends on, is not changed.
- An unread value never hides its step, and an unread step never hides its children. Tests prove both, and check that every designer step of all 12 fixtures appears (77 steps and 31 branches, none unread).
- The list, filters, hidden count, outline, value rules, tabs and states follow `### UX`, corrected by `### Dataverse review` and `### Build decisions`. The defaults of the open questions apply.

**What the step reader does when it is not certain**

A quality check found shapes, none of them in the fixtures or the sandbox, that the first version showed as something they are not. These rules replaced it:

- **Unknown by default.** Only value shapes Dyno knows are read. Any other element, a value with parts Dyno does not know, or a value that is not given is unread with its source. `Cleared` appears only for a value that is set to nothing, or a designer variable that was declared and left empty.
- **One path, one state.** Each branch works on its own copy of the variables and records. After the branches, only what all of them agree on is still known. The output of a step, and a record a step created, keep the name of that step, also when the output was declared with a first value such as `False`. A column that only a branch sets is shown in that branch, and reads as unread in the update that saves it.
- **An unread activity can write anything it names.** Every variable and record it or its contents may write is unknown from there on, also for the steps inside it, because they can run in any order, several times or not at all. An `InArgument` only reads, but a record passed through one can get other columns. Another object passed through one, such as a list of inputs, could still be changed from inside; that is not marked.
- **Any namespace.** An element where an activity can stand is an activity, unless it is known to be a value, a collection or saved layout.
- **Records by identity.** A step names the record whose id its record was given, not the one its name suggests.
- **Conditions.** A postpone is left out only when it repeats the timeout of its condition. Otherwise it is shown as what happens otherwise.
- **Marked where there is no value to mark.** `Other columns`, `Template`, `Another argument` and `Whether this step waits` can each read `Could not be read`, also while details are closed.
- **Nesting.** The limit is 400 levels (the deepest definition seen has 23), and the reader stops with a message when the stack runs low.

**Decisions where the brief left room**

- Automatic deletion of finished jobs and logging of failed real-time runs are not read, since the UX does not show them.
- Definitions are often stored as one long line. The `Definition` tab then shows one element per line and says so. `Copy` gives the original text.
- A child workflow whose name could not be checked still has its link. Only one that is known to be missing reads `Not found in this environment`.
- The `Target` argument of an action is described as the record the action is called on. A global action does not list it.
- An update step names its record only when it is not the process's own record.
- That a process was not made in the designer shows only as a hint, when something in it could not be read.
- In a narrow pane the list scrolls sideways, so that the name keeps its room.

**Commands run**

- `api/Dyno`: `dotnet test Dyno.sln`: 1683 tests of the API and 23 of the MCP connector passed, none failed.
- `desktop`: `npm test` (1929 tests), `npm run lint` and `npm run build` passed. `npm run check` passed: types, lint, 1929 tests, the renderer build and 8 smoke tests.
- Before the last change, three runs of the desktop checks on this busy computer each failed one test of another part, never the same one: a connection restore test (time limit), a Solution Layers Explorer test, and the SQL Query smoke test. Each passed when it ran again.
- A second quality check found that an output declared with a first value, such as `False`, read as unread after the branch that made it. That was fixed with 7 more cases, 4 of which failed before the fix. The desktop code has not changed since the desktop checks above.
- `ClassicProcessReaderCertaintyTests` against the first version of the reader: 74 of its first 95 cases fail there. The other 21 check that what was read correctly still is. The test for a small stack ends the test process there.
- `website`: `pnpm build` passed. The website has not changed since.

**Verified in AB400 · dev** (the sandbox formerly saved as PL400 · dev), in the running app from this worktree:

- **Find.** The list showed 1 custom process and `108 managed hidden`; `Show` listed all 109. Search, `Kind`, `Table` (3 processes on Invitation, 69 without a table), `Status` and `Source` narrowed it, and the state for matches hidden by `Source` appeared with its button. Table display names were shown.
- **Read steps.** Four Microsoft processes and four made for this check opened with all their steps: nested conditions with `and` and `or` groups, create, update, stop, call action, child workflow, waits with a duration and with a date, action arguments, and an email with a link in its text.
- **Custom steps.** A draft made for this check ran `EncodeInvitationCode` with a column and with fixed text as input. Both inputs and the output were listed, with the activity and its assembly. In Microsoft's `Send Invitation`, the output of the custom step stood in the text of a later email as `Step 1: EncodedInvitationCode`, and a custom step took the email of step 2 as input.
- **Assign and change status.** The same draft assigned the account to its creator and to a fixed user, and changed the status of the account and of its primary contact. Record, owner and both status labels were right.
- **Email from a template.** A second draft named the template `Account Reconnect`, the account as its record, and the recipient.
- **Child workflow.** The link opened the child, and `Back to` returned to the parent.
- **Settings and arguments.** Starts, watched columns, both `Runs as` lines, scope, and `Enable rollback` for an action were right. An action's arguments were listed with type and direction.
- **Definition.** It was shown with the layout note, and copied.
- **Two tabs** kept their own process and filters. Light and dark theme, and widths of 900 and 1500 pixels, were checked.
- **Error case.** A process was deleted while it was open. `Refresh` showed `This process no longer exists`, and the list and status bar followed.
- **Step reader on live data.** Outside the app, the reader ran over all 109 live definitions. One value was unread and was fixed. After the last change to the reader, the 12 fixtures and the 109 definitions read exactly as before it, with nothing unread.
- **Cleanup.** The test solution, workflows and action are gone. The drafts of the last check were never activated and are gone too. Two rows from the first check remain that Dataverse does not let anyone delete: inactive activation copies of `DynoLiveCheck Child` (`6823e65c-ab03-f211-b017-7c1e525d5402` and `86875065-ac03-f211-b017-7c1e525d5402`). Dataverse kept them when their definition was removed, and answers a delete with `Cannot delete a workflow activation` (0x80045004). They belong to no solution, have no definition, and cannot run or show in this tool.

**Not checked**

- Unread steps and values live: Dataverse refuses to save a definition with an unknown activity, or with a column that only a branch sets (0x80045020 both times). Tests cover them.
- The missing-privilege message live: the sandbox has no restricted user. Tests cover it with the fault.
- On-premises: no on-premises environment was part of this check.
- Stages: neither the fixtures nor the sandbox has a classic workflow with one. Tests use a definition written by hand.
