# Many-to-Many Migration — implementation plan

Issue: https://github.com/AbdallahNagy/Dyno/issues/233

Copies N:N relationship associations (rows of an intersect table such as `systemuserroles`, `teammembership`, or a custom `new_x_y` table) from one source environment to one or more target environments. It works like Data Migration (`desktop/src/ui/tools/data-migration`): pick a relationship, narrow it with FetchXML filters, preview, run against several targets. It never creates or updates records, only links.

- Tool id: `many-to-many-migration`
- Title: `Many-to-Many Migration`
- Catalog summary (≤ 48 chars): `Copy N:N links between environments.`
- Catalog description: `Copy many-to-many associations, such as user roles or custom N:N links, from one environment to several others, with filters, a preview, and per-target results.`
- Sidecar namespace/folder: `api/Dyno/Dyno.Api/Tools/ManyToManyMigration/` (`Dyno.Api.Tools.ManyToManyMigration`)
- Route prefix: `/api/many-to-many`
- Renderer folder: `desktop/src/ui/tools/many-to-many-migration/`

Read before starting: `AGENTS.md`, `desktop/AGENTS.md`, `desktop/src/ui/tools/AGENTS.md`, `api/Dyno/Dyno.Api.Tests/AGENTS.md`, `desktop/docs/tool-building-pipeline.md` ("Public listing", "Unreleased tools", "Website tool page"), and the whole Data Migration tool on both sides. Copy its patterns; do not invent new ones.

## What it does

1. Source connection (the tab connection, `useTabConnection`) and one or more target connections, chosen with the same connections bar as Data Migration.
2. A searchable list of the source's N:N relationships (system and custom): schema name, both tables, intersect table, Custom/System badge.
3. Optional FetchXML filter on the first table, the second table, or both. Empty filter = every association.
4. Preview: the matching pairs (display name of both records) and their count, paged. With a target selected, the preview also shows that target's plan: to associate, already linked, record not found in target, and (when disassociate is on) to disassociate.
5. Options: **Associate** (on by default) and **Disassociate** (off by default; enabling it shows an explanation dialog; running it asks for a confirmed count per target).
6. Run: one job per target. Progress and results per target: associated, skipped (already linked), skipped (record not found in target), disassociated, failed, with reasons.

### Dataverse review

- **Listing relationships**: `RetrieveMetadataChangesRequest` with an `EntityQueryExpression` whose `Properties` are `LogicalName`, `DisplayName`, `PrimaryIdAttribute`, `PrimaryNameAttribute`, `ManyToManyRelationships`, and a `RelationshipQueryExpression` with criteria `RelationshipType == RelationshipType.ManyToManyRelationship` and properties `SchemaName`, `Entity1LogicalName`, `Entity2LogicalName`, `IntersectEntityName`, `Entity1IntersectAttribute`, `Entity2IntersectAttribute`, `IsCustomRelationship`, `IsManaged`, `RelationshipType`. Each N:N appears on both of its tables: de-duplicate by `SchemaName`. Return each table's display name and primary id/name attributes with it so later calls need no extra metadata reads. Sort by schema name.
- **One relationship on a connection** (run and plan, both source and target): `RetrieveRelationshipRequest { Name = schemaName }` → `ManyToManyRelationshipMetadata`, then `RetrieveEntityRequest { LogicalName, EntityFilters = EntityFilters.Entity }` for each table (once when self-referential) to get `PrimaryIdAttribute`/`PrimaryNameAttribute`. When the relationship is missing in a target (fault / `ObjectNotFound`), fail that target's job with: `The relationship <schema> does not exist in <target>. Import the solution that contains it first.` Also fail when the target's relationship links different tables than the source's.
- **Reading associations**: FetchXML on the intersect entity with only `Entity1IntersectAttribute` and `Entity2IntersectAttribute`, paged with `page` + `count` (5000 for runs/counts, the UI page size for preview) + `paging-cookie`. Never use `distinct` (no primary key back otherwise and paging misbehaves).
- **Filters**: each side's filter goes inside an inner `<link-entity>` from the intersect entity to that side's table: `name=<table> from=<table primary id> to=<EntityN IntersectAttribute> link-type="inner" alias="e1"|"e2"`. The user's `<filter>` elements go inside that link-entity, and the user's own `<link-entity>` elements are nested inside it too (strip `attribute`, `all-attributes`, `order` from them, as `DataMigrationFetchXml.CleanLink` does). Accept the same input shapes as Data Migration: `<filter>`/`<link-entity>` fragments, or full FetchXML whose `<entity name>` is that side's table. Write this parser in the new tool's own file (do not reference `Dyno.Api.Tools.DataMigration`; tools stay independent). The preview additionally adds each side's primary name attribute inside its link-entity (aliased) for display; if a table has no primary name attribute, show the id. When a side has no filter and the query is not a preview, do not add its link-entity.
- **Self-referential N:N** (`Entity1LogicalName == Entity2LogicalName`): the two link-entities have the same `name` but different `to` and aliases `e1`/`e2`. Treat a pair as unordered for every comparison (source de-duplication, "already linked" in the target, and disassociate diff): `(a,b)` equals `(b,a)`. `AssociateRequest`/`DisassociateRequest` must set `Relationship = new Relationship(schema) { PrimaryEntityRole = EntityRole.Referencing }`; for non-self-referential relationships leave `PrimaryEntityRole` null.
- **Matching**: records match by id on both sides, as in Data Migration. For each source chunk (200 pairs): query the target tables for which ids exist (`<condition attribute=primaryid operator="in">`, chunks of ≤ 200 values; for self-referential, one table, union of ids), and query the target intersect for existing links (`Entity1IntersectAttribute in (chunk ids1)` and `Entity2IntersectAttribute in (chunk ids2)`; for self-referential, also the reversed direction). Pair with a missing record → skipped, reason `Record not found in target: <table> <id>`. Already linked → skipped. Never create records.
- **Writing**: `ExecuteMultipleRequest` of `AssociateRequest` / `DisassociateRequest` (`Target = EntityReference(entity1, id1)`, `RelatedEntities = [EntityReference(entity2, id2)]`), batch size 200, `ContinueOnError = true`, `ReturnResponses = true`, sent with `CancellationToken.None` like `DataMigrationRun` (shutdown stops between batches). A fault whose message says the link already exists (duplicate key, e.g. error code `0x80040237` or "Cannot insert duplicate key") counts as skipped-already-linked, not failed. Every other fault is recorded with the pair `id1 ↔ id2` and the fault message (`InnerFault?.Message ?? Message`).
- **Disassociate scope**: target links of the relationship that match the same filters evaluated **on the target** (the filter is applied to the target intersect query), minus the source pairs (unordered for self-referential). Runs last, so a run that fails earlier removes nothing. Guard exactly like `MigrationPlan.DeleteBlockedReason`: not confirmed → blocked; source has 0 pairs and target has some to remove → blocked; more to remove than confirmed → blocked with a message that says to open Preview again. Blocked counts as one failure against no pair.
- **Known limits** (report faults; do not special-case): some system relationships reject `Associate` (for example `teammembership_association` on access teams, which need `AddUserToRecordTeamRequest`). Security role ids differ between environments for roles in child business units, so those pairs show as "record not found in target".

### UX

One sentence: Copy many-to-many associations, such as user roles or custom N:N links, from one environment to several others, with filters, a preview, and per-target results.

Layout, rendered through `ToolSurface` (`className="gap-4"`), matching Data Migration:

- **Top row** (flex, wraps): left the shared `ConnectionsBar` (source select → target chips → Add). Right an options cluster like `MigrationOptions`: `Associate` checkbox (default on), `Disassociate` switch (default off; turning it on opens an explanation dialog like `EnableDeleteDialog`), `Preview` button (disabled until a relationship is selected), primary `Run on N targets` button (registered with `usePrimaryAction`; label `Run on <target name>` for one target, `Running…` while any job is active).
- When Disassociate is on: a danger `Alert` explaining that target links within the filters that are not in the source are removed, and that with no filters this means every link of the relationship.
- **Body**: resizable split (`react-resizable-panels`, as Data Migration). Left: relationship list with `SearchInput` (matches schema name, either table logical/display name, intersect name), rows showing schema name, `Table A ↔ Table B` (display names), intersect name in muted text, `Custom` badge; self-referential rows show a `Self` badge. Right: selected relationship details and two filter rows, one per side: `Filter <Table A display name>` / `Filter <Table B display name>` (for self-referential: `First <table>` / `Second <table>` with the intersect attribute names), each showing `No filter` or `Filter set` with Edit and Clear buttons that open the shared FetchXML filter modal. Below that, a per-target results table once anything has run: Target, State badge, Associated, Already linked, Not found, Disassociated, Failed, and a details disclosure listing errors (pair + message). A failed/partial target row has a `Retry` button.
- **Preview modal**: pairs table (Table A name, Table B name, ids on hover/tooltip), pager (Next/Previous using paging cookie), total count. A target `Select` (targets only); when a target is chosen, show its plan counts above the table: to associate, already linked, record not found, and to disassociate when that option is on. Use `DataTable` from `shared/ui`.
- **Run**: clicking the primary action starts every pending target. If Disassociate is on, first open a confirm dialog that loads `/plan` for each target and lists `<target>: N links will be removed` (with the first 1000 pairs in a scrollable list); Confirm starts the runs with each target's confirmed count. Targets are started in the user's order; each gets its own job; a failed start or failed job on one target does not stop the others.
- **Status bar**: `useToolStatus` with a compact item (`Many-to-Many: 2 of 3 targets done`, spinner while running).
- Changing source, relationship, filters, or options invalidates previous results (settings key, as `settingsKey` in Data Migration's `model/targetRun.ts`).
- Colors only through theme tokens (`desktop/.agents/skills/ui-colors/SKILL.md`). Use shared UI from `desktop/src/ui/shared/ui`. Show connection `displayName`, never an id.

## Shared UI moves (behavior-preserving for Data Migration)

Move these out of `data-migration` so both tools use them; update Data Migration's imports; its existing tests must pass unchanged (only import paths may change):

1. `components/FilterModal.tsx` → `desktop/src/ui/shared/ui/FetchXmlFilterModal.tsx`, exported from `shared/ui/index.ts` as `FetchXmlFilterModal`. Add optional props `title` (default `"FetchXML Filter"`) and `hint` (default the current text) so Data Migration renders exactly what it renders today.
2. `components/ConnectionsBar.tsx` → `desktop/src/ui/shared/ui/ConnectionsBar.tsx` (or `shared/connections/` if that is the cleaner fit; it must not import any tool). Make it generic: props `connections`, `sourceId`, `onSourceChange`, `targetIds: string[]`, `targetsLabel: string` (the caller computes e.g. `Targets · 1 of 2 migrated`), `renderTarget(id, index) => ReactNode`, `onAddTarget`. Data Migration keeps its private `TargetChip` and passes it through `renderTarget`, with the same label text it shows today. The new tool writes its own small private target chip (name, state badge, remove button).

Do not move `MigrationRunBanner`, `TargetChip`, or job types; the new tool has its own.

## Sidecar design (`Tools/ManyToManyMigration/`)

Mirror `Tools/DataMigration` file by file, with this tool's own types (no references to the DataMigration namespace):

- `ManyToManyClient.cs`: `IManyToManyClient { RetrieveMultipleAsync(QueryBase, ct); ExecuteAsync(OrganizationRequest, ct) }` + `DataverseManyToManyClient` (owns and disposes the SDK client).
- `ManyToManyRelationship.cs`: record `ManyToManyRelationshipInfo(SchemaName, Entity1, Entity2, IntersectEntity, Entity1IntersectAttribute, Entity2IntersectAttribute, IsCustom, IsManaged)` with `SideInfo(LogicalName, DisplayName, PrimaryIdAttribute, PrimaryNameAttribute)` for each table, `IsSelfReferential`; static `ListAsync(client, ct)` and `GetAsync(client, schemaName, ct)` (throws `RelationshipNotFoundException` with the clear message).
- `ManyToManyFetchXml.cs`: filter parsing; `BuildPairs(relationship, filter1, filter2, page, count, pagingCookie, includeNames)`; `BuildExistingIds(table, primaryId, ids)`; `BuildExistingLinks(relationship, ids1, ids2)`. Pure, unit-tested.
- `AssociationPair.cs`: `readonly record struct AssociationPair(Guid Id1, Guid Id2)` with `Key(bool selfReferential)` that orders the two ids when self-referential, so a `HashSet` compares unordered pairs.
- `ManyToManyReader.cs`: `PagesAsync(...)` yielding pages of pairs (with names when asked), `CountAsync`, `ExistingIdsAsync`, `ExistingLinksAsync`, `AllPairKeysAsync` (for the disassociate diff).
- `ManyToManyPlan.cs`: pure decisions: `Classify(pair, existingIds1, existingIds2, existingLinks, selfRef)` → `Associate | AlreadyLinked | MissingRecord(side)`; `ToDisassociate(targetKeys, sourceKeys)`; `DisassociateBlockedReason(options, sourceCount, toRemove)`; `IsDuplicateFault(fault)`.
- `ManyToManyOptions` record: `(bool Associate, bool Disassociate, int? ConfirmedDisassociateCount)`. `ManyToManyRequest(SchemaName, Entity1Filter, Entity2Filter, Options)`.
- `ManyToManyProgress.cs`: like `MigrationProgress` (one lock, `Snapshot()` copy). Counters: `Total`, `Processed`, `Associated`, `AlreadyLinked`, `NotFound`, `Disassociated`, `Failed`; errors `(Pair, Message)` where Pair is `"<id1> ↔ <id2>"` or `"N/A"`.
- `ManyToManyJob.cs`: job, `IManyToManyJobStore`, `InMemoryManyToManyJobStore` (copy of the migration store).
- `ManyToManyJobRunner.cs`: `BackgroundService` like `MigrationJobRunner`; runs one job at a time.
- `ManyToManyRun.cs`: like `DataMigrationRun` (closes both clients, never throws, reports close errors the same way). Steps: get relationship on source and target (target missing → fail with the clear message); count source pairs → `SetTotal`; if Associate: page source pairs (5000), de-duplicate unordered when self-referential, process in chunks of 200 (existing ids, existing links, classify, `ExecuteMultiple` associate); if Disassociate: collect source keys (all, filtered on source), target keys (filtered on target), diff, guard, `AddToTotal`, batch disassociate.
- `Dtos/`: `PreviewPairsRequest(SchemaName, Entity1Filter?, Entity2Filter?, PageSize = 50, PagingCookie?, Page = 1)`, `PairCountRequest(SchemaName, Entity1Filter?, Entity2Filter?)`, `TargetPlanRequest(SchemaName, Entity1Filter?, Entity2Filter?, bool Disassociate)`, `RunManyToManyRequest(SchemaName, Entity1Filter?, Entity2Filter?, bool Associate, bool Disassociate, int? ConfirmedDisassociateCount)`.
- `ManyToManyEndpoints.cs` (`MapManyToManyMigrationEndpoints`), all under `/api/many-to-many`, using `DataverseContextFilter` (and `DataverseTargetContextFilter` where a target is used), errors as `BadRequest(new { error = DataverseErrorFormatter.Format(ex) })` like `PreviewEndpoints`:
  - `GET /relationships` → `[{ schemaName, entity1: {logicalName, displayName}, entity2: {...}, intersectEntity, entity1IntersectAttribute, entity2IntersectAttribute, isCustom, isManaged, isSelfReferential }]`
  - `POST /preview` → `{ pairs: [{ id1, name1, id2, name2 }], pagingCookie, moreRecords }`
  - `POST /count` → `{ count }`
  - `POST /plan` (target) → `{ sourceCount, toAssociate, alreadyLinked, notFound, toDisassociate, disassociations: [{ id1, name1, id2, name2 }] (first 1000) }`. `toDisassociate` is 0 and the list empty when `disassociate` is false.
  - `POST /run` (target) → `{ jobId }`. 400 when neither Associate nor Disassociate; 400 when Disassociate without `ConfirmedDisassociateCount`.
  - `GET /jobs/{jobId:guid}` → `{ status, processed, total, associated, alreadyLinked, notFound, disassociated, failed, errors: [{ pair, message }] }` (lower-case status as in Data Migration).
- `Program.cs`: register the store singleton, the hosted runner, and map the endpoints next to the Data Migration lines.

## Renderer design (`desktop/src/ui/tools/many-to-many-migration/`)

- `tool.ts` (`defineTool`, `allowMultipleInstances: true`, `showInActivityBar: true`), `many-to-many-migration-icon.svg` (simple two-nodes-with-crossed-links icon in the same style/size/stroke as `data-migration-icon.svg`), `ManyToManyMigration.tsx` (wraps the page in `ToastProvider` like Data Migration).
- `api/`: `useRelationships(connectionId)`, `usePreviewPairs(...)`, `usePairCount(...)`, `useTargetPlan(...)`, `useStartRun()`, `useRunJobs(jobIds)` (`useQueries`, poll every 1000 ms while queued/running). All through `shared/api/client` with `meta: { connectionId, targetConnectionId }` exactly as `useMigrationJob.ts` does.
- `model/`: `runState.ts` (settings key, `targetState(job)`, `nextPendingTargets`, summary text such as `12 associated · 3 already linked · 1 not found · 0 failed`), `relationshipSearch.ts` (search matcher). Pure and unit-tested.
- `components/`: `RelationshipListPanel`, `RelationshipDetails` (filters), `RunOptions`, `TargetChip`, `TargetResultsTable`, `PreviewModal`, `DisassociateDialogs` (enable + confirm).
- Registry: add `manyToManyMigrationTool` to `desktop/src/ui/tools/registry.tsx` in alphabetical id order (after `fetchxml-tester`, before `plugin-registration`).
- Catalog: add the entry to `desktop/src/ui/tools/publicCatalog.ts` at the matching position with `unreleased: true`; then run `node scripts/sync-readme-tools.mjs` from the repo root.

## Website and changelog

- `website/src/content/tools/many-to-many-migration.md`, modeled on `data-migration.md` (frontmatter `seoTitle` ≤ ~65 chars ending `| Dyno`, `seoDescription` 140–160 chars, 3–6 `features`; omit `xrmToolBoxEquivalent`). Sections: what it is for, how filters/preview/associate/disassociate work, multiple targets, `## When to use it` (copy user role assignments to a new environment, keep custom N:N configuration links in step, re-link after a data migration). Mention that records must already exist in the target with the same ids (run Data Migration first).
- `CHANGELOG.md` under `## [Unreleased]` → `### Added`: one bold-lead bullet `**Many-to-Many Migration.**` describing the tool in the house style.

## Tests

Sidecar, new folder `api/Dyno/Dyno.Api.Tests/Tools/ManyToManyMigration/` with its own `Support/` fakes (copy the approach of `Tools/DataMigration/Support/FakeDataverse.cs` and `MigrationApi.cs`; do not reference them):
- `ManyToManyFetchXmlTests`: no filters; filter on side 1, side 2, both; full-FetchXML filter input; nested link-entity cleaned; self-referential aliases and `to` attributes; preview adds names; invalid filter throws `ArgumentException`.
- `ManyToManyPlanTests`: classify associate / already linked / missing side 1 / missing side 2; self-referential reversed pair counts as linked; disassociate diff (ordered and unordered); blocked reasons; duplicate fault detection.
- `ManyToManyRunTests` against the fake client: associates only missing links; skips existing; reports not-found; records faults per pair and continues; duplicate fault → already linked; target relationship missing → job failed with the clear message; disassociate removes only in-scope extra links; blocked when count exceeds confirmed; self-referential sets `PrimaryEntityRole.Referencing`; connections closed.
- `ManyToManyProgressTests` and `ManyToManyRoutesTests` (400 cases, job status shape, 404 for unknown job).

Renderer, in `desktop/src/ui/tools/many-to-many-migration/tests/renderer/` (model after `data-migration/tests/renderer/*`):
- model tests (`runState`, `relationshipSearch`);
- API hook tests (request paths, bodies and connection meta);
- a flow test: choose relationship → set a filter → preview shows pairs and count → run on two targets starts two jobs → per-target results render; disassociate requires the confirm dialog and sends each target's confirmed count; a failed start on one target still starts the other.
- Shared: tests for `FetchXmlFilterModal` and the generic `ConnectionsBar` next to existing shared UI tests; all existing Data Migration tests still pass.

## Verification (must all pass before reporting done)

- `dotnet build api/Dyno/Dyno.sln` and `dotnet test api/Dyno/Dyno.Api.Tests` (run the new namespace and DataMigration namespace at least; full suite if time allows).
- From `desktop/`: `npm run check` (or `npm test`, `npm run lint`, `npm run build`). `desktop/test/publicCatalog.test.ts` must pass.
- `node scripts/sync-readme-tools.mjs` run, README diff included.
- `pnpm build` from `website/` when available.

## Out of scope

- Creating or updating records; mapping records by anything other than id.
- Cancelling a running job; scheduling; exporting results.
- Special handling for team membership or access teams beyond reporting the fault.
