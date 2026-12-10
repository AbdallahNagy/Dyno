## Bulk Data Updater: research brief

### Match

- **Plugin:** Bulk Data Updater (BDU), by Jonas Rapp (`rappen`).
- **Catalog URL:** https://www.xrmtoolbox.com/plugins/Cinteros.XrmToolBox.BulkDataUpdater/. **I did not fetch this page**, so the catalog tags, download count and "open source" flag are not checked. BDU is one of the most-downloaded XrmToolBox plugins and is actively maintained (last commit `90281ce`, 2026-10-14).
- **NuGet id:** `Cinteros.XrmToolBox.BulkDataUpdater`. Its `.nuspec` has the project URL https://jonasr.app/BDU/ and depends on XrmToolBox `1.2025.7.71`.
- **Source:** https://github.com/rappen/BulkDataUpdater, cloned shallow at commit `90281ceffca0bc7223e1469ac064c38fcfe2b774`. The Dataverse helpers live in a git submodule, https://github.com/rappen/Rappen.XTB.Helper, which I also cloned.
- **License:**
  - `BulkDataUpdater`: **GPL-3.0** (`LICENSE`, "GNU GENERAL PUBLIC LICENSE Version 3"). This is copyleft. **No code, strings, icons or layouts may enter this MIT repo.** This brief covers SDK messages, metadata rules and edge cases only. The Dyno code must be a clean-room build from this brief.
  - `Rappen.XTB.Helper`: **MIT** (Copyright 2021 Jonas Rapp). Copying from it would be allowed with attribution, but nothing in it is needed. The paging and message-lookup logic is standard SDK usage.
- **Related plugins considered:** Bulk Workflow Execution (Andy Popkin). Dyno already ships it as `bulk-workflow-execution`, and its job-runner pattern is reused below. I did not open any other bulk-update plugin; BDU is the clear primary source.
- **Confidence:**
  - **High** on backend behavior. I read the update, set-state and general-execution files in full, plus the value conversion, column filtering and execute-options code.
  - **Medium** on catalog metadata, because the catalog page wasn't fetched.

### What it does

Scope is limited to what was requested. BDU also does Assign, Delete, "Touch" and import sequence numbers; those are noted as left out.

1. Gets the records to change from FetchXML (pasted, opened from a file, sent from FetchXML Builder) or from a system or personal view. It reads every page of the query into a grid.
2. Shows the records. You pick some or all rows, and the action runs only on the picked rows.
3. Builds a list of column changes, applied together to each record. Each column gets one action:
   - **Set** a fixed value, with a typed editor per column type.
   - **Clear** the column (set it to null).
   - **Calculate** a value from the record's own values through a token template, such as `{firstname} {lastname}`. This is the requested "update a field from another value."
   - **Touch**, which writes the current value back. Left out of v1.
4. Has a per-column **"only if changed"** flag that skips records already holding the target value.
5. **Set Status:** pick a status (statecode), then a status reason (statuscode) filtered to that status, and apply it to the picked records. Opportunity Won/Lost and Lead Qualified use their special messages.
6. Execute options:
   - Batch size, and whether to use `ExecuteMultiple` or `UpdateMultiple`.
   - A pause between batches.
   - Continue on error, or stop at the first error.
   - Bypass custom business logic (sync, async, or listed plug-in step ids).
7. Shows progress (done, failed, percent, estimated time left, time per record) and can be cancelled. When it finishes, it reports how many were updated and how many failed, offers to re-run the query, and keeps a log of each request.

### Backend findings

Citations are relative to the BDU repo root at `90281ce`. Helper citations are relative to `Rappen.XTB.Helper` at its default branch head.

#### 1. Getting the records

- **Paging.** `BulkDataUpdater/AppCode/BDUGeneral.cs` L22-89 runs `Service.RetrieveMultipleAll(fetch, ...)`, which pages through every result into memory.
  - The helper is `Rappen.XRM.Helpers/Extensions/ServiceExtensions.cs` L159-200. It accepts only `FetchExpression` or `QueryExpression`. For a `QueryExpression` with no `TopCount` it sets `PageNumber = 1` and loops on `MoreRecords` with the paging cookie.
  - **Keep** the full paging. **Leave behind** holding every column of every record in memory just to preview. Dyno should show a preview page and pick up record ids in the sidecar.
- **Rows without an id.** `BDUGeneral.cs` L69 calls `WarnIfNoIdReturned` (`Rappen.XTB.Helpers/Extensions/QueryExtensions.cs` L12-20).
  - It refuses the whole result if any record has `Id == Guid.Empty`. That happens with `distinct='true'` when the primary id column isn't selected, and with aggregate queries.
  - **Keep this as a hard validation:** reject `aggregate='true'`, and make sure the primary id column is in the query (inject it).
- **50,000-record cap.** `BDUGeneral.cs` L76 calls `WarnIf50kReturned` (`QueryExtensions.cs` L24-38).
  - It warns when exactly 50,000 rows come back and the query has `<order>` on a link-entity. Legacy paging then caps results at 50k.
  - **Keep** this as a warning, or reject link-entity orders for the run query. Only the primary id and the needed columns matter for the update.
- **Supported "Multiple" messages.** `BDUGeneral.cs` L51 calls `MessagesByEntity` (`ServiceExtensions.cs` L310-339).
  - It queries `sdkmessage` inner-joined to `sdkmessagefilter` on `primaryobjecttypecode = <entity>` and returns the message names.
  - `BulkDataUpdater/Forms/Execute.cs` L37-38 offers `UpdateMultiple` only when `"UpdateMultiple"` is in that list.
  - **Keep:** decide per table whether `UpdateMultiple` is available, using that query.
- **Selection.** `BDUGeneral.cs` L127-134 (`GetIncludedRecords`) uses the selected grid rows in row order. All records means select-all.
- **Missing columns.** `BulkDataUpdater/BDU.cs` L394-409 (`LoadMissingAttributesForRecord`) handles columns that the run needs but the user's query didn't select.
  - It runs `Retrieve(entity, id, ColumnSet(<the column names>))`, adding `statecode` whenever `statuscode` is requested, one record at a time (N+1).
  - It runs only when "only if changed" or "touch" needs the current value (`BulkDataUpdater/AppCode/BDUUpdate.cs` L172-186).
  - **Keep the intent, drop the N+1:** Dyno's sidecar should add those `<attribute>` elements to the run query so values arrive with the id pages.

#### 2. Building each update

- **Per-record update.** `BDUUpdate.cs` L138-170 (`GetUpdateRecord`) builds an `Entity(logicalName, id)` for each record:
  - Set: the fixed typed value.
  - Clear: `null`.
  - Calc: `CalculateValue`, at `BDUUpdate.cs` L237-244.
  - If "only if changed" is on and the new value equals the current one, the column is skipped.
  - Comparison is by string form (`ValuesEqual`, `BDUGeneral.cs` L136-139).
  - Records left with no changed columns are not sent (`BDUUpdate.cs` L89-90).
  - **Keep** the skip-if-unchanged rule; it cuts audit noise and plug-in runs. Comparing by string is lossy, though. Compare by type in the sidecar (option value, lookup id plus logical name, decimal and datetime values).
- **Calc tokens.** `CalculateValue` runs `record.Tokens(...)`, an XRM Tokens template.
  - The template supports column paths, formatting, PowerFx and a running number (`Rappen.XRM.Tokens/XRMTokens.cs` L41-110).
  - The resulting string is converted to the column type (`Rappen.XRM.Helpers/Extensions/StringConverters.cs` L15-17).
  - XRM Tokens is its own small language. **Don't reproduce it.** For "update from another value" Dyno should offer:
    - (a) **Copy from column:** take another column's value on the same record, only between compatible types (validated in the sidecar).
    - (b) **Text template:** `{column}` placeholders, allowed only when the target is a text or memo column.
- **Typed values.** `BulkDataUpdater/Forms/UpdateAttribute.cs` L238-286 (`GetValueFromUI`) converts each fixed value:

  | Column type | Value sent |
  | --- | --- |
  | String, Memo | string |
  | Integer, BigInt | `int`. **Bug:** BigInt is parsed as `int` and overflows. Use `long`. |
  | Decimal | `decimal` |
  | Double | `double` |
  | Money | `Money(decimal)` |
  | Picklist, State, Status | `OptionSetValue` |
  | MultiSelectPicklist | `OptionSetValueCollection` |
  | Boolean | `bool` |
  | DateTime | `DateTime.Parse`. **Gap:** ignores `DateTimeBehavior` (UserLocal, DateOnly, TimeZoneIndependent). |
  | Lookup | `EntityReference` from a picked record. The picked record's logical name covers polymorphic and customer lookups. |
  | Anything else | Error: "not supported" |

  Dyno must do this conversion in the sidecar from attribute metadata, not in the renderer.
- **Which columns can be picked.** `UpdateAttribute.cs` L451-500 (`GetDisplayAttributes`):
  - The primary id column is never offered.
  - By default only columns in the query are offered (`Settings.cs` UpdateAttributes `InQuery = true`). Filters can widen this to required, recommended, on a form or on a view.
  - Columns with `IsValidForUpdate == false` appear only behind an "allow unallowed" setting.
  - **Keep:** offer only `isValidForUpdate && !isPrimaryId && AttributeOf == null`. The existing attributes endpoint already returns `isValidForUpdate` and filters `AttributeOf`. Let users search all updatable columns instead of BDU's filter checkboxes.
  - Exclude `statecode` and `statuscode` from field updates; they go through Set Status.

#### 3. Set status

- **Request choice.** `BulkDataUpdater/AppCode/BDUSetState.cs` L117-175 (`GetSetStateRequest`):
  - **opportunity, state Won:** `WinOpportunityRequest { OpportunityClose = new Entity("opportunityclose") { opportunityid = ref }, Status = statuscode }`
  - **opportunity, state Lost:** `LoseOpportunityRequest`, same shape.
  - **lead, state Qualified:** `QualifyLeadRequest { LeadId, Status, CreateAccount/CreateContact/CreateOpportunity }`. The three flags come from checkboxes on that tab (L258, L268).
  - **Otherwise:** either `SetStateRequest { EntityMoniker, State, Status }` (deprecated) when the "use SetState" box is checked (L163-171), or `UpdateRequest` with `statecode` and `statuscode` set (L172-174).
  - **Keep:** use `Update` with both columns. It is Microsoft's recommended path and works inside `ExecuteMultiple` and `UpdateMultiple`.
  - **Gap:** BDU doesn't handle `incident` (`CloseIncidentRequest`), `quote` (`WinQuote`/`CloseQuote`) or `salesorder` (`FulfillSalesOrder`/`CancelSalesOrder`), all of which reject a plain update to a closed state. The Dataverse review should confirm the list. **For v1, block close-type state changes on these tables with a clear message, and send nothing.**
- **Status reasons.** `BDUSetState.cs` L241-271 lists statecode options from `StateAttributeMetadata`. It filters statuscode options with `StatusOptionMetadata.State == selected statecode`. L223-239 maps a statuscode back to its statecode the same way.
  - **Dyno gap:** `GET /api/metadata/entities/{logicalName}/attributes` returns status options as `{ value, label }` with **no `state`** (`api/Dyno/Dyno.Api/Tools/Metadata/MetadataEndpoints.cs` L171-202). Add an extra `state` field for `StatusOptionMetadata`. This doesn't break existing consumers.
  - Custom state-transition rules (`EnforceStateTransitions`) are not checked by BDU. The server rejects a disallowed transition per record. Show that per-record error; don't pre-validate in v1.
- **No `SetStateMultiple`.** BDU always uses `ExecuteMultiple` for status changes (`BDUSetState.cs` L41-47; `Execute.cs` L120-123).

#### 4. Execution and batching

- **Message per batch.** `BDUUpdate.cs` L64-136 and `BDUSetState.cs` L66-115:
  - One record: a plain `UpdateRequest`.
  - More than one, with the "Multiple" option chosen: `UpdateMultipleRequest { Targets = EntityCollection }`.
  - Otherwise: `ExecuteMultipleRequest { Settings = { ContinueOnError = IgnoreErrors, ReturnResponses = false }, Requests = UpdateRequest... }`.
  - Defaults (`BulkDataUpdater/AppCode/BDUJob.cs` L103-119): `BatchSize = 1`, `MultipleRequest = true`, `IgnoreErrors = false`, delay 0. Batch size must be at least 1 (`Execute.cs` L104-113).
  - **Dyno:**
    - Default to `ExecuteMultiple`, batch 100, ContinueOnError on, with per-record faults collected. Clamp batch size to 1..1000.
    - Offer `UpdateMultiple` only when the table supports it, and explain that it is all-or-nothing per batch on standard tables (one bad record fails the batch).
    - Reuse Bulk Workflow Execution's "server reports MaxBatchSize, so shrink the batch and resend" handling.
- **Errors.** `BDUGeneral.cs` L213-250 (`ExecuteRequest`):
  - With IgnoreErrors off, the first faulted `ExecuteMultiple` item is thrown and the run stops.
  - With it on, it counts faults and moves on. Per-record messages are only in the XML log (`BulkDataUpdater/AppCode/BDULog.cs`).
  - **Dyno:** return failed record ids with their error messages in the job state. Support "stop at first error" as an option.
- **Pause and cancel.** `BDUGeneral.cs` L168-194 (`WaitingExecution`): an optional pause in seconds before each batch after the first, checked for cancel every 10 seconds. Cancel takes effect between records or batches. **Keep both.**
- **Bypassing business logic.** `BDUGeneral.cs` L252-288 (`SetBypassPlugins`) sets these request parameters:
  - `BypassCustomPluginExecution = true` (legacy; needs System Administrator).
  - `BypassBusinessLogicExecution = "CustomSync,CustomAsync"`.
  - `BypassBusinessLogicExecutionStepIds = "<guid>,<guid>"`.

  They are set on every inner request and on the outer `ExecuteMultiple`. They are gated on org version 9.2 or later (`BDU.cs` L33-34, L847; `Execute.cs` L130-175), with confirmation prompts, and step ids must be GUIDs.
  - **Recommend:** v1 offers **none** of these. Add them later as an advanced option once the Dataverse review confirms privileges (`prvBypassCustomBusinessLogic`) and the online vs on-premises behavior.
- **Confirmation and refresh.** `BDUUpdate.cs` L27-31 and `BDUSetState.cs` L32-40 confirm first: "N records will be updated; form rules are not applied; plug-ins and workflows will run; your privileges apply."
  - `BDUGeneral.cs` L325-387: after a run, cancel or error, it offers to re-run the query to check results.
  - **Keep both**, in Dyno's own words.

#### Privileges and connection

- The user needs Read and Write on the target table (plus Append and Append To for lookups), and sharing or ownership rights per record. Dataverse checks these per record, so failures come back as per-record faults.
- Reading `sdkmessagefilter` works for normal users.
- One connection only. No target connection.

#### Keep vs leave behind

- **Keep:**
  - Full paging with the id check.
  - Validation against the 50k cap and aggregate queries.
  - Picking up current values when the run needs them.
  - The skip-if-unchanged rule.
  - Update with statecode plus statuscode for status changes.
  - The Win/Lose/Qualify special cases (or blocking them).
  - Batching, pause, cancel and continue-on-error.
  - Counting failures, and listing them per record.
- **Leave behind:**
  - Assign and Delete tabs. Delete is already in Dyno's MCP `records_delete`. Assign could be a later step in this tool.
  - "Touch".
  - Import sequence number (only works with `UpdateMultiple`; `BDUUpdate.cs` L35-48, L99-116).
  - XRM Tokens, PowerFx and the XRM Tokens Runner hand-off.
  - Saved XML job files, the XML log viewer, the metadata-cache menus, and the column filter checkboxes.
  - Toast notifications, telemetry and donate prompts.
  - The legacy `SetStateRequest` path.

### Dyno mapping

**Existing tool coverage:** none. `bulk-workflow-execution` runs workflows and `data-migration` copies records between environments; neither updates values on records in place. `fetchxml-builder` and `fetchxml-tester` build and run queries but don't write to records. **This should be a new activity-bar tool.** It must not import from `fetchxml-builder` or `fetchxml-tester`. For query input, use the shared `CodeEditor` from `desktop/src/ui/shared/ui`, plus a view picker built on the existing views endpoint, as Bulk Workflow Execution does. Sending FetchXML from FetchXML Builder into this tool is out of scope for v1, because there is no cross-tool handoff contract.

**Tool:**
- id: `bulk-data-updater`
- title: `Bulk Data Updater`
- tooltip: `Set, clear, copy or change the status of a field on every record a FetchXML query or view returns`
- `allowMultipleInstances: true`, `showInActivityBar: true`

**Reuse:**
- `GET /api/metadata/entities` for the table list and primary id/name.
- `GET /api/metadata/entities/{logicalName}/attributes` for the column list (`isValidForUpdate`, `attributeType`, `optionSet`, `targets`, `format`). Needs one extra `state` field on status options (see the Set status findings).
- `GET /api/metadata/entities/{logicalName}/views` for system and personal views with `fetchxml`.
- `POST /api/fetch/execute` with `valueMode: "formatted"` for the paged preview grid, and for lookup record search (a FetchXML `like` on the target table's primary name column).
- Bulk Workflow Execution's sidecar job pattern (`api/Dyno/Dyno.Api/Tools/BulkWorkflowExecution/`): job store, runner, executor, faults and MaxBatchSize retry. Copy the pattern into a new folder. Move shared pieces into `api/Dyno/Dyno.Api/Services` only if both tools truly share them.
- Desktop: `useTabConnection`, `useToolStatus`, `useOpenInBrowser` (open a failed record), and the shared UI pieces `DataTable`, `CodeEditor`, `Combobox`, `Modal`, `ProgressBar`, `Alert`, `Checkbox`, `Input`.

**New sidecar group:** `api/Dyno/Dyno.Api/Tools/BulkDataUpdater/`, mapped in `Program.cs` under `/api/bulk-data-updater` with `DataverseContextFilter`.

| Method and path | Request | Response | Dataverse calls |
| --- | --- | --- | --- |
| `GET /capabilities?entity=` | entity logical name | `{ updateMultiple: bool, closeStateTables: string[] }` | `RetrieveMultiple(sdkmessage ⋈ sdkmessagefilter)` where `primaryobjecttypecode = entity` and `name = 'UpdateMultiple'` |
| `POST /count` | `{ fetchXml }` | `{ entity, count, warnings[] }` | Parse and validate (no aggregate, inject the primary id), then page ids at 5000 with the paging cookie. Warn on 50k with link-entity orders. |
| `POST /runs` | see below | `{ jobId }` | starts a background job |
| `GET /runs/{jobId}` | none | `{ status, total, processed, succeeded, skippedUnchanged, failed, failures: [{ id, message }], error? }` | none |
| `POST /runs/{jobId}/cancel` | none | the same run state | takes effect after the current batch or pause |

The `POST /runs` request body:

```
{ fetchXml,
  selection: { mode: "all" } | { mode: "ids", ids: string[] },
  changes: [ { column, action: "set" | "clear" | "copy" | "template",
               value?, sourceColumn?, template?, onlyIfChanged: bool } ],
  status?: { statecode, statuscode },
  options: { batchSize (1..1000, default 100), delaySeconds (0..3600),
             useUpdateMultiple: bool, stopOnFirstError: bool } }
```

`changes` and `status` are mutually exclusive in v1.

What the run does:
- **Ids mode:** `RetrieveMultiple` on a `QueryExpression` with `primaryid In (chunk)`, in chunks of 500, selecting only the needed columns.
- **All mode:** re-runs the FetchXML, rewritten to the primary id plus needed columns, paged at 5000. **It collects all ids before writing anything**, as Bulk Workflow Execution does, so that rows the update changes don't drop out of later pages.
- **Values:** each value is typed from `RetrieveEntityRequest(EntityFilters.Attributes)` in the sidecar. DateTime is handled per `DateTimeBehavior`, BigInt as `long`, Lookup as an `EntityReference` validated against `Targets`.
- **Sending:** `ExecuteMultiple` (ContinueOnError = `!stopOnFirstError`) of `UpdateRequest`s, or `UpdateMultipleRequest`, or a single `UpdateRequest` for a batch of one.
- **Status changes:** `Update` with `statecode` and `statuscode`. Status reason must belong to the chosen status (`StatusOptionMetadata.State`). Opportunity Won/Lost goes through `WinOpportunity`/`LoseOpportunity`, lead Qualified through `QualifyLead` with all create flags false, or these are blocked per the open question. Close-type states on `incident`, `quote` and `salesorder` are rejected before any write.
- Calls must use `noAuthRetry: true`, like `startRun` in Bulk Workflow Execution.

**Desktop folder:** `desktop/src/ui/tools/bulk-data-updater/`
- `tool.ts`: `defineTool` manifest
- `BulkDataUpdater.tsx`
- `bulk-data-updater-icon.svg`
- `api/bulkDataUpdaterApi.ts`, `api/queryKeys.ts`
- `model/types.ts`, `model/changes.ts` (pure validation: type compatibility for copy, the statecode-to-statuscode filter, batch size and delay limits)
- `components/` (query panel, preview grid with selection, change list editor, status picker, run view)
- `tests/`

Register the tool once in `desktop/src/ui/tools/registry.tsx`. Add a `publicCatalog.ts` entry with `unreleased: true`, then run `node scripts/sync-readme-tools.mjs`. Add the website page `website/src/content/tools/bulk-data-updater.md` with `xrmToolBoxEquivalent: Bulk Data Updater`.

**Agent tools note, for the later Agent tools section:** the existing MCP tools `records_query` and `records_write` (up to 100 updates) already cover small agent-driven updates. Whether to add a query-driven bulk update agent tool is for that section to decide.

### Recommended implementation

1. **Contracts.** Add the extra `state` field to status options in `MetadataEndpoints.GetOptions`, with a sidecar test. Define the `bulk-data-updater` DTOs (count, run request, run state) in the tool's sidecar folder and in `desktop/src/ui/tools/bulk-data-updater/model/types.ts`. Nothing goes into `shared/contracts`; only this tool uses them.
2. **Sidecar: query prep.** Write `BulkDataUpdaterFetchXml`, which:
   - parses the FetchXML safely (DTD prohibited);
   - rejects `aggregate`;
   - adds the primary id and the needed columns;
   - drops link-entity orders, or warns about them;
   - caps at `top` if present.

   Add `/count` and `/capabilities`, with unit tests on the FetchXML rewriting.
3. **Sidecar: value conversion.** Write `BulkDataUpdaterValues`, converting from a JSON value plus attribute metadata to an SDK value for every type in the Backend findings table. Add the copy-compatibility matrix and the `{column}` text template (text and memo targets only). Unit-test each type, including BigInt above `int.MaxValue`, DateOnly dates, and polymorphic lookups.
4. **Sidecar: run job.** Build the job store, runner and executor on the Bulk Workflow Execution pattern:
   - collect ids first;
   - pick up current values for "only if changed" and "copy";
   - build per-record `Entity` updates and skip ones with nothing to change;
   - send batches with the pause, cancel, MaxBatchSize shrink and service-protection stop;
   - record per-record faults.

   Add the set-status path, including the Win/Lose/Qualify messages or the block for close-type tables. Test the executor with a fake client.
5. **Desktop tool module.** Steps:
   - Use the tab connection to load the table, the view or pasted FetchXML, and a paged preview from `/api/fetch/execute`.
   - Allow row selection or "all matching" (with a count from `/count`).
   - Build the change list (set, clear, copy, template, only-if-changed) or choose Set Status.
   - Show a confirmation modal with the record count and a warning that plug-ins and workflows will run.
   - Start the run and poll it, with `useToolStatus` showing progress.
   - Show the run view with failures that can be opened in the browser, and "Run query again."
6. **Registry and catalog.** Make one `registry.tsx` entry, one `publicCatalog.ts` entry (`unreleased: true`), run the README sync, add the website page, and add a `CHANGELOG.md` entry under `## [Unreleased]`.
7. **Tests.** Desktop model tests (`model/changes.ts` validation, the status filter), API hook tests with fake responses, and sidecar unit tests from steps 2-4. Then run desktop lint, test and build, `dotnet test`, and the website `pnpm build`.

**Risks:**
- Writes are irreversible; there is no undo. The confirmation, the per-record failure list and the "re-run query" prompt are the safety net.
- `UpdateMultiple` fails a whole batch on standard tables.
- Plug-ins and flows will run on every record, which can trigger throttling (service-protection limits).
- Status changes for special tables are only partly handled by the source plugin.
- DateTime behavior needs Dataverse review.

**License constraint:** BDU is GPL-3.0. **Copy nothing**: no code, messages, layout, icons or tab structure. Credit "Bulk Data Updater by Jonas Rapp (github.com/rappen/BulkDataUpdater)" in the website page's XrmToolBox equivalent field only.

**Blockers and open questions:**
- **GPL-3.0 source:** the pipeline says to stop and ask. Recommended answer: go ahead with a clean-room build from this brief, copying no code. The user must confirm.
- **Special status changes (opportunity Won/Lost, lead Qualified):** support them in v1 with the dedicated messages, or block them, as for incident, quote and order, until a later step? Recommendation: block in v1.
- **"Update from another value":** v1 offers copy-from-column plus a `{column}` text template. Full XRM Tokens or PowerFx calculations are not planned.

### Dataverse review

Evidence: Microsoft's SDK message contracts and Dataverse docs as I know them (UpdateMultiple and the other bulk-operation messages, ExecuteMultiple, FetchXML paging, service protection limits, bypassing custom business logic, DateTime behavior), plus Dyno's own sidecar code (`Tools/Metadata/MetadataEndpoints.cs`, `Tools/BulkWorkflowExecution/BulkWorkflowRunExecutor.cs`, `Tools/Agent/Kernel/RetryPolicy.cs`). I did not run anything against a live environment. Items marked **unverified** need a test against a real org before the developer relies on them. The user's answers under `### Open questions` stand: special status messages are blocked in v1, there is no XRM Tokens or PowerFx, and the build is clean-room.

#### Messages, metadata, paging and batching

- **UpdateMultiple availability.** The `sdkmessage` ⋈ `sdkmessagefilter` check on `primaryobjecttypecode = <logical name>` and `name = 'UpdateMultiple'` is the method Microsoft documents. It is correct. `primaryobjecttypecode` is an EntityName column, so filter on the logical name string.
  - **UpdateMultiple is not available on-premises.** CreateMultiple and UpdateMultiple shipped online only. The query returns nothing on-premises, so the capability check already handles it. Do not hard-code a version gate.
  - **Standard tables:** the whole `UpdateMultiple` call is one transaction. One bad record rolls back the batch, and the fault does not reliably say which record failed. The brief has this right. **Elastic tables** (`EntityMetadata.TableType == "Elastic"`) are not transactional and can return partial success. v1 can treat them like standard tables, but the run state must not claim per-record outcomes for a failed `UpdateMultiple` batch. Report the batch failure with all its ids marked failed, unless the batch is resent one record at a time.
  - **Duplicate ids in `Targets` fail the whole call.** See de-duplication below.
  - Plug-ins registered on `Update` still run once per record inside `UpdateMultiple`, and auditing still records each record. `UpdateMultiple` saves round trips, not business logic.
  - Every `Targets` item must be the same table. A run always targets one table, so this holds.
- **ExecuteMultiple.**
  - At most 1000 requests per call online, so the brief's 1..1000 clamp is right. On-premises the limit is the deployment's `MaxBatchSize` setting (default 1000), and an oversized call faults with `ErrorDetails["MaxBatchSize"]` before any request runs. Reusing Bulk Workflow Execution's shrink-and-resend is correct.
  - It is **not transactional**. With `ContinueOnError = false`, the requests before the first fault are already committed, and the rest of the batch is not run. "Stop at first error" therefore leaves a partly applied batch. The run state must count the committed requests in that batch as succeeded, the faulted one as failed, and the remainder as not attempted. Do not mark the whole batch failed.
  - Use `ReturnResponses = false`. Faults still come back with `RequestIndex`, which maps to the record. Bulk Workflow Execution's executor already does this mapping.
  - `ExecuteMultiple` cannot be nested. `ExecuteTransaction` is not needed in v1.
  - A one-request batch gains nothing from `ExecuteMultiple`. Sending a plain `UpdateRequest` is fine, as the brief says.
- **Paging the id query (corrections and additions).**
  - Paging-cookie paging needs a stable order. After the rewrite, add `<order attribute="<primaryid>"/>` as the last order on the root entity. Dataverse adds one when there is no order, but do not depend on that.
  - The 50,000 cap: when a query orders on a link-entity column, Dataverse falls back to legacy page-number paging, which is capped at 50,000 rows. The run query needs only ids and root columns, so **remove link-entity `<order>` elements from the rewritten run query** instead of only warning. The preview may keep them. The plugin's "exactly 50,000" warning is then not needed for the run.
  - `top` cannot be combined with `page` or `count`, and `top` is at most 5000. If the user's query has `top`, run it as a single page and do not page.
  - **De-duplicate ids in the sidecar.** An inner `link-entity` across a one-to-many relationship returns the root row once per child. With `UpdateMultiple` a duplicate id fails the batch; with `ExecuteMultiple` the record is updated twice, and "only if changed" cannot catch it because both copies were read with the old value. Keep or add `distinct="true"` on the rewritten query (only root columns are selected, so distinct is safe), and also de-duplicate the collected ids.
  - Link-entities that only filter must stay in the rewritten query, but their `<attribute>` elements must go. Copy and template sources are on the same record only, so aliased link-entity columns are never needed.
  - `/count` by paging ids is right. Do not use an aggregate `count`: aggregate queries fail above 50,000 rows (`AggregateQueryRecordLimit`). `RetrieveTotalRecordCountRequest` counts the whole table and ignores filters, so it is not a substitute.
  - Collecting all ids and current values before any write is correct and needed. Otherwise a filter on a column the run changes would skip or repeat records across pages.
- **Ids mode.** A `QueryExpression` with `ConditionOperator.In` on the primary id, in chunks of 500, is fine over the SDK. But a picked record may no longer match the user's filter by the time the run starts. Re-running the user's FetchXML with an added `<condition attribute="<primaryid>" operator="in">` per chunk keeps the filter. Pick one approach in implementation and say which one the confirmation describes.

#### Metadata and value conversion

- **Dyno's attributes endpoint reports multi-select choice columns wrongly today.** `MultiSelectPicklistAttributeMetadata` has `AttributeType = Virtual` and `AttributeTypeName = MultiSelectPicklistType`, and it is not a `PicklistAttributeMetadata`, so `GetOptions` in `MetadataEndpoints.cs` returns `optionSet: null` for it. Image and file columns are also `Virtual`. The sidecar must switch on the metadata class or `AttributeTypeName`, not on `AttributeType`. Either add `attributeTypeName` and multi-select options to the attributes endpoint, or describe columns from the tool's own sidecar endpoint. This is a second contract change beside the `state` field.
- **Columns to exclude even when `IsValidForUpdate` is true:** `PartyList` (activity parties need an `EntityCollection` of `activityparty`), `Uniqueidentifier`, `EntityName`, `ManagedProperty`, `CalendarRules`, image and file columns, and `Virtual` columns other than multi-select. Calculated and rollup columns, and `_base` money columns, already return `IsValidForUpdate = false`.
- **Owner (`ownerid`).** Setting `ownerid` through `Update` performs an assign. It needs the Assign privilege on the table, cascades to related records per the relationship's cascade settings, and accepts only `systemuser` or `team`. Assign was left out of v1, so **exclude `ownerid`** (and `owninguser`, `owningteam`, `owningbusinessunit`, which are not updatable anyway).
- **Lookups.** Validate the picked record's logical name against `Targets`. Customer lookups take `account` or `contact`. Setting a lookup needs Append on the updated table and Append To on the target table.
- **DateTime (correction to the plugin's gap).** Convert per `DateTimeBehavior`:
  - `UserLocal`: Dataverse stores UTC. Send UTC (`DateTimeKind.Utc`). The renderer should send ISO 8601 with an offset, and the sidecar converts. A `UserLocal` column with the date-only format is still a UTC instant, and the date users see depends on their time zone.
  - `DateOnly`: send the date at midnight, with no time zone conversion. Accept `yyyy-MM-dd` only.
  - `TimeZoneIndependent`: send the value as given, with no conversion.
  - The supported range is 1753-01-01 to 9999-12-31. Reject values outside it in the sidecar.
  - Copying between DateTime columns with different behaviors changes meaning (for example `UserLocal` to `DateOnly`). Allow copy only between columns with the same behavior in v1.
- **Validate before sending,** so that errors stay per-record and do not fail a whole `UpdateMultiple` batch: string and memo `MaxLength` (this matters for templates), integer `MinValue` and `MaxValue`, decimal and money `Precision` and range, double range, option values that exist in the target column, and BigInt as `long`. The plugin's `int` parsing is wrong: `BigIntAttributeMetadata` is 64-bit.
- **Copy compatibility.** Choice to choice only when every source value exists in the target's options (sharing one global choice is the safe case). Lookup to lookup only when the source record's table is in the target's `Targets`. Text into a choice or number is a conversion, not a copy; leave it out of v1.
- **"Only if changed".** Compare typed values, as the brief says. Money compares the decimal; lookups compare id and logical name; multi-select compares the set, not the order; DateTime compares the stored UTC instant, or the date for `DateOnly`; text compares exactly. Query conditions on text are case-insensitive, but stored values are not, so a case-only change is a change. Null and empty string are both "no value" for text.
- **Status options.** Adding `state` from `StatusOptionMetadata.State` is right. Always send both `statecode` and `statuscode`; do not rely on Dataverse filling in one from the other.

#### Status changes

- **`Update` with `statecode` and `statuscode`** is Microsoft's recommended replacement for the deprecated `SetState`, and it works inside both `ExecuteMultiple` and `UpdateMultiple`. Correct.
- **Target states a plain update rejects:**
  - `opportunity` Won and Lost: `WinOpportunity`, `LoseOpportunity`.
  - `incident` Resolved: `CloseIncident`. Cancelled can be set with an update.
  - `quote` Won: `WinQuote`. Closed: `CloseQuote`. Moving an Active quote back to Draft needs `ReviseQuote`. Draft to Active can be set with an update.
  - `salesorder` Fulfilled: `FulfillSalesOrder`. Canceled: `CancelSalesOrder`.
  - `lead` Qualified: `QualifyLead`. Disqualified can be set with an update.
- Per the user's answer, block exactly these target states, and keep the other states on those tables available. Blocking whole tables would be broader than the user asked. Match on each state's option metadata (state value plus its label), not on hard-coded integers alone, and keep the list in one place in the sidecar.
- **Likely further cases (unverified):** `contract` (`CancelContract`, `RenewContract`, and its fixed state rules), `invoice` Paid and Canceled, `serviceappointment` and `appointment` scheduling states, and `knowledgearticle` publishing states. Do not block these in v1. Let the per-record fault show, and test against a live org before adding any to the list.
- **State transition rules.** When `EntityMetadata.EnforceStateTransitions` is true, `StatusOptionMetadata.TransitionData` lists the allowed transitions, and Dataverse rejects others per record. Showing the per-record error without pre-validating is acceptable for v1.
- **Updating fields on closed records** fails per record on tables that lock them (closed opportunities, resolved cases, fulfilled orders, won quotes). Treat it as a per-record fault, not a pre-check.

#### Throttling and failure modes

- **Service protection (online only).** Limits are per user and per web server: 6,000 requests and 20 minutes of combined execution time in a sliding 5-minute window, and 52 concurrent requests. The fault codes are `-2147015902` (requests), `-2147015903` (execution time) and `-2147015898` (concurrency), with `Retry-After` in `ErrorDetails` (HTTP 429 on the Web API).
  - **Correction to the brief's "service-protection stop".** A throttled request did not run, so waiting `Retry-After` and resending the same batch is safe, and it is Microsoft's guidance. A bulk update that triggers plug-ins is exactly what reaches the execution-time limit, so stopping on the first throttle would make large runs fail. Reuse the wait logic in `Tools/Agent/Kernel/RetryPolicy.cs`, let cancel interrupt the wait, and stop only after a bounded number of retries. Bulk Workflow Execution stops instead; do not copy that part.
  - **Unverified:** whether the `ServiceClient` Dyno creates already retries 429 faults itself (`MaxRetryCount`, `RetryPauseTime`). Do not stack two retry loops.
  - Run batches one at a time in v1, with no parallel requests. A default batch of 100 is reasonable.
- **Timeouts.** A batch whose plug-ins run long can exceed the server's 2-minute request limit or the client timeout. A timeout does not mean the work rolled back. Treat it as Bulk Workflow Execution treats an unknown failure: mark that batch "outcome unknown", stop, and offer to run the query again. Do not resend it automatically.
- **Other transport errors.** Any exception that is not a Dataverse fault with a known pre-execution cause (MaxBatchSize, service protection) leaves the batch's outcome unknown. Same handling.
- **Token lifetime.** `noAuthRetry: true` covers the desktop call that starts the run. The background job needs a valid token for its whole duration. **Unverified:** how the sidecar refreshes tokens during a multi-hour job. Check what the Bulk Workflow Execution job does before relying on it.
- **Per-record faults to expect:** missing privilege (including field-level security, below), a record deleted after ids were collected, a plug-in or business-rule error, a disallowed state transition, a closed-record lock, and a value the server rejects despite pre-validation. Duplicate detection does not run on SDK updates unless the request sets `SuppressDuplicateDetection = false`; Dyno should not set it.
- **Concurrent edits.** Values for "only if changed" and copy are read before writing, so an edit made between the read and the write can be overwritten. Optimistic concurrency (`ConcurrencyBehavior.IfRowVersionMatches` with `RowVersion`) exists but not every table supports it. Leave it out of v1 and add this to the Risks.

#### Privileges and connection

- The run uses the connected user. No impersonation (`CallerId`) and no second connection. `WhoAmI` is not needed for the run.
- Required: Read on the table, Write at a depth that covers each record, Append on the table and Append To on the target table when setting a lookup, and Read on `sdkmessage` and `sdkmessagefilter`, which every security role has.
- **Field-level security (missing from the brief).** A secured column needs an update grant in one of the user's field security profiles. `IsValidForUpdate` does not reflect this; attribute metadata only says `IsSecured`. The failure is per record. v1 can mark secured columns rather than pre-checking the user's profiles.
- **Bypass options (deferred, as the brief recommends):**
  - `BypassBusinessLogicExecution` (`CustomSync`, `CustomAsync`) and `BypassBusinessLogicExecutionStepIds` are online only and need the `prvBypassCustomBusinessLogic` privilege. Power Automate flows are **not** bypassed by them; that needs `SuppressCallbackRegistrationExpanderJob`.
  - `BypassCustomPluginExecution` is the older parameter. It works online and on-premises (9.0 and later) and needs `prvBypassCustomPlugins`. Microsoft now recommends `BypassBusinessLogicExecution` online.
  - The plugin gates them on "org version 9.2 or later". That is too loose for the step-ids option, which is much newer. When this is added, check the privilege and let the server reject; do not reuse a version gate.

#### Online versus on-premises

| Feature | Online | On-premises (9.x) |
| --- | --- | --- |
| `UpdateMultiple` | Where the table has the message filter | Not available; the capability query returns false |
| `ExecuteMultiple` size limit | 1000 | Deployment `MaxBatchSize`, default 1000; the fault carries the limit |
| Service protection faults with `Retry-After` | Yes | No |
| `BypassBusinessLogicExecution` | Yes, with privilege | No |
| `BypassCustomPluginExecution` | Yes | Yes |
| Elastic tables | Yes | No |

The sidecar should rely on capability checks and server faults, not on version numbers.

#### Solution and managed limits

- The tool writes data, not customizations, so solution layers do not apply to ordinary business tables.
- **Tables whose rows are solution components** (`savedquery`, `systemform`, `workflow`, `webresource`, `sdkmessageprocessingstep`, `pluginassembly`, `solution`, `solutioncomponent` and similar) are also records. Bulk updates to them change the unmanaged active layer, can break managed components, and fail per record where `IsCustomizable` is false. **Recommendation:** in v1, hide from the table picker tables whose rows carry `componentstate` (solution-aware), intersect tables (`IsIntersect`), and tables where `IsValidForAdvancedFind` is false. Virtual tables (`DataProviderId` set) may not support `ExecuteMultiple` or `UpdateMultiple`; the capability check covers `UpdateMultiple`, and per-record faults cover the rest.

#### Plugin claims that are wrong

- **"Form rules are not applied"** is only partly right. Business rules scoped to the table (Entity scope) run on the server for these updates. Only form-scoped business rules and form scripts don't run. Dyno's confirmation should say that form scripts don't run, and that table-scoped business rules, plug-ins, classic workflows and Power Automate flows do.
- **BigInt parsed as `int`:** wrong; use `long`.
- **DateTime via `DateTime.Parse` with no behavior handling:** wrong for `UserLocal` (local time stored as if it were UTC) and fragile for `DateOnly`. See the correction above.
- **String comparison for "only if changed":** lossy (culture-formatted numbers and dates, lookup names instead of ids), as the brief says.
- **Duplicate rows from one-to-many link-entities are sent as-is:** this fails `UpdateMultiple` batches and double-updates under `ExecuteMultiple`.
- **Stopping on service protection faults** (in Bulk Workflow Execution, which the brief reuses, not in BDU itself): the wrong reaction for this tool. Wait `Retry-After` and resend.

#### Plugin claims that remain unverified

- Which tables, beyond opportunity, incident, quote, salesorder and lead, reject a plain state update (contract, invoice, service activities, knowledge articles).
- Whether Dyno's `ServiceClient` already retries 429 faults on its own.
- How the sidecar keeps a token valid for a multi-hour background job.
- Whether `distinct="true"` with a primary-id order pages correctly on large tables. Test with a query that crosses at least two 5,000-row pages and one-to-many joins.
- The 50,000 legacy-paging cap matches Microsoft's paging docs, but the "exactly 50,000 returned" check is a heuristic. It becomes moot once the run query drops link-entity orders.

### UX

Written from `### What it does` and the answers under `### Open questions` only. The v1 scope is: get records from a view or FetchXML (pasted or opened from a file), show every page of them in a grid, pick some or all rows, then either change columns (Set, Clear, Copy from column, or a `{column}` text template for text and memo targets, each with an "only if changed" flag) or set status and status reason, with batch size, update mode, pause, stop-on-error and bypass options, a progress view that can be cancelled, a per-request log, and a final summary that offers to run the query again. Assign, Delete, Touch, sequence numbers, hand-off from FetchXML Builder, and special status messages are out.

**Opening the tool**

- Sidebar entry in `ActivityBar.tsx`, title `Bulk Data Updater`, tooltip `Update columns or set status on many records from a view or FetchXML query`.
- `showInActivityBar: true`, `allowMultipleInstances: true`. Each click on the sidebar entry opens another tab. Each tab keeps its own table, view, FetchXML, loaded records, row selection, change list, status choice, run options and run, and follows the selected environment. Two tabs can update two different record sets at the same time.
- No title-bar menu item. `File`, `Edit`, `View` and `Help` stay unchanged. Opening a FetchXML file is a button inside the tab, not a `File` menu entry, because the file belongs to one tab.

**Public listing**

- Title: `Bulk Data Updater`
- Description: `Load records from a view or FetchXML query, pick the ones you want, and set, clear or copy column values or change their status in batches you can pace and cancel.`
- Summary (48 characters or fewer): `Update columns or status on many records.`

**Layout**

The tab is a horizontal split built from `Group`, `Panel` and `Separator` from `react-resizable-panels`, as in `Layout.tsx`.

- Left panel, `Records` (default size 60, `minSize` 35). It is itself a vertical split (`orientation="vertical"`).
  - Top panel, `Query` (default size 35, `minSize` 20).
  - `Separator` named `Resize query and records`, `h-1 cursor-row-resize bg-raised hover:bg-accent active:bg-accent`.
  - Bottom panel, `Records grid` (`minSize` 30).
- `Separator` between left and right, named `Resize panes`, `w-1 cursor-col-resize bg-raised hover:bg-accent active:bg-accent`.
- Right panel, `Changes` (default size 40, `minSize` 25).

Panels use `bg-canvas`; each panel's header line uses `bg-surface border-b border-line`, with the panel name in `text-xs font-medium text-fg-muted`.

**Query panel**

- `Toolbar` with:
  - `Field` `Table`: `Combobox` of tables, label = display name, `description` = logical name. Placeholder `Select a table`.
  - `Field` `View`: `Combobox` of that table's views, `group` `System views` or `Personal views`. Placeholder `Select a view`. Disabled until a table is chosen.
  - `end`: `Button` variant `ghost`, `Open file` (lucide `FolderOpen`, size 14). It clicks a hidden tool-local `<input type="file" accept=".xml,.fetchxml,text/xml">` and puts the file text in the editor. `Button` variant `primary`, `Load records`.
- `CodeEditor` (XML, `flex-1`) holding the FetchXML. Choosing a view replaces the editor text with that view's FetchXML, without a prompt. Users can edit it or paste their own. Ctrl+Enter (`onSubmit`) runs `Load records`.
- Editing the text clears the view choice, so the view `Combobox` never claims a view the text no longer matches. Pasted FetchXML sets the `Table` `Combobox` to its root entity when that table exists.
- `Load records` is enabled when the editor is not empty and no run is active.

**Records grid**

- Header line: `{loaded} records` and, once any row is picked, `{selected} selected`. While pages load: `Spinner` and `Loading page {n}… {loaded} records`. A `Button` variant `ghost`, `Cancel`, stops loading and keeps the rows already read, with an `Alert` tone `warn`: `Loading was cancelled. Only {loaded} records are shown.`
- `DataTable`, `layout="fixed"`, parent `min-h-0 flex-1`. Columns:
  - A first narrow column whose header is a `Checkbox` labelled `Select all records`. It is checked when every row is picked, `indeterminate` when some are, and toggles all rows. Each row cell is a `Checkbox` labelled `Select {primary name}`.
  - One column per attribute in the FetchXML, header = column display name in the case Dataverse returns it (for example `Full Name`, `Created On`), cell = the formatted value. Linked-entity attributes show `{Linked table display name}: {Column display name}`. If the query has no attributes (all-attributes), the grid shows the primary name column plus any columns used in the change list.
  - Every data column sorts by a click on its header: first click ascending, second descending, ↑ or ↓ on the active header. Sorting never changes which rows are picked.
- A row click toggles that row's checkbox. Shift+click picks the range from the last clicked row. Double-click does nothing.
- Loading new records clears the pick and the previous run log, but keeps the change list when the table is the same. If the table changes, the change list and status choice are cleared, with a `useToast` `info`: `Changes were cleared because the table changed.`

**Changes panel**

`Tabs` with two tabs: `Update columns` and `Set status`. The active tab decides which action the run button performs. Each tab keeps its own state when the user switches between them.

*Update columns tab*

- A list of change rows, each a `bg-raised border border-line rounded` card:
  - `Combobox` `Column`: the table's columns that can be updated, label = display name, `description` = logical name. A column already used by another row is `disabled` in the list.
  - `Select` `Action`: `Set value`, `Clear`, `Copy from column`, `Text template`. `Text template` is only offered when the target is a single-line text or multi-line text column.
  - Value editor, chosen by action and column type:
    - `Set value`: text and memo use `Input` or `Textarea`; whole number, decimal, float and currency use `Input type="number"`; date only uses `Input type="date"`, date and time `Input type="datetime-local"`; yes/no uses `Select` with the two option labels; choice uses `Combobox` of the option labels; multi-select choice uses a list of `Checkbox` items; lookup uses `Combobox` of matching records by primary name, preceded by a `Select` of target tables when the lookup is polymorphic.
    - `Clear`: no editor. Muted text: `Sets the column to empty.`
    - `Copy from column`: `Combobox` of columns on the loaded records whose type can go into the target. Muted text: `Copies the value from the same record.`
    - `Text template`: `Input`, monospace, placeholder `{firstname} {lastname}`. Under it, muted text `Use {logicalname} to insert a column value from the same record.` An unknown name inside braces shows a `Field` error: `No column named {name} on this table.`
  - `Checkbox` `Only if changed`, with hint `Skip records that already hold this value.` Shown for every action; for `Copy from column` and `Text template` it compares against the value computed for that record.
  - `Button` variant `ghost`, size `sm`, lucide `X`, `aria-label` `Remove change`, `Tooltip` `Remove`.
- Below the list: `Button` variant `secondary`, `Add column`.
- Validation is inline per row through `Field` errors (missing column, missing value for a required-type editor, template errors). The run button stays disabled while any row has an error.

*Set status tab*

- `Field` `Status`: `Select` of the table's states.
- `Field` `Status reason`: `Select` of reasons for the chosen state only. Disabled until a status is chosen; changing status clears it.
- Blocked combinations: an opportunity's Won or Lost, a lead's Qualified, and the close states of incident, quote and salesorder. Choosing one shows `Alert` tone `warn`: `Dyno can't set this status in bulk yet. Use the record's own close or qualify action.` and the run button stays disabled. Nothing is sent.
- A table with no status column shows `EmptyState`: `This table has no status to set.`

*Run options* (below the tab content, in both tabs, under a muted `Run options` heading)

- `Field` `Batch size`, `Input type="number"`, 1 to 1000, default 100, clamped on blur.
- `Field` `Send as`, `Select`: `Execute Multiple` (default) and `Update Multiple`. `Update Multiple` is offered only on the `Update columns` tab; on `Set status`, the `Select` shows `Execute Multiple` and is disabled.
- `Field` `Pause between batches (seconds)`, `Input type="number"`, 0 to 300, default 0.
- `Checkbox` `Stop at the first error`, default off. Off means failed records are logged and the run goes on.
- `Checkbox` `Bypass synchronous custom logic`, `Checkbox` `Bypass asynchronous custom logic`, and `Field` `Bypass these plug-in steps` with a `Textarea` for step IDs, one per line, with hint `Step IDs (GUIDs). Requires the bypass privilege.` An entry that is not a GUID shows a `Field` error.
- Options are kept per tab of the tool, not saved between app sessions.

*Run button*

- Fixed at the bottom of the panel, `Button` variant `primary`: `Update {selected} records` or `Set status on {selected} records`. Disabled with reason text beside it in `text-xs text-fg-muted`: `Pick records in the grid.`, `Add a column change.`, `Fix the errors above.`, or `Choose a status reason.`

**Confirmation**

The run button opens a `Modal` titled `Update records` or `Set status`. It lists the environment name, table, number of picked records, each column change (`{Column}: Set to {value}`, `Clear`, `Copy from {Column}`, `Template {text}`, with `only if changed` when set) or the status and reason, and the run options. `Alert` tone `warn` lines appear when the pick is over 5,000 records (`This changes a large number of records.`) and when any bypass option is on (`Custom business logic will not run for these records.`). Buttons: `Cancel` (`secondary`) and `Update {n} records` or `Set status on {n} records` (`primary`). While the start request is in flight the modal is `busy`.

**Run view**

After the start succeeds, the `Changes` panel shows the run view in place of the tabs. The query panel, grid checkboxes and `Load records` are disabled until the run ends; the grid stays scrollable and sortable.

- Header: action, table, and the environment name the run started on.
- `ProgressBar` with `value` = processed and `max` = total, label `{processed} of {total} ({percent}%)`.
- Counts: `Updated {succeeded}`, `Skipped {skipped}` (only when an "only if changed" flag is set), `Failed {failed}`, `About {time} left`, `{seconds} s per record`. Time reads `1 h 4 min`, `3 min` or `under 1 min`, and `Estimating…` until the first batch finishes. Failed count uses `text-danger` when above zero.
- During a pause between batches, muted text `Pausing {n} s before the next batch.`
- `Button` variant `secondary`, `Cancel`. A click turns it into disabled `Cancelling after this batch…`. No confirmation.
- `Log` `DataTable` below, parent `min-h-0 flex-1`: columns `Record` (primary name, ID in `font-mono text-fg-muted`), `Result` (`Badge` tone `ok` `Updated`, `neutral` `Skipped`, `danger` `Failed`) and `Message`. Sortable by header click. A `Checkbox` `Show failed only` above it. `emptyMessage`: `Requests appear here as batches finish.`
- End states, same view, `Cancel` replaced by two buttons:
  - `completed`: `Alert` tone `ok` (no failures) or `warn` (some failed): `Finished. {succeeded} updated, {skipped} skipped, {failed} failed.`
  - `stopped on error`: `Alert` tone `danger`: `Stopped at the first error. {succeeded} updated, {failed} failed, {notRun} not run.`
  - `cancelled`: `Alert` tone `warn`: `Cancelled. {succeeded} updated, {failed} failed, {notRun} not run.`
  - `failed`: `Alert` tone `danger`: `The run failed: {message}`, with the counts reached.
  - Buttons: `Button` variant `primary`, `Run query again` (reloads the grid from the same FetchXML and returns to the changes tabs with the change list and options kept), and `Button` variant `secondary`, `Back to changes` (returns without reloading; the pick is kept).
- A `useToast` toast announces the end state, so a user in another tab sees it.
- Closing the tab during a run cancels that run after the current batch. Nothing keeps running unseen.

**Status bar (`useToolStatus`)**

- Idle with records: `{loaded} records, {selected} selected`.
- Loading: `Loading records… {loaded}`.
- Running: `Updating {processed}/{total}`.
- End: `Finished: {succeeded} updated, {failed} failed`, `Cancelled`, `Stopped on error`, or `Run failed`.

**Loading, empty, success and error states**

| Where | Loading | Empty | Error |
| --- | --- | --- | --- |
| No environment | | Whole tab `EmptyState`: `Connect to an environment to update records.` | |
| Tables and views | `Combobox` disabled with placeholder `Loading…` | No views: `View` `emptyMessage` `No views for this table. Paste FetchXML instead.` | `Alert` tone `danger` in the query panel with `Button` variant `secondary`, `Retry`. The editor stays usable |
| Records grid | `Spinner` with page progress, `Cancel` | Before loading: `EmptyState` `Choose a view or paste FetchXML, then select Load records.` Zero rows: `EmptyState` `The query returned no records.` | `Alert` tone `danger` with the server message (malformed FetchXML, aggregate query, unknown table) |
| Column metadata | `Spinner` in the `Changes` panel | No table yet: `EmptyState` `Load records to choose what to change.` | `Alert` tone `danger` with `Retry` |
| Start | Modal `busy` | | Modal stays open with `Alert` tone `danger`; the start button re-enables |
| Run polling | | | `Alert` tone `warn`: `Lost contact with the run. Retrying…`; polling continues and the run is not assumed failed |
| Success | | | `useToast` `success` with the end summary |

An environment change in a tab clears tables, views, records, pick and change list when no run is active. During a run, the run stays bound to the environment it started on and the header keeps that environment's name; the tab reloads for the new environment after `Back to changes` or `Run query again`.

**Colors**

Theme tokens only: panels `bg-canvas`, headers and the tab strip `bg-surface`, change cards `bg-raised`, borders `border-line`, body `text-fg`, hints `text-fg-muted`, picked rows `bg-accent-soft`, errors `text-danger` and `Alert` tones. No new token is needed.

**Shared controls to reuse**

`Alert`, `Badge`, `Button`, `Checkbox`, `CodeEditor`, `Combobox`, `DataTable`, `EmptyState`, `Field`, `Input`, `Select`, `Textarea`, `Modal`, `ProgressBar`, `Spinner`, `Tabs`, `Toolbar`, `Tooltip`, `useToast`, plus the `react-resizable-panels` split. The hidden file input is a tool-local element, not a new shared control.

**What not to build**

- No Assign, Delete, Touch, or import sequence numbers.
- No XRM Tokens, PowerFx, formulas, or any template outside `{column}` on text and memo targets.
- No special status messages: no Win or Lose opportunity, no Qualify lead, no close of incident, quote or salesorder. Those are blocked with the message above.
- No hand-off from FetchXML Builder or any other tool. Users paste FetchXML or open a file.
- No saved change lists, no saved run options between sessions, no export of the log, and no retry-failed-only action.
- No inline editing of values in the records grid.
- No reattaching to a run after its tab is closed.
- No WinForms layout: no ribbon of action buttons, no stacked group boxes, no separate attribute-list-plus-value-panel form, no message boxes for results, no plugin icons, help links, donate text or wording.

### Implementation notes and test evidence

Clean-room build from this brief. No code, text, icons or layout came from Bulk Data Updater.

**Files and endpoints added**

- Sidecar, `api/Dyno/Dyno.Api/Tools/BulkDataUpdater/`, mapped in `Program.cs` under `/api/bulk-data-updater` with `DataverseContextFilter`, and a job store, delay and hosted runner registered beside Bulk Workflow Execution's:
  - `GET /capabilities?entity=`: one `RetrieveEntityRequest` (Entity and Attributes) plus the `sdkmessage` ⋈ `sdkmessagefilter` query for `UpdateMultiple`. Returns the primary id and name, `updateMultiple`, a `blockedReason`, every readable column with its kind, limits, options, targets and date behavior, and the states with their status reasons and a `blocked` flag.
  - `POST /runs`: validates the whole request (table, ids, changes or status, options) before saving a job, and returns `{ jobId }`. The renderer sends it with `noAuthRetry: true`.
  - `GET /runs/{jobId}?after=n`: the run state, with log entries from `n` on, so polling does not resend the whole log.
  - `POST /runs/{jobId}/cancel`.
  - Files: `BulkDataUpdaterClient`, `Columns`, `Values`, `Status`, `Dtos`, `Faults`, `Service`, `Job` (job and in-memory store), `JobRunner`, `RunExecutor`, `Endpoints`.
- Desktop, `desktop/src/ui/tools/bulk-data-updater/`: `tool.ts` (`allowMultipleInstances: true`), `BulkDataUpdater.tsx`, an original icon, `api/`, `model/` (`types`, `fetchXml`, `records`, `changes`, `run`, `apiError`), `components/` (`QueryPanel`, `RecordsGrid`, `ChangesPanel`, `ChangeRow`, `LookupPicker`, `ConfirmModal`, `RunView`) and `tests/`.
- One entry each in `registry.tsx`, `publicCatalog.ts` (with `unreleased: true`; the README sync leaves the table unchanged) and `src/electron/communityTools/builtInToolIds.ts`, the Electron-side copy of the built-in ids that a test keeps equal to the registry.
- `website/src/content/tools/bulk-data-updater.md` and a `CHANGELOG.md` entry under `## [Unreleased]`.
- Shared change: `DataTable` takes an optional `selectedKeys` set, so picked rows show `bg-accent-soft`. Existing callers are unchanged.
- Reused: `/api/metadata/entities`, `/api/metadata/entities/{name}/views`, `/api/metadata/entities/{name}/attributes` (display names of linked tables' columns), and `/api/fetch/execute` with `valueMode: "formatted"` for the grid pages and the lookup search.

**Behavior taken from the brief**

- Records: the grid reads every page (250 rows a page, paging cookie, then page number when no cookie comes back). The renderer refuses aggregate queries and unknown tables, adds the primary id, aliases unaliased link-entities that have columns, sends a query with `top` once without paging, and keeps one row per record when a one-to-many join repeats it. Loading can be cancelled and keeps what was read.
- Selection: the run receives exactly the picked ids. Picking uses checkboxes, row click, Shift for a range in the grid's sort order, and a select-all header checkbox.
- Columns (Dataverse review): typed by metadata class, so multi-select choices have options and image, file and other virtual columns are excluded. Change targets need `IsValidForUpdate`, are not the primary id, `AttributeOf` columns, state or status, owner columns (`ownerid`, `owninguser`, `owningteam`, `owningbusinessunit`), party lists or other unsupported types. Secured columns show a note.
- Values (Dataverse review): converted in the sidecar from metadata. BigInt is `long`, sent as text from the renderer. DateOnly takes `yyyy-MM-dd` with no conversion, UserLocal takes an instant with an offset and is sent as UTC, TimeZoneIndependent is sent as given, and dates outside 1753 to 9999 are refused. Lookups are checked against `Targets`. Text length, integer and number ranges, decimal places and option values are checked per record before sending, so one bad value never fails a batch.
- Copy uses the review's matrix (text and memo, integer into bigint, same-type numbers, choices only when every source option exists in the target or they share a global choice, dates only with the same behavior, lookups only when the source targets fit). The `{column}` template fills only text and memo, uses Dataverse's formatted values (choice labels, lookup names), and fails a record whose result is too long.
- "Only if changed" compares typed values: money by amount, lookups by table and id, multi-select as a set, DateOnly by date, other dates by UTC instant, text exactly, and null equal to empty text. Records with nothing left to change are logged as skipped and not sent.
- Status: always sends `statecode` and `statuscode` with `Update`, and the reason must belong to the chosen status. Blocked target states, matched on state value or invariant name and kept in one list in `BulkDataUpdaterStatus`: opportunity Won and Lost, incident Resolved, quote Won and Closed, salesorder Fulfilled and Canceled, lead Qualified. Other states on those tables stay available. The UX alert shows and nothing is sent.
- Tables (Dataverse review): intersect tables, solution-aware tables (they have `componentstate`) and tables not valid for Advanced Find are refused, with the reason shown in the Changes panel. The shared table list still lists them, because `/api/metadata/entities` does not carry those flags.
- Sending: one record is a plain `UpdateRequest`. Larger batches use `ExecuteMultiple` (`ReturnResponses = false`, `ContinueOnError` off only for "Stop at the first error"), or `UpdateMultiple` when chosen and the table has the message filter. Faults map to records by `RequestIndex`. With stop at first error, requests before the fault count as updated, the faulted one as failed and the rest as not run. A failed `UpdateMultiple` batch marks every record in it failed. A `MaxBatchSize` fault shrinks the batch and resends.
- Throttling (Dataverse review correction): service-protection faults wait `Retry-After` through the existing `Tools/Agent/Kernel/RetryPolicy` and resend, up to 6 tries or 15 minutes of waiting, and Cancel cuts the wait short. Only after that does the run fail, with the batch counted as not run. Any other failure of a whole request (timeout, transport) marks that batch "outcome unknown" and ends the run.
- Pause between batches (0 to 300 s, as in the UX), cancel after the current batch, closing the tab cancels its run, a toast announces the end, and the status bar follows the UX texts. Failed records open in the browser through `useOpenInBrowser` and `buildDynamicsRecordUrl`.
- Confirmation lists environment, table, record count, each change and the run options, and says that plug-ins, classic workflows, flows and table business rules run while form scripts and form business rules do not (Dataverse review wording correction). It warns above 5,000 records.
- Per the user's answers: no bypass options, no special status messages, no XRM Tokens or PowerFx.

**Departures from the Dyno mapping, and why**

- No `/count` endpoint and no "all matching" selection mode. The UX loads every page into the grid and runs on the picked rows only, so the run body is `{ entity, ids, changes | status, options }` and the sidecar never re-runs the user's query. Reading current values uses a `QueryExpression` with `In` on the primary id in chunks of 500, so the confirmation's "picked records" is exactly what is written.
- No `state` field added to `/api/metadata/entities/{name}/attributes`. The Dataverse review allowed describing columns from the tool's own endpoint instead, which was needed anyway for multi-select options, so `/capabilities` returns states with their reasons and the shared metadata contract is unchanged.
- The brief has no `### Agent tools` section, so no MCP tools were added.
- Current values are read per batch, right before that batch is written, rather than all at once before the first write. Ids are fixed by the pick, so no record can drop out or repeat. A record edited between the read and the write can still be overwritten (the concurrency risk the review noted).

**Commands run and their results**

- `api/Dyno`: `dotnet test Dyno.sln`: passed. Dyno.Api.Tests 1065 passed (65 of them new, in `Tools/BulkDataUpdater/`), Dyno.McpConnector.Tests 23 passed.
- `desktop`: `npm run lint`: passed with no warnings. `npm run build`: passed (only Vite's existing chunk-size notice).
- `desktop`: `npm run check` (typecheck, lint with `--max-warnings 0`, `npm test`, renderer build, Playwright smoke): **passed**. 159 test files, 1462 tests, 5 of 5 smoke tests.
- `desktop`: the last standalone `npm test`: 1461 passed, 1 failed. The failure was `test/electron/mainConnectionRestore.test.ts` › "restores the persisted active connection for renderer tools", which hit its 5 s default timeout under full-suite load. It does not touch this tool. It passes alone on this branch and on a clean `main`, and passed inside the `npm run check` run above. Earlier runs also needed three fixes caused by the new tool: the built-in id lists in `test/toolRegistry.test.ts` and `src/electron/communityTools/builtInToolIds.ts`, and the command-palette test in `test/renderer/shellShortcuts.test.tsx`, which needs one more ArrowDown because Bulk Data Updater also matches "fetchxml". The new renderer test file has a 60 s timeout for slow full runs on Windows.
- `website`: `pnpm install --frozen-lockfile` and `pnpm build`: passed, 18 pages. The tool page is not routed yet because the catalog entry is `unreleased`.
- New tests: sidecar column typing, value conversion (BigInt above `int.MaxValue`, DateOnly, UserLocal to UTC, TimeZoneIndependent, date range, lookup targets, limits), copy matrix, templates, typed comparison, blocked states, request validation, and the executor (ExecuteMultiple batches, per-record faults, stop at first error, UpdateMultiple batch failure, only-if-changed reads and skips, template length, status columns, MaxBatchSize shrink, throttle wait and resend, unknown outcome, cancel, pause, log offset). Desktop: model tests in node, FetchXML preparation in jsdom, and the tool flow with MSW (empty environment, paging and de-duplication, aggregate refusal, column change to confirmation to run log and end summary, status with blocked state, start error, cancel).

**Checks not run, and unverified points**

- Nothing ran against a live Dataverse environment. All sidecar tests use a fake organization client and all desktop tests use MSW.
- Still unverified, as the Dataverse review said: whether `ServiceClient` also retries 429 faults on its own (a run could wait twice as long before failing, but never resends a request that ran); how the token held by a multi-hour job is refreshed (this tool keeps the connection context the run started with, like Bulk Workflow Execution); and the further tables that reject plain state updates (contract, invoice, service activities, knowledge articles), which are not blocked and fail per record.

### Open questions

Answered by the user on 2026-12-09:

- **GPL-3.0 source:** go ahead with a clean-room build from this brief. Copy no code, text, icons or layout from Bulk Data Updater.
- **Special status changes (opportunity Won/Lost, lead Qualified):** block them in v1 with a clear message, the same as close-type states on incident, quote and salesorder. Send nothing for those.
- **"Update from another value":** v1 offers copy-from-column plus a `{column}` text template for text and memo targets. No XRM Tokens or PowerFx.
- **Bypass options (pipeline reconciliation, not a new user question):** the UX section lists bypass checkboxes and a step-ID field, but the research recommendation and the Dataverse review defer them. v1 ships **without** any bypass option. Drop the bypass controls and the bypass confirmation warning from the UX for v1.
