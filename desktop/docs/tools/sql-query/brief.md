# SQL 4 CDS

Status: research only. Nothing here is implemented.

**Recommendation.** Add a new tool, `sql-4-cds`. Host the published `MarkMpn.Sql4Cds.Engine` NuGet package (pinned to 10.6.2) inside the existing sidecar, behind a small Dyno adapter that supplies the connection and enforces safety. Ship a read-only v1, then add INSERT, UPDATE and DELETE behind explicit confirmation. Start with a short spike, because the engine cannot run in the sidecar until one global setting changes.

Evidence levels:
- **Source**: read in the plugin or Dyno source.
- **Tested**: checked with a small scratch program or publish.
- **Unverified**: not proven. The engine itself has not been run in Dyno, against live Dataverse or on-premises.

Engine references are to `MarkMpn.Sql4Cds.Engine/` in https://github.com/MarkMpn/Sql4Cds. They use commit `f3289f1107c1650fb336f800dc9038a57a861ba7` (21 Dec 2026) unless marked "v10.6.2" (tag commit `25572e8775a47fcf226915edd3341758c5cccb5b`).

### Match

| | |
|---|---|
| Plugin | SQL 4 CDS |
| Author | Mark Carrington (MarkMpn), supported by Data8 |
| Catalog | https://www.xrmtoolbox.com/plugins/MarkMpn.SQL4CDS/ (10.6.1 listed, about 452,000 downloads, rating 5 from 59 ratings) |
| NuGet ids | `MarkMpn.SQL4CDS` (plugin), `MarkMpn.Sql4Cds.Engine` (reusable engine) |
| Source | https://github.com/MarkMpn/Sql4Cds, active, not archived |
| License | MIT, "Copyright (c) 2020 Mark Carrington" (repo `LICENSE`) |

**Confidence: high.** The repository, NuGet project URL and catalog author agree. The catalog says "Open source: False", but the public repository carries an MIT license.

Also considered, all in the same repository:
- `MarkMpn.Sql4Cds.LanguageServer`: MIT dotnet tool, and the best reference for hosting the engine without WinForms.
- `MarkMpn.Sql4Cds.PPTB`: React and Monaco client.
- `MarkMpn.Sql4Cds.Engine.FetchXml`: source-only FetchXML-to-SQL package. Not needed, because the engine includes the conversion.

#### License and attribution

No GPL or other strong copyleft license was found in the dependency tree.

| Component | License | What redistribution needs |
|---|---|---|
| SQL 4 CDS engine | MIT | Copyright line and full MIT text |
| `Microsoft.SqlServer.TransactSql.ScriptDom` 170.64.0 | MIT | Notice |
| `CsvHelper` 33.1.0 | MS-PL or Apache-2.0 | Choose Apache-2.0 and include its text |
| `XPath2` 1.1.3 | MS-PL | Keep notices and include the license text |
| `XPath2.Extensions` 1.1.3 | MIT | Notice |
| `Newtonsoft.Json` 13.0.1 | MIT | Notice |
| `System.Data.SqlClient` 4.8.6 | MIT | License and its `THIRD-PARTY-NOTICES.TXT` |
| `runtime.win-x64.runtime.native.System.Data.SqlClient.sni` 4.4.0 | Microsoft .NET Library license, not MIT | Follow and include that license |
| `Microsoft.PowerPlatform.Dataverse.Client` | Microsoft proprietary | Already shipped by Dyno |

- The engine package has **no license expression, license URL or license file**. The MIT grant comes from the repository `LICENSE`.
- Application Insights was an engine dependency through 10.6.0. It is gone from 10.6.1.
- Some files under `LanguageServer`, `Export` and `Engine` come from Microsoft's `sqltoolsservice` (MIT, Microsoft copyright). Copying any of them also requires Microsoft's notice.
- Dyno has no third-party notices file today. Add one and ship it with the installer. Required content:
  - `SQL 4 CDS engine, Copyright (c) 2020 Mark Carrington`, followed by the full MIT text
  - the notices in the table above
- Beyond the legal minimum, credit the author and link the repository in the tool, the website page, the README and the changelog.
- MIT does not grant trademark or branding rights. Do not copy the plugin icon or its text. Whether "SQL 4 CDS" is a registered trademark is unverified.

### What it does

- Runs T-SQL against Dataverse by translating it to FetchXML and SDK messages, completing in memory what Dataverse cannot do.
- SELECT with joins, CTEs, subqueries, aggregates, window functions, variables, control flow and temporary tables.
- Queries metadata as tables.
- INSERT, UPDATE and DELETE, with row-count warnings and batching.
- Calls Dataverse messages through `EXEC` or as table-valued functions.
- Joins data from several environments in one query.
- Converts SQL to FetchXML and FetchXML to SQL.
- Shows estimated and actual execution plans.
- Offers autocomplete for tables, columns, joins and functions.
- Returns several result sets with messages and line-numbered errors.

Not supported by the engine: MERGE, OUTPUT, PIVOT, transactions, SELECT INTO, permanent CREATE TABLE, and INSERT without a column list.

### Backend findings

#### Package and compatibility

| Item | Finding |
|---|---|
| Latest version | 10.6.2, published 12 Dec 2026 (10.6.1 on 9 Dec, 10.6.0 on 19 Nov) |
| Targets | `net462` and `net8.0`. The repo already targets `net10.0`, but that is not published |
| Use from .NET 10 | The `net8.0` build restores and publishes in a `net10.0` project (tested) |
| Dataverse client | Engine needs >= 1.2.27; Dyno has 1.2.10 |
| Size | About 3.7 MB more in a compressed, self-contained, single-file `win-x64` exe: 54.56 MB to 58.26 MB (tested) |
| Vulnerabilities | None reported by `dotnet list package --vulnerable` |
| Windows-only | No. `System.Data.SqlClient` has Unix support but is Microsoft's legacy driver |
| Trimming and AOT | Unsafe. The engine uses reflection and compiled expressions. Dyno already forbids trimming |
| Single file | Publishing works and the engine does not use `Assembly.Location`. Running queries from that exe is **unverified** |

**Version conflict (tested).** Keeping 1.2.10 fails restore with `NU1605`. Bump the client to 1.2.27 in both places:
- `api/Dyno/Dyno.Api/Dyno.Api.csproj:24`
- `api/Dyno/ThirdParty/Data8.PowerPlatform.Dataverse.Client/Data8.PowerPlatform.Dataverse.Client.csproj:15`

The bump also moves `Microsoft.Identity.Client` from 4.66.1 to 4.84.2 and `Microsoft.IdentityModel.Abstractions` from 6.35.0 to 8.14.0. The on-premises client uses WS-Trust 6.8.0, so on-premises sign-in needs a regression test.

**Blocker: invariant globalization.**
- `api/Dyno/Dyno.Api/Dyno.Api.csproj:9` sets `InvariantGlobalization` to `true`.
- The engine's `ExecutionPlan/SqlTypeConverter.cs:93` loads the `ar-JO` culture in a static constructor, and its string types use locale 1033.
- In a .NET 10 test program, those culture calls throw `CultureNotFoundException` in invariant mode and work when it is off. Queries should therefore fail as soon as that type loads.
- Allowing unknown cultures with `PredefinedCulturesOnly=false` is not a fix. It avoids the exception, but accent-insensitive comparison returns wrong results.
- Fix: turn invariant mode off and set the default thread cultures to `CultureInfo.InvariantCulture` at startup, to keep current formatting. This affects the whole sidecar.
- Linux builds would then need ICU libraries.

**API stability.** The unreleased source changes `IAttributeMetadataCache` in a breaking way. Pin exactly `[10.6.2]`, use the built-in `AttributeMetadataCache`, and do not implement that interface.

#### Public API

The entry point is an ADO.NET provider in `Ado/`.

- `Sql4CdsConnection` accepts one or more `IOrganizationService` instances, or named `DataSource` objects for several environments.
- `Sql4CdsCommand` provides parameters, `CommandTimeout`, `Cancel()`, `Prepare()`, `GeneratePlan(bool)` and the usual execute methods.
- The reader returns each result set through `NextResult()`. Errors carry number, class, state and line number.
- `FetchXml2Sql.Convert`, `Autocomplete`, `QueryFormatter` and `ExecutionPlanSerializer` are public.

| Option | Engine default | Dyno setting |
|---|---|---|
| `UseTDSEndpoint` | true | false |
| `BlockUpdateWithoutWhere`, `BlockDeleteWithoutWhere` | **false** | true |
| `UseBulkDelete` | false | false |
| `BypassCustomPlugins` | false | false |
| `BatchSize` | 100 | 100, relevant to writes only |
| `MaxDegreeOfParallelism` | 10 | 1 at first |
| `UseLocalTimeZone` | false | false (UTC), shown in the UI |
| `CommandTimeout` | 30 seconds | 0, with Dyno owning cancellation and limits |

- **Limits.** There is no maximum-row or page-size property. Page size is only a query hint (`FETCHXML_PAGE_SIZE_n`).
- **Events.** `PreInsert`, `PreUpdate`, `PreDelete` and `PreRetrieve` can cancel. `Progress`, `InfoMessage` and `StatementCompleted` report status.
- **Async.** No real async execution path was found. Run commands on a worker thread.
- **Threads.** Session state and temporary tables belong to one connection. Use one connection per run. Events can arrive from worker threads.
- **Plans.** `GeneratePlan(false)` produces an estimated plan without running the query. Nodes that produce FetchXML expose `IFetchXmlExecutionPlanNode.FetchXmlString`. Concrete node classes are internal.

#### Connection requirements

- Most of the engine needs only `IOrganizationService`. Some features check for `ServiceClient` or the public `IServiceClient` interface (`IServiceClient.cs:21-62`), which covers version, name, URL, caller id, parallelism and `Clone()`.
- A custom adapter implementing both interfaces is an established pattern. The repo has one in `LanguageServer/Pptb/PptbOrganizationService.cs:25`.
- Plain on-premises services work through SDK calls, but cannot be cloned, so writes run one thread at a time (source; not tested on 9.1).
- The engine changes behavior by server version (`DataSource.cs:33-93`). On-premises 9.1 can push less work to the server, so more joins and filters run in sidecar memory.
- Do not share a `ServiceClient` with other requests. The engine temporarily sets `MaxRetryCount` to 0 (`DataSource.cs:218-257`), and timeout handling changes a **static** connection timeout (`DataSource.cs:309-353`). An adapter that is not a `ServiceClient` must handle both itself.

**TDS endpoint: not available in Dyno with the stock engine.**
- `DataSource.AccessTokenProvider` has no setter (`DataSource.cs:166`), so Dyno cannot supply a token.
- Dyno uses external token management, for which `ServiceClient` exposes no current token. That was read in Microsoft's current source, not in the 1.2.27 binary.
- `TDSEndpoint.CanUseTDSEndpoint` (`TDSEndpoint.cs:244-276`) should then return false. It would need an upstream change. TDS is not available on-premises.

#### Dataverse operations

| Purpose | Messages |
|---|---|
| Read rows | `RetrieveMultiple` with `FetchExpression` and paging cookies; `Retrieve` |
| Metadata | `RetrieveEntity` (attributes and relationships), `RetrieveMetadataChanges`, `RetrieveAllOptionSets` |
| Planning | `RetrieveTotalRecordCount`, `RetrieveVersion`, `WhoAmI`, `FetchXmlToQueryExpression` |
| Writes | `Create`, `Update`, `Delete`, `UpdateMultiple`, `ExecuteMultiple`, `ExecuteTransaction` |
| Special writes | `Assign`, `SetState`, `Associate`, `Disassociate`, list and solution membership, access grants, sales and case closing messages |
| Bulk | `BulkDelete` |
| User-called | Any message in `sdkmessage`, through `EXEC` or a table-valued function |

**Metadata cost.**
- Tables load lazily, one `RetrieveEntityRequest` each with all attributes and relationships (v10.6.2 `AttributeMetadataCache.cs:86-119`).
- Failures, including temporary ones, are cached for the life of the cache (`:108-117`). Discard the cache after authentication, network or cancellation failures.
- The first message call or message autocomplete loads the message definitions for the environment.

**Privileges.** Queries run as the signed-in user. They need read access to each table and to metadata; writes need the matching table privileges. `EXECUTE AS` impersonates through `CallerId`, which needs the act-on-behalf privilege.

#### Safety findings

1. **Writes are not transactional.** Batches can partly succeed. An error or cancel does not undo completed rows.
2. **Source rows are loaded in full before a write.** INSERT, UPDATE and DELETE collect every matching row, raise the confirmation event with the exact count, then write (v10.6.2: `DeleteNode.cs:122`, `UpdateNode.cs:168`, `InsertNode.cs:142`). This suits a confirmation step but can use a lot of memory.
3. **The WHERE check is weak.** It only tests that a WHERE clause exists (v10.6.2 `ExecutionPlanBuilder.cs:1819, 2222`). `WHERE 1=1` passes.
4. **Messages bypass write confirmation.** `EXEC SomeMessage` and `SELECT * FROM SomeMessage(...)` raise only `PreRetrieve(0)` (v10.6.2 `ExecuteMessageNode.cs:317`). An innocent-looking SELECT can change or delete data.
5. **Static checks alone are not enough.** `sp_executesql` compiles SQL at run time (`ExecutionPlanBuilder.cs:966`).
6. **SQL can reach local files.** `OPENROWSET(BULK ...)` reads local files, and its error-file option writes them (`OpenRowsetBulkNode.cs:327, 346`).
7. **Query hints can override host settings**, including batch size, parallelism, continue-on-error and custom plug-in bypass.
8. **Cancelling `PreRetrieve` silently cuts the data.** Paging stops without an error (v10.6.2 `FetchXmlScan.cs:402`), so joins and totals can be wrong. Throw an error when a scan limit is reached.
9. **Cancel does not abort the request in flight** (`DataSource.cs:285-296`). A write already sent may still complete.

#### Telemetry

- The published 10.6.2 engine has no Application Insights code (binary string scan). It raises a local `Telemetry` event only. Require at least 10.6.1 and do not subscribe.
- The **language server** sends telemetry to the author's Application Insights resource, and it is on by default.

#### Keep and leave behind

- **Keep:** the engine, confirmation by exact count, throttling handling, line-numbered errors, and FetchXML extraction from plans.
- **Leave behind:** WinForms UI, icons, XrmToolBox settings, telemetry, the TDS toggle and the plug-in bypass default.

### Dyno mapping

- **Tool id:** `sql-4-cds`
- **Title:** SQL 4 CDS (subject to Open question 2)
- **Tooltip:** Query Dataverse with SQL
- **Type:** new activity-bar tool with `allowMultipleInstances: true`
- **Folder:** `desktop/src/ui/tools/sql-4-cds/` with `tool.ts`, `api/`, `model/`, `components/`, `tests/`

#### Integration options

| Option | Benefits | Costs | Verdict |
|---|---|---|---|
| **A. Engine NuGet in the sidecar** | Reuses Dyno sign-in, on-premises client, error handling and job pattern; adds about 3.7 MB | Sidecar-wide culture and client changes; heavy queries share sidecar memory | **Recommended** |
| B. Separate engine process | Isolates memory, culture and dependency versions | Second self-contained exe (tens of MB), process lifecycle, token hand-off | Fallback if the spike fails |
| C. Port or reimplement | Full control | Execution-plan code alone is about 37,500 lines; loses upstream fixes | Reject |
| D. Ship the language server | Ready-made query and completion protocol | Own sign-in model, telemetry on by default, stdio protocol, extra packaging | Reject as a component; use as reference |

Use the NuGet package instead of vendoring source. Updates stay simple and the license boundary stays clear.

#### Fit with connections

- `api/Dyno/Dyno.Api/Services/DataverseClientFactory.cs` returns `IOrganizationServiceAsync2`: a `ServiceClient` online, and the vendored Data8 `OnPremiseClient` on-premises.
- Add `SqlOrganizationService : IOrganizationService, IServiceClient` around that result. It should:
  - block every message that is not on the allow-list
  - use the run's current token for each call
  - pass cancellation through
  - create a new Dyno client in `Clone()`; report no parallelism on-premises
  - reject caller impersonation
  - own retries and timeouts, so the engine and client do not both retry
- **Token expiry is a real gap.** The factory gives the online client a fixed token. The renderer refreshes tokens within five minutes of expiry (`desktop/src/ui/shared/api/client.ts`), but a running sidecar job keeps its old one. Each status poll carries a current token, so let it update the token held by the run. The poll must match the run's original connection and user.
- The metadata cache outlives a run, so it also needs a service that uses the current token. Key it by environment and signed-in user, as `Tools/Agent/AgentConnectionKey.cs` does.

#### Reuse

| Need | Existing piece |
|---|---|
| Long-running work | `Tools/BulkDataUpdater/BulkDataUpdaterJob.cs`, `BulkDataUpdaterJobRunner.cs`, `BulkDataUpdaterEndpoints.cs`: start, poll, cancel |
| Errors | `DataverseErrorFormatter.cs` |
| Editor | `desktop/src/ui/shared/ui/CodeEditor.tsx` (CodeMirror 6, XML only today) |
| Grid | `DataTable` (virtualizes rows, not columns) |
| Layout and status | `ToolSurface`, `Toolbar`, `Tabs`, `Alert`, `useToolStatus` |
| Connection | `useTabConnection`, no connection field in the tool |
| Open a record | `useOpenInBrowser` and `buildDynamicsRecordUrl` |

Gaps to fill:
- The shared editor needs a SQL language option (`@codemirror/lang-sql`), selection access and completion.
- SQL allows duplicate and unnamed columns, so grid columns need index-based keys.
- There is no shared CSV export. FetchXML Tester has only a private `downloadTextFile` helper.
- Existing job stores never evict. SQL results need a size cap, explicit deletion and expiry.

#### Proposed endpoints

Under `api/Dyno/Dyno.Api/Tools/Sql4Cds/`, mapped at `/api/sql-4-cds` with `DataverseContextFilter`. Every `/queries/{id}` route must check that the caller's connection owns the run.

| Method and path | Request and response | Behind it |
|---|---|---|
| `POST /queries` | `{ sql, maxRows }` to `{ queryId }` | Static check, then `Sql4CdsCommand.ExecuteReader` in a job; Dataverse `RetrieveMultiple` and metadata reads |
| `GET /queries/{id}?set=&after=&take=` | `{ status, progress, messages[], resultSets[{ columns, rows, rowCount, truncated }], error { message, line } }` | Job state only |
| `POST /queries/{id}/cancel` | Current status | `Sql4CdsCommand.Cancel()` and the run's cancellation token |
| `GET /queries/{id}/results/{set}.csv` | CSV of the retained rows | Job state only |
| `DELETE /queries/{id}` | 204 | Cancels and frees the results |
| `POST /convert/sql-to-fetchxml` | `{ sql }` to `{ queries[], complete, warning }` | `GeneratePlan(false)` and `FetchXmlString`; metadata reads |
| `POST /convert/fetchxml-to-sql` | `{ fetchXml }` to `{ sql, warnings[] }` | `FetchXml2Sql.Convert`; metadata reads |
| `POST /complete` | `{ sql, position }` to `{ items[] }` | `Autocomplete.GetSuggestions`; metadata reads |
| `POST /metadata/refresh` | 204 | Clears this connection's cache |
| `POST /queries/{id}/confirm` (phase 2) | `{ confirmationId, allow }` | Answers the paused `PreInsert`, `PreUpdate` or `PreDelete` event |

SQL-to-FetchXML must say when the FetchXML covers only part of the query, because the engine completes the rest in memory.

#### Safety design

Two independent layers for v1:

1. **Before running:** parse with ScriptDom and allow only known statements: SELECT, variables, control flow, PRINT, and writes to `#temp` tables. Reject `EXEC`, message functions, `OPENROWSET`, `EXECUTE AS`, writes to Dataverse tables, and hints that override Dyno settings.
2. **While running:** the adapter allows only these messages and denies everything else: `RetrieveMultiple`, `Retrieve`, `RetrieveEntity`, `RetrieveMetadataChanges`, `RetrieveAllOptionSets`, `RetrieveTotalRecordCount`, `RetrieveVersion`, `WhoAmI` and `FetchXmlToQueryExpression`. The spike may show that a few more reads are needed.

The second layer still blocks a write if SQL gets past the first. It does not cover `OPENROWSET`, which never calls Dataverse. Rejecting all dynamic SQL in v1 closes that path.

Dyno's agent approval gate covers MCP and community tools only. Built-in desktop tools need their own confirmation, as Bulk Data Updater has.

#### Overlap

| Existing tool | Relationship |
|---|---|
| FetchXML Builder | Visual builder; no SQL |
| FetchXML Tester | Runs raw FetchXML; natural partner for conversion |
| Bulk Data Updater | Guided mass update; stays the safer route for simple updates |
| Attribute Explorer | Browses metadata; SQL can query it |

None covers SQL, so this is a new tool. In v1, convert and copy inside SQL 4 CDS. Opening a query directly in another tool needs a new launch field, because `ToolLaunch` (`desktop/src/ui/shell/tabs/types.ts:4-7`) carries only a table and view.

#### Scope

**v1, read-only**
- SELECT features listed above, metadata queries, and several result sets
- Run all or the selection, cancel, progress, and line-numbered errors
- Row cap with a clear "stopped at N rows" notice; suggested default 5,000
- A separate scan limit that fails with an error
- Copy, CSV export and open record
- SQL and FetchXML conversion both ways
- Table and column autocomplete
- Visible credit to Mark Carrington

**Phase 2, data changes** (built, see [Data changes](#data-changes))
- INSERT, UPDATE and DELETE after the user turns on changes for that tab
- One confirmation per execution with the exact count, table and environment, and a stronger step on production
- WHERE required; plug-in bypass and bulk delete unavailable
- Clear reporting of partial completion

**Later**
- Execution plan view and saved queries
- Open in FetchXML Tester, and the reverse
- Cross-environment queries
- A read-only MCP tool such as `records_query_sql`, using the same two safety layers. Agent writes stay in `records_write` and `records_delete`
- `EXEC` messages, classified with Dyno's existing message effects
- TDS, if upstream adds a token hook

### Recommended implementation

1. **Spike on a throwaway branch.** Turn off invariant globalization, set the default cultures, bump the Dataverse client in both projects and add engine `[10.6.2]`. Continue with option A only if all of these pass:
   - existing sidecar tests
   - a SELECT, a join and an aggregate from the published single-file exe
   - the same queries online and on an on-premises 9.1 test environment
   - on-premises sign-in after the identity library changes
   - startup time and memory with a large result

   If the shared changes cause regressions, use option B.
2. **Ship the dependency change alone.** Include culture regression tests, the third-party notices file and its installer packaging.
3. **Contracts and API.** Add the adapter, both safety layers, result limits, the job, endpoints and CSV. Unit-test with a fake organization service, including `sp_executesql`, `SELECT * FROM Message()`, `OPENROWSET`, blocked hints, token refresh, cancel and eviction.
4. **Shared editor.** Add SQL support without changing XML behavior for the existing tools.
5. **Tool module.** Add editor, results, messages, FetchXML view and credit line.
6. **Registration.** Add one entry in `desktop/src/ui/tools/registry.tsx`, one in `publicCatalog.ts` marked `unreleased: true`, and `website/src/content/tools/sql-4-cds.md`. Run `node scripts/sync-readme-tools.mjs` and update `CHANGELOG.md`.
7. **Tests and live check.** Keep automated tests on fakes. Then verify in the dev sandbox named in `docs/live-verification.md`.
8. **Phase 2 as a separate change.** Test partial failures, cancel during a write, and token expiry while a confirmation is open.

#### Risks

| Risk | Handling |
|---|---|
| Culture change affects every sidecar tool | Release separately; keep invariant default cultures; regression-test |
| Identity library jump breaks on-premises sign-in | Include it in the spike |
| Large sorts, joins or aggregates exhaust memory | Row and scan limits, one active run per tab, eviction. A row cap alone does not limit in-memory joins |
| Heavy use of Dataverse API limits | Parallelism of 1 at first; show progress and throttling waits |
| Writes disguised as reads | Two safety layers, both default-deny |
| Metadata is slow on first use | Per-connection memory cache with refresh |
| Upstream API changes; one main maintainer | Exact version pin; keep engine types inside the sidecar folder |
| Legacy `System.Data.SqlClient` dependency | Monitor advisories; Dyno does not use the TDS path |

Do not copy WinForms code, icons, help text, or language-server files. The NuGet package and its public API are enough.

### Open questions

1. **Is a read-only v1 acceptable, with INSERT, UPDATE and DELETE next?** Recommended: yes. Writes are not transactional and need a pause-and-confirm flow. Putting them in v1 makes the first release larger.
2. **May Dyno use the name "SQL 4 CDS", and will you contact Mark Carrington first?** The license allows code reuse but does not settle name or icon use. Recommended: ask him, credit him either way, and use an original icon. If he prefers another name, use something like "SQL Query, powered by SQL 4 CDS". The same message could suggest adding license metadata to the package and a settable access-token provider.
3. **Are two sidecar-wide changes acceptable?** They are turning off invariant globalization and moving the Dataverse client from 1.2.10 to 1.2.27. Recommended: yes, if the spike passes. Otherwise choose the separate process, with a larger installer.

#### Answers from the user (28 Dec 2026)

1. **Read-only v1: yes.** INSERT, UPDATE and DELETE follow as a separate change.
2. **Name: "SQL Query", credited as "Powered by SQL 4 CDS by Mark Carrington".** Use an original icon. Because the title changed, the tool id is `sql-query`, the folder is `desktop/src/ui/tools/sql-query/` and the API route is `/api/sql-query`. This replaces `sql-4-cds` everywhere above.
3. **Sidecar-wide changes: accepted.** The spike passed online and on-premises, so option A goes ahead. These changes ship first, on their own.

### Spike results

Run on 28 Dec 2026 on the throwaway branch `test/sql4cds-engine-spike`: engine `[10.6.2]`, Dataverse client 1.2.27, invariant globalization off, default cultures set to invariant. Live checks used AB400 · dev (the sandbox formerly named PL400 · dev), read-only, through the published single-file `win-x64` sidecar.

- **Option A works online.** SELECT, join, aggregate, CTE with `ROW_NUMBER`, variables, metadata tables, multiple result sets, SQL to FetchXML and FetchXML to SQL all returned results. The account count (17) matched a plain FetchXML count.
- **The globalization blocker is confirmed.** With invariant mode on, every query failed with `CultureNotFoundException` for `ar-JO`. With it off, they ran.
- **Regression:** all 1,248 sidecar tests passed before and after.
- **Cost:** exe 55.7 MB to 59.4 MB. Median startup 312 ms to 326 ms (7 runs each).
- **Speed without a shared metadata cache:** small queries took about 0.6 to 3.1 s.
- **Large results:** 35,021 rows sorted in memory took 11.7 s; 61,368 rows took 9.9 s. Sidecar working set rose from about 280 MB to 643 MB and had not fallen shortly after, even though the spike kept only five rows. Row and scan limits are needed.
- **Read-only gate:** the proposed allow-list was enough for these queries. It blocked `SELECT * FROM RetrieveAvailableLanguages()`. A `Delete` was blocked offline against a fake; no write was attempted live.
- **On-premises 9.1 works too.** Checked read-only, with the user's approval, on an on-premises 9.1 test environment. Sign-in works with the updated identity libraries. SELECT, join with grouping, metadata tables and both conversions returned results, and a user count matched plain FetchXML. Queries took about 2.5 to 6.5 s each without a metadata cache.
- **Not checked:** cancellation, token refresh during a run, and the static SQL check (`OPENROWSET`, `sp_executesql`), which the spike does not include.

### UX

Scope is the capability list in `### What it does`, cut to the read-only first version the user chose. It covers running SELECT queries, metadata tables, several result sets, cancel, messages and line-numbered errors, autocomplete, copy, CSV export, opening a record, and SQL and FetchXML conversion both ways. Labels below are final copy.

#### Opening the tool

- Sidebar entry in `ActivityBar.tsx`, found by sidebar search like the other tools. No title-bar menu item. The standard `Edit` menu already covers undo, cut, copy and paste in the editor.
- Title: `SQL Query`. Tooltip: `Query Dataverse with SQL`.
- `allowMultipleInstances: true`. Choosing the sidebar entry again opens another tab. Each tab keeps its own SQL, row limit, results, messages and running query.
- Icon: an original single-color SVG drawn through `ToolIcon`, for example a small table with a prompt caret. It must not resemble the plugin's icon or use the Dyno ring.
- Public listing, added to `PUBLIC_TOOLS` with `unreleased: true`:
  - Description: `Query Dataverse with SQL: run SELECT statements with joins, grouping and subqueries, export the results to CSV, and convert between SQL and FetchXML.`
  - Summary: `Query Dataverse tables with SQL.`
- The website page body carries the same credit line as the tool.

#### Layout

`ToolSurface` with `bleed`: a `Toolbar`, then a vertical split, then a footer in the `statusbar` slot.

- **Split.** `Group` with `orientation="vertical"`: SQL editor on top (`defaultSize="40%"`, `minSize="20%"`), output below (`minSize="25%"`). The `Separator` has `aria-label="Resize panes"` and `h-1 cursor-row-resize bg-raised hover:bg-accent active:bg-accent`.
- **Toolbar, left:**
  - `Button` secondary `Show FetchXML`
  - `Button` secondary `Paste FetchXML`
  - `Row limit`: a number field, 1,000 by default and at most 100,000. It applies to each result set from the next run.
  - `Button` ghost, icon only (`RotateCw`), `aria-label` and `Tooltip` `Refresh tables and columns`. It clears remembered metadata for this environment, so a column added a minute ago can be queried and suggested. Success toast: `Tables and columns refreshed.`
- **Toolbar, end:** `Button` primary `Run`. While a query runs, `Run` is disabled and a secondary `Cancel` appears to its left, so a double-click on `Run` cannot cancel.
- **Footer:** one row in `text-xs text-fg-muted`.
  - Left: `Powered by SQL 4 CDS by Mark Carrington`. `SQL 4 CDS` is a link (`text-accent-text hover:underline`) to `https://github.com/MarkMpn/Sql4Cds`, opened with `openExternalUrl`. This line is always visible.
  - Right: `Read-only. Dates are in UTC.`

There is no connection field. The tab follows the environment selected in the shell.

#### SQL editor

- Use the shared `CodeEditor`, extended with a SQL language option. XML stays the default, so other tools do not change. Accessible name: `SQL`.
- It opens empty and focused, with the placeholder `SELECT name FROM account`.
- **Run.** `Run` runs the whole text. When the selection contains more than whitespace, the button reads `Run selection` and runs only that. Ctrl+Enter does the same. Register it with `usePrimaryAction`. Focus stays in the editor after a run.
- **Autocomplete.** Suggestions open while typing and on Ctrl+Space. Up and Down move, Enter or Tab accepts, Escape closes. Each row shows the logical name, the display name in `text-fg-muted`, and its kind: `Table`, `Column`, `Join` or `Function`. Metadata tables are included. Do not suggest anything this version refuses to run.
- Suggestions never block typing. While tables load for the first time the list shows `Loading tables…`. If they cannot load, it shows `Suggestions are unavailable.` with the reason, and no toast. Ignore an answer that arrives after the text has changed.
- **Error line.** The failing line gets `bg-danger-soft` and a `text-danger` line number until the text changes. For `Run selection`, line numbers always refer to the full editor, not the selection.
- Colors: keywords `accent-text`, strings `ok`, numbers `alt`, comments `fg-muted` italic, everything else `fg`. The suggestion list uses `bg-raised border-line`, with `bg-accent-soft text-fg-strong` on the active row.

#### Output

`Tabs` with `aria-label="Query output"`: `Results`, `Messages`, `FetchXML`.

**Results**

- A header row shows the row count and time, for example `1,204 rows in 2.3 s`, in a `role="status"` element.
- With more than one result set, a `Select` named `Result set` comes first, with options such as `1 of 3 (120 rows)`. Do not make one tab per result set, because a loop can return many.
- On the right: `Button` ghost `Copy` and `Button` ghost `Export CSV`. Both act on the result set shown and include every row Dyno kept, not only the rows on screen. `Copy` writes tab-separated text with a header line and shows the toast `Copied 1,204 rows.` `Export CSV` asks where to save.
- `DataTable` with `layout="fixed"`, about 160 px per column, resizable, scrolling sideways. Column order and header text are exactly what the query returned. Duplicate names both appear. An unnamed column shows `(No name)` in `text-fg-muted`.
- A null shows `NULL` in italic `text-fg-muted`, so it differs from empty text. Long values are cut with an ellipsis and shown in full in the cell's `title`. Cell text can be selected and copied. IDs use `font-mono`.
- **Open a record.** A cell that identifies a record, such as a primary key or a lookup, has a small ghost icon button (`ExternalLink`) after the value, named `Open account record` with the table in question. It opens with `useOpenInBrowser`. The value itself stays plain text, so it can still be copied. When the result does not say which table an ID belongs to, show no button.
- Rows keep the order the query returned. There is no header sort: the shown rows may be only the first N, and sorting those would look like a sorted full result. `ORDER BY` does this correctly.

**Messages**

- A time-ordered list in `font-mono text-xs`: printed text, row counts, conversion warnings and errors. Errors use `text-danger` and include a `Go to line N` ghost button.

**FetchXML**

- `Show FetchXML` converts the SQL, or the selection, without running it, and switches to this tab.
- Read-only `CodeEditor` with `folding`, and a ghost `Copy` button. When the SQL needs several FetchXML queries, a `Select` named `FetchXML query` chooses one, for example `1 of 2 (account)`.
- When the FetchXML covers only part of the query, an `Alert` tone `warn` sits above it: `This FetchXML covers only part of the query. Dyno does the rest after the records arrive, so running it elsewhere gives different results.`
- When the SQL has changed since, show `The SQL has changed.` in `text-fg-muted` with a ghost `Update` button. Do not convert on every keystroke.

#### Paste FetchXML

- `Modal` titled `Convert FetchXML to SQL`, with one `Field` labeled `FetchXML` around a `CodeEditor` (`h-64`), then `Button` secondary `Cancel` and `Button` primary `Convert`.
- `Convert` is disabled while the field is empty, and the modal is `busy` while converting. A failure shows as the field's error and keeps the text.
- On success the modal closes and the SQL is added at the end of the editor, after a blank line, and selected. Nothing the user wrote is replaced, `Run selection` runs just the new query, and one undo removes it. Warnings go to `Messages`, which then opens.

#### States

| State | What the user sees |
|---|---|
| No environment | `Results` shows `EmptyState` `Select an environment`, with `Choose a connection at the bottom of the sidebar.` `Run`, `Show FetchXML`, `Paste FetchXML` and refresh are disabled. The editor still works. |
| New tab | `EmptyState` `Run a query to see its results`, with `Press Ctrl+Enter, or select part of the SQL to run only that.` While the editor is empty, a secondary `Insert example` adds `SELECT TOP 10 name, createdon FROM account ORDER BY createdon DESC`. It does not run it. |
| Empty editor | `Run` and `Show FetchXML` are disabled. |
| Running | Old results and messages clear. `Results` shows `Spinner` with elapsed time and what is happening, for example `Reading account, 12,000 records, 8 s`. Waiting on a Dataverse limit says so: `Dataverse is limiting requests. Continuing in 20 s.` Result sets that are already complete can be viewed while later statements run. No `ProgressBar`, because the total is unknown. |
| Success | The first result set is shown. |
| No rows | Column headers with `No rows returned`. |
| No result set | `Messages` opens. `Results` shows `EmptyState` `The query returned no result set`. |
| Row limit reached | `Alert` tone `warn` above the grid: `Stopped at 5,000 rows. The query has more. Raise the row limit or add a WHERE clause.` CSV and copy include only these rows, so the export toast repeats it: `Exported the first 5,000 rows.` |
| Reads too many records | `Alert` tone `danger`: `This query reads too many records. Dyno stopped it, because joins and totals would be wrong. Narrow it with a WHERE clause.` Never show that statement's partial rows. |
| Cancelling | `Cancel` reads `Cancelling…` and is disabled until the query has stopped. |
| Cancelled | `Alert` tone `info`: `Query cancelled.` Finished result sets stay. Rows from the unfinished statement are dropped. |
| Error | `Alert` tone `danger` above the output, titled `Line 4` when the line is known, with the full message and a `Go to line 4` button. Result sets from earlier statements stay. |
| Not allowed | `Alert` tone `warn`, titled `SQL Query only reads data`. The text names the line and the statement, for example `Line 3 uses UPDATE. Nothing was run.` Temporary tables are allowed and never trigger this. |
| Connection or sign-in failure | `Alert` tone `danger` with the message and a secondary `Try again` that runs the same SQL. |
| Results expired | `Alert` tone `info`: `These results are no longer available. Run the query again.` |

- **Environment changed.** Cancel the running query, clear results, messages and FetchXML, and keep the SQL. `Results` then shows `Run the query again to see results from <display name>.` Old rows must not sit under a new environment's name.
- **Closing the tab** cancels the query and drops its results, without asking.
- **Status bar.** `useToolStatus` shows one of `No environment selected`, `Running query… 8 s`, `1,204 rows in 2.3 s`, `Stopped at 5,000 rows`, `Query cancelled` or `Query failed on line 4`. It shows nothing on a new tab.
- Query errors use the `Alert`, never a toast. Toasts are only for copy, export and refresh.

#### Shared controls

`Alert`, `Button`, `CodeEditor`, `DataTable`, `EmptyState`, `Field`, `Modal`, `Select`, `Spinner`, `Tabs`, `Toolbar`, `ToolSurface`, `Tooltip`, and `useToast` through `ToastProvider`. The split uses `react-resizable-panels`. Existing color tokens cover every state, so no new token is needed.

#### What not to build

- INSERT, UPDATE, DELETE or calling Dataverse messages, including disabled buttons or "coming soon" text for them.
- Execution plans, queries across several environments, saved queries, query history and an `Open in FetchXML Tester` action.
- A table and column tree beside the editor. Autocomplete covers this, and Attribute Explorer already browses metadata.
- Settings for time zone, batch size, parallelism, the TDS endpoint or plug-in bypass.
- Grid filtering, sorting, editing or grouping, and charts.
- An SQL formatter button, extra shortcuts such as F5, or a title-bar menu item.
- A connection picker inside the tab.
- The plugin's WinForms layout, docking windows, ribbon, icon or wording.

### Dataverse review

Scope is the read-only first version. No live calls were made for this review. Each finding says what supports it:

- **Docs**: Microsoft documentation, listed at the end.
- **Source**: engine v10.6.2, the vendored on-premises client, Dyno code, or Microsoft's current `ServiceClient` source.
- **Tested offline**: the published 10.6.2 package against a fake organization service holding 25,000 accounts in five pages.
- **Unverified**: must be checked before the feature relies on it.

Option A still holds. Where this section and the earlier ones disagree, follow this one.

#### Must be right in v1

1. **Stopping at the row limit.** Disposing the reader early reads every remaining page and runs every later statement. After 10 rows, `Dispose()` went from one page to all five and ran the next `PRINT`. *(Tested offline)*
   - Read one row past the limit, mark the result set as truncated, then call `NextResult()`. That moves on without reading the rest.
   - To stop the whole run, call `Cancel()` before `Dispose()`. `Dispose()` then throws `Query was cancelled by user`; do not report that as a user cancel.
2. **A cancelled aggregate returns a wrong total as a normal row.** Cancelling a `COUNT(*)` over a cross join returned `6224356` instead of 625,000,000, and only then raised the cancel error. Hold back a result set until the engine finishes it or Dyno's own row limit ends it. Drop it on cancel, timeout or error. *(Tested offline)*
3. **Do not use `PreRetrieve` for the scan limit.** Cancelling it returned 5,000 of 25,000 rows with no error. Its count also restarts for each scan. Count rows and requests in the adapter instead. *(Tested offline)*
4. **Limits and blocks must be permanent for the run.** SQL `TRY...CATCH` caught the adapter's limit error and the script kept calling Dataverse. After the first limit or blocked message, the adapter must refuse every later call and cancel the run. Its recorded reason replaces whatever the engine reports. *(Tested offline)*
5. **The adapter owns throttling retries.** When it passed the throttling error through, the engine retried 25 times in 5 seconds and stopped only at `CommandTimeout`. With the planned timeout of 0 it would never stop. *(Tested offline)*
   - Wait for the `Retry-After` value, report the wait as progress, and stop after a fixed number of tries or the run's time limit.
   - Then throw an ordinary exception. The engine loops again on codes `429`, `-2147015902`, `-2147015903` and `-2147015898`.
   - Set `MaxRetryCount = 0` on the run's `ServiceClient`, so only one layer retries.
6. **Keep the original connection error.** A network failure while loading metadata appeared as `Invalid object name 'account'`, and the next attempt failed from cache without sending a request. Record transport and sign-in errors in the adapter, report those, and discard the metadata cache before `Try again`. *(Tested offline)*

#### Messages and allow-list

- **Allowed messages:** `RetrieveMultiple`, `RetrieveEntity`, `RetrieveMetadataChanges`, `RetrieveAllOptionSets`, `RetrieveTotalRecordCount`, `RetrieveVersion` and `WhoAmI`. Remove `Retrieve` and `FetchXmlToQueryExpression` from the earlier list; only write paths use them. *(Source)*
- **Check parameters too.** A message name alone is not enough. Allow only the parameters a read needs: the query, `partitionId` and `SessionToken`, plus the metadata request properties. Reject `BypassCustomPluginExecution` and the `BypassBusinessLogicExecution` parameters. The engine's bypass hint also applies to SELECT. *(Source)*
- **Hints.** Reject all `OPTION (...)` query hints in v1. *(Source; the first was tested offline)*
  - `MAXRECURSION 50` was sent to Dataverse as `options="MaxRecursion=50"`, which is not a documented FetchXML option. Join and `FORCE ORDER` hints are forwarded too. Microsoft says to use `options` only when its support recommends it.
  - `MAXDOP` overrides the parallelism of 1. `RETRIEVE_TOTAL_RECORD_COUNT` returns a snapshot that can be 24 hours old.
- **Static check.** Walk the whole tree, including `IF`, `WHILE` and `TRY` bodies. Besides the earlier list, reject `WAITFOR`, cursors and the `archive` schema. For table functions, allow only `string_split`, `OPENJSON` and functions in the `sys` schema. A function with no schema or with `dbo` is a Dataverse message. *(Source)*
- **Extra protection.** Give `DataSource` an `IMessageCache` that knows no messages. Message functions then cannot resolve, and the engine does not load `sdkmessage`. *(Source)*

#### Paging, sorting and totals

- **Page size** is at most 5,000 rows for standard tables and 500 for elastic tables. *(Docs)*
- **No paging cookie.** Dataverse then uses legacy paging, limited to 50,000 rows. The engine adds the warning `Using legacy paging - results may be incomplete` to the plan node. Show it in Messages. *(Docs, source)*
- **Paging is not a snapshot.** Records changed while pages are read can be missed or repeated. *(Docs)*
- **`TOP` with `ORDER BY` can read the whole table.** `ORDER BY name` was sent to the server with `top="10"`. `ORDER BY statecode` was sorted in memory after reading all five pages. Lookups behave the same way. A small `TOP` therefore can still reach the scan limit. *(Tested offline)*
- **Aggregates over 50,000 rows** fail on the server with `AggregateQueryRecordLimitExceeded`. The engine then splits the query by `createdon` and, if that fails, reads all rows into memory. Both paths can send many requests, so limit requests as well as rows. Rows without `createdon` can be missing from the split ranges. *(Docs, source)*
- **Joins.** Dataverse allows 15 link entities per query. Elastic tables do not support links. *(Docs)*
- **Metadata tables** arrive in one unpaged response, so the scan limit does not contain them. *(Source)*

**Suggested limits, to tune during the build:**

| Limit | Start with |
|---|---|
| Rows kept per result set | 1,000, or any number the user types up to 100,000 |
| Rows read per run | 100,000 |
| Requests per run | 500 |
| Run time | 5 minutes |
| Result sets and messages | A fixed cap on each |

The last one matters: `WHILE 1=1 SELECT 1` produced about 1.25 million result sets in 3 seconds. The spike used about 360 MB more memory for 61,368 rows, so measure 100,000 before keeping it.

#### Cancel, tokens and concurrency

- **Cancel works for in-memory work.** Loops and a large cross join stopped at once, including inside `TRY...CATCH`. *(Tested offline)*
- **Cancel does not stop a request already sent.** The online client starts it without the cancellation token, and `OnPremiseClient.ExecuteAsync` checks the token once and then ignores it. Cancelling stops the wait, while Dataverse finishes the query. Do not reuse or dispose that client until the call ends. *(Source; the online part was read in current source, not in 1.2.27)*
- **On-premises timeout.** The client sets a two-minute `HttpWebRequest.Timeout`, which does not apply to asynchronous calls. Use its synchronous `Execute` on the worker thread, or a separate timer. *(Docs, source)*
- **Clients.** Use one client per run and a separate one for the metadata cache. The on-premises client keeps sign-in state and is not safe for parallel calls. Report `CanParallelise = false` online and on-premises; `Clone()` is then not needed. *(Source)*
- **Caches.** Share `AttributeMetadataCache`, but not `TableSizeCache`, which is not thread-safe. *(Source)*
- **Tokens.** Dyno's online client returns one fixed token for its whole life. A new run starts with more than five minutes left, but a longer run or a shared cache needs a factory overload that reads the current token on each call. *(Source)*
- **Cache key.** `AgentConnectionKey` uses only the environment URL online, not the user as stated earlier. Key the cache and run ownership by environment and user. Labels are returned in each user's language, so sharing across users is also wrong. *(Source)*

#### Privileges

- **Correction:** users need no separate privilege to read table definitions. Every user can read them. *(Docs for `RetrieveEntity`)*
- Each queried table needs Read privilege. Without it the query fails. With limited depth, Dataverse silently returns only the rows the user can see, so totals are "for this user". *(Docs)*
- The engine reads the `organization` record on every connection. Whether a very limited custom role can fail there is **unverified**.
- Column security does not raise an error on read. Protected values come back empty or masked. How filters and totals treat them is **unverified**. *(Docs)*
- **"Read-only" means Dyno sends only reads.** Plug-ins registered on `RetrieveMultiple` and virtual table providers still run and could have side effects. *(Docs)*

#### Online and on-premises

| Area | Online | On-premises 9.1 |
|---|---|---|
| Service protection | Per user and web server, in 5 minutes: 6,000 requests, 1,200 seconds of execution; 52 at once. Shared with Dyno's other tools | Documented for online only. Do not wait for throttling errors; rely on Dyno's limits |
| Daily requests | Every page counts toward the user's allowance | Not applicable |
| 50,000-row aggregate limit | Fixed | Can differ, because it is a deployment setting |
| Elastic tables, TDS, `archive`, `bin` | Available where enabled | Not available |
| Join limit used by the engine | 15 from 9.2.22043 | 10 |

- **Correction: on-premises 9.1 does not get simpler queries.** *(Docs for build numbers; tested offline)*
  - The engine enables newer FetchXML from version 9.1.0.17461 to 9.1.0.25249. Those are online build numbers. On-premises builds run from 9.1.1.914 to 9.1.51.43, so every check passes.
  - For version 9.1.51.43 the engine produced `link-type="in"` and `valueof`, the same as online. Whether on-premises accepts these, or `exists`, `any`, `all` and `order entityname`, is **unverified**. The spike ran only joins and grouping.
  - Safe default: for on-premises, use a `DataSource` subclass that allows only inner and outer joins and turns off column comparison and ordering by linked table. Enable each one after a read-only check. Do not report a false version.
- **`archive` is rejected in v1.** Retained data allows 100 queries a day and five users at once for the **whole environment**, with no joins or totals. *(Docs)*
- **`bin`** reads deleted records and needs the recycle bin turned on. The engine handles it as another read; running it live is **unverified**.

#### Solutions and managed components

- v1 changes nothing, so managed-layer restrictions do not apply.
- Metadata tables show the published, effective definition. They do not show which layer it came from. *(Source)*
- Component tables such as forms, views and web resources return published rows. Unpublished edits do not appear, because the engine does not call `RetrieveUnpublishedMultiple`. *(Source)*

#### Values and conversion

- **Dates.** `Dates are in UTC` is correct only for user-local columns. Date-only and time-zone-independent columns are returned as stored. The footer needs different wording, for example `Times are in UTC unless the column is time-zone independent.` Grouping by day also uses UTC. *(Docs, source)*
- **Record links.** Primary keys and lookups arrive as `SqlEntityReference`, with ID and table name. Keep `ReturnEntityReferenceAsGuid = false`, which gives `Open record` what it needs. *(Tested offline)*
- **Large numbers.** Send `bigint` and `decimal` to the renderer as strings. JavaScript cannot hold every `bigint` exactly. `versionnumber` arrives as eight bytes. *(Tested offline)*
- **SQL to FetchXML** does not run the query, but it does send requests: metadata, the organization record and record counts. It needs a working connection, limits and cancel. *(Tested offline)*
- **Variables in converted FetchXML.** The output contains `value="@p"` and a `generator` namespace, which Dataverse cannot run. Mark it as incomplete. *(Tested offline)*
- **FetchXML to SQL** turns operators such as `last-x-days` into functions that only this engine understands. Say so in a warning. *(Source)*
- **Autocomplete** suggests only tables that are already loaded. With an empty cache, `SELECT * FROM acc` returned nothing. Dyno must supply names and display names from one filtered `RetrieveMetadataChanges` call. *(Tested offline)*

#### Failure modes

| Failure | What Dyno should do |
|---|---|
| Missing table privilege | Show the Dataverse message. `DataverseErrorFormatter` checks only one inner exception, but the engine wraps the error deeper, so walk the whole chain |
| Table created after the cache loaded | Suggest refresh. "Not found" is cached until then |
| Token expired during a run | Refresh and retry once, then report sign-in failure, not a SQL error |
| Error in a later statement | Keep finished result sets and drop the unfinished one |
| Row limit reached | Success with a truncation notice |
| Scan, request or time limit reached | Error for that statement and stop the run |

#### Claims that are wrong

- On-premises 9.1 pushes less work to the server.
- `AgentConnectionKey` identifies the signed-in user.
- Queries need read access to metadata.
- `Retrieve` and `FetchXmlToQueryExpression` are needed for reads.
- On-premises services cannot be cloned. The vendored client has `Clone()`; the engine does not recognize it. This does not matter in v1.
- The engine handles throttling safely by itself. Its retry has no limit and covers row reads only, not metadata or counts.

#### Still unverified

Check these read-only during the build, on the dev sandbox and, where marked, on an on-premises 9.1 environment with the user's approval:

- `in`, `exists`, `any`, `all`, `valueof` and `order entityname` (on-premises)
- `RetrieveTotalRecordCount` (on-premises). The engine falls back to a count query
- The aggregate row limit and the message it returns (on-premises)
- Cancel during a real request, and changing the token during a run
- Throttling behavior of the 1.2.27 binary with `MaxRetryCount = 0`
- Filters and totals on secured columns, and a role without Organization read
- The static check against `OPENROWSET`, `sp_executesql`, message functions and nested statements. Fakes are enough for this one

#### Sources

- FetchXML on Microsoft Learn: [paging](https://learn.microsoft.com/power-apps/developer/data-platform/fetchxml/page-results), [aggregates](https://learn.microsoft.com/power-apps/developer/data-platform/fetchxml/aggregate-data), [joins](https://learn.microsoft.com/power-apps/developer/data-platform/fetchxml/join-tables), [filters](https://learn.microsoft.com/power-apps/developer/data-platform/fetchxml/filter-rows), [`fetch` element](https://learn.microsoft.com/power-apps/developer/data-platform/fetchxml/reference/fetch), [counting rows](https://learn.microsoft.com/power-apps/developer/data-platform/fetchxml/count-rows)
- Limits: [service protection](https://learn.microsoft.com/power-apps/developer/data-platform/api-limits), [request allowances](https://learn.microsoft.com/power-platform/admin/api-request-limits-allocations), [elastic tables](https://learn.microsoft.com/power-apps/developer/data-platform/use-elastic-tables), [retained data](https://learn.microsoft.com/power-apps/maker/data-platform/data-retention-view)
- Security: [column-level security](https://learn.microsoft.com/power-platform/admin/field-level-security), [bypassing custom logic](https://learn.microsoft.com/power-apps/developer/data-platform/bypass-custom-business-logic)
- [On-premises 9.1 build numbers](https://support.microsoft.com/help/3142345)

### Agent tools

None. A read-only SQL tool for AI agents is planned for later (see Scope). Agents can already read records with `records_query`.

### Build decisions

Where sections above disagree, these apply:

- The Dataverse review wins over the UX and research sections on limits, the message allow-list and values.
- Footer, right side: `Read-only. Times are in UTC unless the column is time-zone independent.`
- The tool id is `sql-query`, the sidecar folder is `Tools/SqlQuery` and the route is `/api/sql-query`.
- The Dataverse client and globalization changes are in pull request 301. This feature is stacked on that branch.
- On-premises runs with the restricted `DataSource` from the Dataverse review.

### Implementation notes and test evidence

#### Files and endpoints

- **Sidecar:** `api/Dyno/Dyno.Api/Tools/SqlQuery/`, registered from `Program.cs` with `AddSqlQuery()` and `MapSqlQueryEndpoints()`, behind `DataverseContextFilter`. `DataverseClientFactory` has a new overload that reads the current token on each call. The engine is pinned to `[10.6.2]`.
- **Endpoints**, all under `/api/sql-query`:
  - `POST /queries`, `GET /queries/{id}`, `POST /queries/{id}/cancel`, `GET /queries/{id}/results/{set}.csv`, `DELETE /queries/{id}`
  - `POST /convert/sql-to-fetchxml`, `POST /convert/fetchxml-to-sql`
  - `POST /complete`, `POST /metadata/refresh`
- **Sidecar tests:** `api/Dyno/Dyno.Api.Tests/Tools/SqlQuery/`, 206 tests against a fake organization service.
- **Tool:** `desktop/src/ui/tools/sql-query/`, with entries in `registry.tsx`, `publicCatalog.ts` (`unreleased: true`) and `builtInToolIds.ts`.
- **Shared desktop changes:**
  - `CodeEditor` gained a SQL language, suggestions, an error line, a selection callback, autofocus and a handle to focus, go to a line and append. XML stays the default. `packages/ui` builds the same source, so it lists the two new CodeMirror packages too.
  - `desktopBridge.saveTextFile` asks where to save a text file. The main process shows the dialog and writes the file.
- **Credit and licenses:** the tool footer, the website page, `README.md`, `CHANGELOG.md`, and `THIRD-PARTY-NOTICES.txt`, which `electron-builder.json` copies next to the app.

#### Behavior taken from the brief

- **Two layers keep it read-only.** A static check walks the parsed SQL and refuses everything it does not know, before anything is sent. INSERT, UPDATE and DELETE must name a temporary table or table variable directly, or an alias of a `#temp` table in the statement's own FROM that nothing else in the statement is called. No alias or `WITH` name may start with `#`. The adapter then allows only the listed read messages and the parameters a read needs. The first refusal or limit is final for the run, so `TRY...CATCH` cannot continue past it.
- **Limits:** 1,000 rows per result set, or any number up to 100,000; 105,000 records, 500 requests and 5 minutes per run; 100 result sets; 1,000 messages of up to 10,000 characters each and 1,000,000 together. A run keeps up to 200 MB of results. All finished runs together keep up to 400 MB, and those not read for longest go first. Reading 100,000 records of six columns with an in-memory sort took about 198 MB on fakes, so the limit stays near that. The 5,000 more are one page: at a row limit of 100,000, only the next page shows that there are more rows.
- A result set is shown only when the engine finished it or the row limit ended it. Cancelled, stopped and failed ones are dropped.
- The adapter waits out throttling, renews the token once, and keeps the original connection error. The token issued last is used, and one that Dataverse refused is replaced by any other.
- **Cancel and the time limit hold from the start of a run**, also while the connection opens and while the engine plans. When the engine has not ended 3 seconds after a stop, the run ends without it.
- Metadata and runs are kept per environment and user.
- On-premises uses only inner and outer joins and no column comparison or linked-table ordering on the server.

#### Differences from the brief

- `BlockUpdateWithoutWhere` and `BlockDeleteWithoutWhere` are off. Only temporary tables can be changed, and with them on `DELETE FROM #t` would fail with a message about settings Dyno does not have.
- The engine does not support `SELECT ... INTO #t`. `CREATE TABLE #t` with `INSERT` works.
- Suggestions open after a letter, a dot or `Ctrl+Space`, not after a space, so Enter still starts a new line there. A list whose only entry is already typed stays closed.
- Stopping at the row limit also needs `Cancel()` before the reader is disposed. The review's `NextResult()` step is not enough for the last result set: the engine then reads every remaining page.
- Text the brief did not specify: `Finished in 0.3 s` in the status bar for a script without a result set, and empty states for `Messages` and `FetchXML`.

#### Size limits, and where it breaks

The parser and the engine call themselves once per level, and a stack overflow ends the sidecar for every tool. `SqlSizeCheck` therefore refuses SQL that is too long or too deep, and `SqlThread` runs all parsing, checking, planning, converting, suggesting and running on threads with a 256 MB stack. That is reserved address space; Windows uses memory only for the part a thread reaches.

Checked with ScriptDom's lexer before the parser sees the SQL:

| Limit | Value |
|---|---|
| Characters | 1,000,000 |
| Words, values and symbols | 100,000, so an `IN` list may have about 45,000 values |
| Open parentheses | 100 |
| Comment openings (`/*`), counted before the lexer | 5,000 |

Checked on the parsed SQL before the engine sees it:

| Limit | Value |
|---|---|
| Levels | 300. Each term of `a OR b OR c` or `a + b + c` is one. A simple query with 292 `OR` conditions fits |
| Uses of `WITH` expressions, counting uses inside uses | 500 per statement |
| Characters in an XPath | 4,000 |

FetchXML to convert may have 1,000,000 characters, 50 levels, and 500 filters, conditions and links. Values of an `in` condition do not count.

Measured with a console program that hosts the sidecar's code on the fake service, with stacks of different sizes:

| Step | Breaks at | Limit | Margin at 256 MB |
|---|---|---|---|
| Planning and running, ordinary 1.5 MB stack | 700 `OR` terms; 200 nested derived tables | 300 levels (292 terms; 97 derived tables) | |
| Planning and running at the limit, 26 shapes such as `OR`, `+`, `CASE`, `UNION`, `JOIN`, subqueries and functions | None broke on 1 MB, the smallest stack tried | 300 levels | More than 250 times |
| Parsing and checking at 100,000 symbols, 10 shapes | Three shapes need between 16 and 64 MB: nested `BEGIN`, nested `CASE` and repeated `-` | 100,000 symbols | At least 4 times |
| Lexer, comments inside comments | 10,000 on 1.5 MB. 1,000,000 worked on 256 MB | 5,000 | At least 200 times |
| FetchXML to SQL at its limits | None broke on 0.5 MB | 500 parts, 50 levels | More than 500 times |

Planning also gets slow well before it breaks: 292 `OR` terms took about 2.6 s and 500 took 8 s, which is why the limit is not higher.

#### Known limits of the engine (10.6.2)

- **`LIKE` in memory on text with several lines** gives wrong matches: `'x' + CHAR(10) + 'abc' LIKE 'abc'` matches, and `'a' + CHAR(10) + 'b' LIKE 'a%b'` does not. SQL Server does the opposite. It applies only where `LIKE` runs in memory, such as on temporary tables or `UPPER(name)`. A plain filter on a Dataverse column runs on the server.
- **`LIKE` with many `%` signs on long text** can take hours, because the engine turns it into a regular expression. The sidecar now gives every regular expression a 10-second limit, and the message explains it. The sidecar's other expressions are short and unaffected.
- **Planning time doubles with each table that is not joined on equal columns**, and with each correlated subquery: 16 took 2 to 15 s and 20 took 38 s. The user can cancel, but .NET cannot end a thread, so the engine can go on in the background at the lowest priority until it is done or Dyno closes. Its memory did not grow in 30 s.
- **An error in a SELECT inside `TRY`** ends the run instead of reaching `CATCH`: `BEGIN TRY SELECT 1/0 AS a END TRY BEGIN CATCH SELECT 'caught' AS c END CATCH`.
- **`CAST('99999999999999999999999999999999999999' AS decimal(38,0))`** fails with "Conversion overflows."

#### Commands and results

- `dotnet build Dyno.sln`: 0 errors. `Dyno.Api.Tests`: 1,433 passed. `Dyno.McpConnector.Tests`: 23 passed.
- `npm run check` from `desktop/`: passed. 1,786 unit tests and 7 smoke tests, with type check, lint and build. Two runs of the first version failed because `mainConnectionRestore.test.ts` went over its 5-second limit under load. It passes alone in about 2.3 s, and this change does not touch it.
- `pnpm build` from `website/`: passed. The tool page is checked but not published while the tool is unreleased.
- Each fix from the quality check was taken out again, one at a time in 23 variations. Every time at least one of the new tests failed, or the test process ended with a stack overflow.
- `npm test` in `packages/ui`: 1 of 2 tests fails. `exports.test.ts` already failed on names such as `ToolSurface` and `Switch`; the three new editor types join that list. No workflow runs it.
- The Windows app was packaged with `electron-builder --dir` (first version, not repeated after the fixes): `resources/THIRD-PARTY-NOTICES.txt` is there. The published single-file sidecar started and refused an UPDATE. The installer itself was not built.

#### Verified in AB400 · dev

The sandbox formerly named PL400 · dev, driven through the running app. Read-only.

- **SELECT, join, aggregate:** 10 accounts, 5 users with their business unit, and a count per access mode. IDs, nulls, UTC times and row versions show as designed.
- **Row limit:** `solutioncomponent` (61,368 rows) stopped at 1,000 and at 5,000 rows with the notice.
- **Several result sets:** `PRINT` with three SELECTs gave three entries in `Result set`, and the text and row counts in `Messages`.
- **Errors:** an unknown column on line 3 showed `Line 3`, marked the line, and kept the earlier result set.
- **Refused:** UPDATE, DELETE and EXEC were named with their line and nothing ran. The static check refuses them before a connection is opened.
- **Cancel:** while reading pages (25,000 records in) and during a large in-memory cross join. Both stopped within about a second, and the finished result set stayed.
- **CSV:** saved through the Windows dialog. 1,000 rows and a header, UTF-8 with Arabic text and quotes intact. The toast said `Exported the first 1,000 rows.`
- **Copy:** tab-separated text with a header, read from a stand-in for the clipboard.
- **Show FetchXML:** a complete conversion, a partial one with its warning, two queries for a UNION, and `Update` after an edit.
- **Paste FetchXML:** invalid XML showed its error and kept the text. A valid query was appended, selected and run, with a warning for `last-x-days`.
- **Suggestions:** `Loading tables…` on a cold start (about 5 s), then tables, columns, joins, functions and metadata tables. None after UPDATE or EXEC.
- **Open record:** buttons appear on primary keys and lookups, not on metadata IDs. One was clicked without an error; the page that opened in the browser was not inspected.
- **Temporary tables, a CTE with `ROW_NUMBER`, refresh, no rows, unnamed and duplicate columns** worked.
- **`bin.account`** returned deleted accounts. Their `Open account record` button points to a record that no longer exists. `archive.account` was refused.
- **A loop** that never ends was stopped at 100 result sets.
- **Light and dark themes** were checked on screenshots.

After the fixes from the quality check, again through the app and read-only:

- **Long queries:** 700 and 10,000 `OR` terms and 1,000 parentheses were refused in under a second with their line, by `Run`, and 700 `OR` terms also by `Show FetchXML`. The same sidecar process answered the next query.
- **At the limit:** 292 `OR` terms with `=` returned 3 rows in 3.0 s. With `<>`, Dataverse itself refused them: "Number of conditions in query exceeded maximum limit."
- **`NOT IN` with 5,000 values** returned 14 rows in 4.3 s.
- **Cancel** took 0.3 s while connecting, 1.2 s while reading, 0.8 s in memory and while planning 30 `EXISTS`, and 3.3 s during a slow `LIKE`.
- **The same `LIKE` without Cancel** ended after about 10 s with the message about the pattern.
- **A normal query, Show FetchXML and suggestions** still worked afterwards.

Found and fixed there: pasted FetchXML was converted but never reached the editor, because of Windows line ends; a query stopped at the row limit still read the whole table (7 s, now about 1 s); and a suggestion list could stay open after Ctrl+Enter. Each has a test.

#### Not checked

- **Everything on-premises:** this build has not run against an on-premises server. That includes `in`, `exists`, `any`, `all`, `valueof`, `order entityname`, `RetrieveTotalRecordCount`, the aggregate row limit, and cancel. Live checks were limited to the sandbox.
- **Throttling and a token change during a run:** covered with fakes only. Neither can be produced on demand in the sandbox without flooding it or waiting for a token to expire.
- **Secured columns, and a role without Organization read:** they need users and roles the sandbox does not have, and this check was read-only.
- **Writes past the static check:** proved with fakes only, as planned. No write was attempted live.
- **Changing the environment of an open tab:** covered by a test only, because only one connection could be used.
- **A live query through the packaged sidecar:** the live checks used the development build.

### After the second quality check

- **Packaged sidecar:** the published single-file sidecar ran live queries through the app in AB400 · dev, read-only: counts, join with grouping, `IN`, `EXISTS`, `NOT EXISTS`, column comparison, ordering by a joined table, row limit, metadata tables, several result sets, both conversions and suggestions. The totals agreed with each other. A count of 61,368 rows took 4.7 s.
- **Error lines:** an error inside a statement of several lines was reported on the line where the statement starts. It now names the line of the part that is wrong. Three test cases cover it, and it was rechecked live. For a few errors the engine gives no part, such as a division by zero, a failed `CAST` or a wrong `GROUP BY`. Those still name the first line of the statement.
- **Tests:** `Dyno.Api.Tests` 1,436 passed, `Dyno.McpConnector.Tests` 23 passed.
- **On-premises 9.1:** the finished tool has not run there yet. The test server could not be reached on the network on 28 Dec 2026.

### Layout after Power Platform ToolBox

The user asked for the look of SQL 4 CDS in Power Platform ToolBox (29 Dec 2026). This replaces the toolbar, the footer and the results grid of the UX section. The safety design does not change.

#### Layout

- Toolbar: Object Explorer on or off, **New Query**, open, save with **Save as…**, **Execute**, stop, **Convert** (SQL to FetchXML, FetchXML to SQL), **Format**, row limit (a field that takes any number up to 100,000). The credit is a link on the right.
- **Execute** always has this name. With a selection it executes only that, and its tooltip says so. F5 and Ctrl+Enter do the same. Ctrl+N, Ctrl+O, Ctrl+S and Ctrl+Shift+S work by the place of the key, so they also work with an Arabic layout.
- Left: the Object Explorer. Right: a strip of open queries, the editor, and the output tabs.
- The state, rows and time of the query are in the app's status bar. The tool has no footer of its own.
- The grid numbers its rows, sizes columns by their content, and shows an ID that can be opened as a link.

Left out from Power Platform ToolBox: the connection picker (Dyno has its own), execution plans and settings.

#### Open queries

- Each query keeps its SQL, undo steps, results and messages. One in the background goes on running.
- A dot marks unsaved changes. Closing such a query asks whether to save. SQL that the tool wrote itself, such as a top 1,000, is not unsaved.
- Closing the last query opens no other one. The query buttons go away, and **New Query**, open, and the top 1,000 rows of a table start the next one.
- A new query is called "Query" with the lowest number that no open query has.
- A double-click on the name, or F2, renames a query. Save then suggests that name. A query that is a file has the name of its file, and **Save as…** gives it another one.
- Closing the whole tool tab, or Dyno, does not ask, because the queries stay. They come back the next time, with their names, files, row limits and unsaved changes. This uses the shared [saved work](../../saved-work.md) of Dyno. Results and messages are not kept, and nothing runs by itself.
- A query without changes shows its file as it is on disk now. When the file is gone, its text stays as unsaved changes. When the file cannot be reached within 5 seconds, such as on a network drive that is away, the query stays as it was. A query whose text is what the file holds counts as saved, because a save can end after the tool closed. When it ends more than 5 seconds after the tool opened again, the next save is refused as if something else had changed the file.
- Saves of one query run in the order they were asked for, each with the text of that moment. Each belongs to the file the query had then, and goes there even when the query has another file or is closed by the time a slow drive answers. Save as… does not wait for the ones before it, so it works when a drive does not answer. The ones after it do wait and go to its file. Choosing not to save, or cancelling the question, drops the save that the question started if it is still waiting. `model/saveQueue.ts` holds these rules. After 3 seconds a message says that a save is slow.
- Cancelling the question about unsaved changes while its save runs keeps the query open.
- When Dyno cannot keep the queries, a message says why and asks to save them as files. Closing the tool tab still does not ask, because the shell has no way for a tool to hold a tab open.
- Opening a file that is already open goes to its query. When the file changed since, a query without changes shows the new text, and one with changes keeps its own and says so.
- Save as… onto the file of another open query leaves that query without a file, as unsaved.

#### Object Explorer

- One click selects, the arrow opens, and a double-click or Enter inserts the name at the cursor. This is what Power Platform ToolBox does.
- The sidecar sends each name as it goes into SQL. Names that are words of SQL come in brackets, such as `[key]` and `[on]()`.
- **Tables** lists each column, plus the ones the engine adds: `…name` for a label, and `…type` for the table a lookup points to.
- **Recycle Bin** shows only when the environment has one and the user may read `recyclebinconfig`.
- **Metadata** lists the engine's own metadata tables.
- **Programmability** lists only the engine's filter functions, such as `lastxdays`. Power Platform ToolBox lists stored procedures and table-valued functions here. Those are Dataverse messages, which are refused, so listing them would offer what cannot run.
- **Long Term Retention** is left out, because retained data is refused too.

#### Format

`POST /api/sql-query/format` uses the engine's `QueryFormatter`. It checks the size first, and compares the comments before and after. If one is missing, or the result cannot be read as SQL, the text stays as it is. It asks Dataverse for nothing.

#### Files

`textFileIpc.ts` opens and saves `.sql` files. The path never leaves the main process: the renderer gets a name and an id. A file keeps its encoding and line ends. A new file is UTF-8 with Windows line ends, and gets a byte order mark when it holds more than plain English letters, because SQL Server Management Studio needs it. A file that already has such letters without a mark stays without one. A file that is not Unicode, or is larger than 5 MB, is refused with the reason. The main process remembers up to 500 files, so a query stays linked to its file after a restart. Each query keeps the version (a hash) of the file its text came from, and saving gives that back. When the file on disk is another version, saving is refused, also when another tab has read the file since. Saves and reads of one file run one after the other. A file is written in place, because replacing it would drop its own permissions, and gets its old content back when writing fails. Only a crash, or a drive that goes away, in the middle of writing can leave part of a file. The query is then still in the editor or the saved work, and a message names the damaged file when Dyno is there to show it. Errors name the file, never its folder.

#### Shared changes

- The selection color of every code editor. CodeMirror's own light rule won over Dyno's, which made selected text unreadable in the dark theme.
- `ContextMenu` next to `Menu`, `stretch` on `DataTable`, and `insertWord` and `replaceAll` on the code editor.

#### Endpoints

| Route | Answers |
| --- | --- |
| `GET /api/sql-query/objects` | Tables, tables with a recycle bin, metadata tables and filter functions |
| `GET /api/sql-query/objects/columns?schema=&table=` | The columns of one table |
| `POST /api/sql-query/format` | The SQL laid out again, or the line that is wrong |

#### Verified in AB400 · dev

Read-only, in the development build:

- The tree listed 762 tables, 406 with a recycle bin, 9 metadata tables and 68 functions. After the first start it loads in about 1 second.
- Double-click, the top 1,000 rows, the right-click menu, the filter and the arrow keys worked.
- Every example in the help ran: `bin.account`, `metadata.attribute`, `lastxdays` with `equserid`. `[on]('2025-01-01')` ran too.
- Format, one undo of it, F5, and closing an unsaved query worked. Both themes were looked at.
- Saving through the Windows dialog wrote the file with its mark and line ends. Opening was checked in a smoke test that answers the dialog, not through the Windows dialog itself.
- Row limits of 37 and 2,750 stopped there. A limit of 100,000 showed all 61,368 rows of `solutioncomponent` in 6 seconds, and stopped a `UNION ALL` of it at 100,000 rows in 10 seconds. The grid still scrolled to the last row at once.
- Closing the last query left none open, with the focus on **New Query**, and Ctrl+N opened one.
- Closing Query 1 and pressing Ctrl+N gave Query 1 again. A renamed query and an unsaved one came back after closing and reopening the tool, without running. A second tool tab started fresh. Coming back after Dyno quits is covered by the smoke test.
- After the second review: two tool tabs closed and reopened at once each got their own queries back, and work that was only looked at was not written again. Arabic text came back whole, the tree refreshed in 1.4 seconds, and the newest of 13 queries was in view. Refusing to save over a change made elsewhere is covered by the smoke test, with real files.
- The user ran the tool on an on-premises server and reported that it works. What was run there is not recorded.
- Not checked by itself: an on-premises server, where the Recycle Bin folder should be missing.

### Data changes

INSERT, UPDATE and DELETE on Dataverse tables (29 Dec 2026). This replaces "read-only" wherever the sections above say it. Engine statements below were read in the 10.6.2 source.

#### What Dataverse and the engine do

- The engine raises `PreInsert`, `PreUpdate` and `PreDelete` after it has read every row the statement will change, and waits for the handler. The count of the first change is therefore exact, and nothing has been sent yet. The counts of later statements can depend on the first, so nobody knows them at that moment.
- With batches, the engine goes on after an error in UPDATE and DELETE, and counts too many rows for INSERT. Dyno sets `BatchSize = 1`: one Create, Update or Delete per row, stopping at the first row that fails. This also keeps `CreateMultiple`, `UpdateMultiple`, `DeleteMultiple` and `BulkDelete` out.
- There is no transaction around a statement. Rows that were changed before an error or a stop stay changed.
- The engine ignores "does not exist" errors of UPDATE and DELETE, and counts a change by fixed ID without looking whether the record is there. Dyno counts what Dataverse answered to each request. The same codes also stand for a missing record in a lookup. Dyno goes on only when the error names the row's own ID, and reports every other one as the error of that row.
- The engine resends one kind of error (-2147188475) without end. Dyno handles repeats itself.
- Changing a status is an Update on most tables. A table with enforced status transitions, and lead, takes an `ExecuteTransaction` of Updates on one record.
- Some tables need other messages or mean something else, so Dyno refuses them with advice: `activitypointer`, `listmember`, `principalobjectaccess`, `solutioncomponent`, `audit`, `deleteditemreference`, DELETE on `solution`, UPDATE on `quote`, `salesorder` and `invoice` (the engine reopens and closes closed records), and the status of `incident` and `opportunity`. `importsequencenumber` cannot be set. The list is in `SqlChangeRules.cs`.
- INSERT without a column list and OUTPUT are not supported by the engine.

#### Safety

1. **Before running** (`SqlStaticCheck`): changes must be allowed for this query, UPDATE and DELETE need WHERE, and the table and columns must not be refused. EXEC, message functions, `OPENROWSET`, `EXECUTE AS`, dynamic SQL and hints stay refused, so plug-ins cannot be bypassed. Nothing runs when any statement of the script is refused.
2. **While running** (`SqlOrganizationService`, `SqlMessagePolicy`, `SqlChanges`): Create, Update, Delete and the one kind of `ExecuteTransaction` above pass only after the user confirmed the run, only while a statement that the script names is running, only for its operation and table, only as many times as the rows it covers, and only with known parameters. Everything else is refused, also inside a batch.

| Question | Decision |
| --- | --- |
| Environment | A run keeps the environment it started on. The question shows that environment's URL. An answer that comes with another connection is refused |
| How often to ask | Once per execution, before the first row is sent. The answer is for every statement and every pass of a loop in that run, and for nothing after it. The user decided this on 29 Dec 2026: asking per statement meant a question per row for scripts with one statement per record |
| Row limit | 10,000 rows for one statement, also after the question was answered. There is no limit for a whole run |
| Time limit | Waiting for an answer, and changing rows, do not count toward the 5 minutes. The limits on reading never cut a statement off partway. They still count between statements, so a script whose changes need more than 500 reads stops there and says what was changed |
| No answer | After 10 minutes the query stops without changing anything |
| Refused | The query stops there. It has changed nothing |
| Sign-in runs out | Dyno waits for the newer token and sends the row again, because Dataverse had not taken it |
| Service protection limits | Dyno waits as long as Dataverse asks and sends the row again |
| Connection lost during a row | Not sent again, because Dataverse may have taken it. The report says that this one row may or may not be changed |
| Stop | Waits up to 30 seconds for the row that is on its way, then ends. The request to stop does not wait for a new sign-in, and is sent up to 5 times. When none arrives, a message says that the query is still running |
| Query tab, tool tab or an update during a change | Dyno asks. **Stop the change** stops it at once, before any question about unsaved SQL. A change counts as running from the moment it is allowed until the query ends, also between two statements. The question about a change that has not started counts as no |
| Dyno closed during a change | A Windows message asks. Closing stops the change |
| The app is gone without closing | The change stops with the sidecar |

`POST /api/sql-query/queries/{id}/confirm` takes `{ confirmationId, allow }`. It answers 200, 404 for a query that is not there or belongs to another connection, and 409 when the query no longer waits for that question.

#### UX

- **Allow changes** is a switch in the toolbar, off for each new or reopened query, and off again when the environment changes. It is never saved.
- Off, a script with a change is not run: "This query changes data", with **Allow changes** in the message. That turns the switch on. It does not run the query.
- The question is titled "Update 1,200 rows?" and lists environment with address, table, rows and line. Then: "Dyno changes the rows one by one, with your permissions. Plug-ins, workflows and flows run for each row. There is no undo." DELETE adds: "Deleting a record can also delete records related to it." Changes of more than a minute add an estimate, from the speeds measured below.
- For a script with several changes or a loop, the title is "Run all changes in this query?". It lists the first change with its rows, and the others by operation and table with the number of statements. It says that Dyno does not ask again during this run, and that the rows of later changes are only known when they run. The button is **Run all changes**.
- The buttons are **Cancel** and the change itself, such as **Update 1,200 rows**. Cancel has the focus, so the Enter that ran the query does not confirm.
- On production, or an environment whose kind Dyno does not know, the number of rows must be typed first. For a script, that is the number of the first change.
- While it runs: "Updating Account (account), 55 of 300 rows", with "(120 changed before)" after earlier statements, and "120 rows changed so far" between two.
- After an error or a stop, **What the query changed** says "Updated 55 of 300 rows in Account (account). 245 were not updated." Statements that did the same to the same table are added up. The Messages tab has one line for each.
- Closing during a change: "Stop changing data?", with **Keep running** and **Stop the change**.
- A query in the background that waits for an answer shows "?" on its tab. The question opens when the query is shown.

#### Shared changes

- `shared/workspace/closeGuards.ts`: a tool can hold its tab, an update and the window open. `closeQuestion.ts` asks in the main process, and the sidecar now stops on `will-quit`, after the window agreed to close.

#### Known limits

- With a join, one record can be in the rows more than once. The count is then changes, not different records.
- A row that somebody else deleted after the count is reported as not changed.

#### Verified in AB400 · dev, data changes

In the development build, on a table and solution made for this and removed afterwards:

- INSERT without the switch was refused. With it, Cancel changed nothing, and confirming created 5 rows.
- UPDATE without WHERE, a bypass hint and EXEC were refused before running.
- An UPDATE that broke an alternate key on its second row said 1 of 5 changed. Dataverse had 1 changed.
- INSERT of 300 rows from a metadata query took 34 seconds. Stopping an UPDATE said 55 of 300, and Dataverse had 55.
- One question per execution: 5 single-row INSERT statements, an INSERT in a loop of 10, 6 UPDATE statements with a DELETE, and 2 DELETE statements each asked once. **Cancel** changed nothing. When the sixth UPDATE failed, the DELETE after it did not run, and the report said 5 of 6 rows.
- Closing the query tab and the tool tab asked. **Keep running** went on. **Stop the change** left 48 changed rows, which did not grow.
- Closing Dyno asked. **Keep Dyno open** went on, and closing ended the app and the sidecar. The answers to the Windows message were given by a script.
- Status, owner, a join, and a WHERE that finds nothing worked.
- A lookup set to a contact that does not exist failed with "Entity 'Contact' With Id = … Does Not Exist" and 0 of 1 changed.
- **Stop the change** on a query with unsaved SQL stopped it while "Save changes?" was open: 13 of 60 changed, and Dataverse had 13.
- DELETE of 303 rows took 93 seconds: about 200 rows a minute, against about 500 for INSERT and UPDATE.

Not checked live: the typed confirmation on production, a sign-in that runs out during a question or change (it takes about an hour), service protection limits, and tables with special status rules. Tests on fakes cover them. On-premises was not checked, because only the sandbox may be used.
