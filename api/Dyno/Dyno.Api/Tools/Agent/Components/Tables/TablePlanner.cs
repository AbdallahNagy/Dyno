using System.Text.Json.Nodes;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Dyno.Api.Tools.Agent.Components.Processes;
using Dyno.Api.Tools.Agent.Kernel;
using Dyno.Api.Tools.PolymorphicLookup;
using static Dyno.Api.Tools.Agent.Components.Tables.TableColumns;

namespace Dyno.Api.Tools.Agent.Components.Tables;

/// <summary>
/// Plans table_apply: compares a table spec with the environment and lists the steps that make them match, in the
/// order they must run: the table, then each column in spec order (its options right after it), then many-to-many
/// relationships, then keys. It only reads. Nothing the spec leaves out is removed, labels are compared in the base
/// language only, and a change Dataverse does not allow becomes a blocked step with the reason.
/// </summary>
public sealed class TablePlanner(Func<TimeSpan, CancellationToken, Task>? delay = null, TimeSpan? keyWait = null)
    : IComponentPlanner<TableApplySpec>
{
    public const string Family = "table";

    /// <summary>File storage, which file and image columns need. Online has it; older on-premises versions do not.</summary>
    public const string FileStorageTable = "fileattachment";

    private static readonly TimeSpan KeyPollInterval = TimeSpan.FromSeconds(5);
    private readonly Func<TimeSpan, CancellationToken, Task> delay = delay ?? Task.Delay;
    private readonly TimeSpan keyWait = keyWait ?? TimeSpan.FromMinutes(5);

    public static string LockKey(string logicalName) => $"entity:{logicalName}";

    public async Task<Plan> PlanAsync(TableApplySpec spec, PlanContext context, CancellationToken ct)
    {
        TableSpecRules.Validate(spec);
        var solution = await context.SolutionAsync(spec.Solution, ct);
        var language = await context.BaseLanguageAsync(ct);
        var table = spec.Table.SchemaName.ToLowerInvariant();
        var current = await context.Metadata.TableAsync(table, ct);
        var run = new Run(spec, context, solution, language, table, current, delay);

        if (current is null) run.NewTable();
        else run.UpdateTable();
        run.StatusReasons();

        foreach (var (column, index) in (spec.Columns ?? []).Select((c, i) => (c, i)))
            await run.ColumnAsync(column, index, ct);
        foreach (var relationship in spec.ManyToMany ?? [])
            await run.ManyToManyAsync(relationship, ct);
        foreach (var key in spec.Keys ?? [])
            run.Key(key, this);
        if (spec.DuplicateRules is { Count: > 0 } rules)
            await run.DuplicateRulesAsync(rules, ct);
        if (spec.BusinessRules is { Count: > 0 } businessRules)
            await run.BusinessRulesAsync(businessRules, ct);

        if (current?.IsCustomizable is { Value: false }) run.BlockAll($"Table {table} is managed and not customizable.");
        return new Plan(run.Steps, run.Warnings, [LockKey(table)]);
    }

    /// <summary>Waits until a key's index is active. A failed index fails the step; a slow one is left to finish.</summary>
    internal async Task WaitForKeyAsync(IAgentClient client, string table, string key, CancellationToken ct)
    {
        var deadline = DateTime.UtcNow + keyWait;
        while (true)
        {
            EntityKeyIndexStatus? status = null;
            try
            {
                var response = (RetrieveEntityKeyResponse)await client.ExecuteAsync(
                    new RetrieveEntityKeyRequest { EntityLogicalName = table, LogicalName = key }, ct);
                status = response.EntityKeyMetadata?.EntityKeyIndexStatus;
            }
            catch (Exception ex) when (RetryPolicy.FindFault(ex) is { } fault && RetryPolicy.ServiceProtectionCodes.Contains(fault.ErrorCode))
            {
                // Throttled while polling: the key is already created, so keep waiting instead of failing the step.
            }

            if (status == EntityKeyIndexStatus.Active) return;
            if (status == EntityKeyIndexStatus.Failed)
            {
                throw new AgentProblemException(new AgentProblem(StatusCodes.Status502BadGateway, "DataverseFault",
                    $"The index of key {key} failed, usually because rows have the same values in its columns. Fix the rows and apply again; the key is then reactivated."));
            }

            if (DateTime.UtcNow >= deadline) return;
            await delay(KeyPollInterval, ct);
        }
    }

    /// <summary>The state of one plan as it is built.</summary>
    private sealed class Run(
        TableApplySpec spec, PlanContext context, SolutionContext solution, int language, string table, EntityMetadata? current,
        Func<TimeSpan, CancellationToken, Task> delay)
    {
        public List<PlanStep> Steps { get; } = [];

        public List<string> Warnings { get; } = [];

        private readonly HashSet<string> newColumns = new(StringComparer.OrdinalIgnoreCase);

        private IReadOnlyList<PublishTarget> Publish => [new PublishTarget(PublishKind.Entity, table)];

        private void CheckPrefix(string schemaName)
        {
            if (solution.CheckSchemaName(schemaName) is { } problem) throw new AgentProblemException(problem);
        }

        // ── Table ────────────────────────────────────────────────────────────

        public void NewTable()
        {
            var definition = spec.Table;
            CheckPrefix(definition.SchemaName);
            if (string.IsNullOrWhiteSpace(definition.DisplayName) || string.IsNullOrWhiteSpace(definition.PluralName))
                throw TableSpecRules.Invalid($"Table {table} does not exist yet; a new table needs table.displayName and table.pluralName.");

            var primarySchema = definition.PrimaryName?.SchemaName ?? $"{solution.Prefix}_Name";
            CheckPrefix(primarySchema);
            var primaryDisplay = definition.PrimaryName?.DisplayName ?? "Name";
            var primaryLength = definition.PrimaryName?.MaxLength ?? 100;
            var ownership = definition.Ownership ?? TableOwnership.User;
            newColumns.Add(primarySchema);

            var entity = new EntityMetadata
            {
                SchemaName = definition.SchemaName,
                DisplayName = Labels.Make(definition.DisplayName!, language),
                DisplayCollectionName = Labels.Make(definition.PluralName!, language),
                OwnershipType = ownership == TableOwnership.User ? OwnershipTypes.UserOwned : OwnershipTypes.OrganizationOwned,
                IsActivity = false,
            };
            // On-premises a new table has duplicate detection off, and then refuses its own rules.
            var duplicateDetection = definition.DuplicateDetection ?? (spec.DuplicateRules is { Count: > 0 } ? true : null);
            if (definition.Description is { } description) entity.Description = Labels.Make(description, language);
            if (definition.AuditEnabled is { } audit) entity.IsAuditEnabled = new BooleanManagedProperty(audit);
            if (definition.ChangeTracking is { } tracking) entity.ChangeTrackingEnabled = tracking;
            if (definition.AccessTeams is { } accessTeams) entity.AutoCreateAccessTeams = accessTeams;
            if (definition.QuickCreate is { } quickCreate) entity.IsQuickCreateEnabled = quickCreate;
            if (duplicateDetection is { } duplicates) entity.IsDuplicateDetectionEnabled = new BooleanManagedProperty(duplicates);
            if (definition.MailMerge is { } mailMerge) entity.IsMailMergeEnabled = new BooleanManagedProperty(mailMerge);
            if (definition.Connections is { } connections) entity.IsConnectionsEnabled = new BooleanManagedProperty(connections);
            if (definition.Queues is { } queues) entity.IsValidForQueue = new BooleanManagedProperty(queues);

            var request = new CreateEntityRequest
            {
                Entity = entity,
                PrimaryAttribute = new StringAttributeMetadata
                {
                    SchemaName = primarySchema,
                    RequiredLevel = new AttributeRequiredLevelManagedProperty(AttributeRequiredLevel.ApplicationRequired),
                    MaxLength = primaryLength,
                    FormatName = StringFormatName.Text,
                    DisplayName = Labels.Make(primaryDisplay, language),
                },
                HasNotes = definition.Notes ?? false,
                HasActivities = definition.Activities ?? false,
            };

            var detail = new List<string>
            {
                $"{Quote(definition.DisplayName)} / {Quote(definition.PluralName)}",
                $"ownership {ownership.ToString().ToLowerInvariant()}",
                $"primary name {primarySchema.ToLowerInvariant()} {Quote(primaryDisplay)} max length {primaryLength}",
            };
            if (definition.Description is { } text) detail.Add($"description {Quote(text)}");
            if (definition.AuditEnabled is { } auditOn) detail.Add($"audit {OnOff(auditOn)}");
            if (definition.ChangeTracking is { } trackingOn) detail.Add($"change tracking {OnOff(trackingOn)}");
            foreach (var (name, on) in new[]
            {
                ("access teams", definition.AccessTeams), ("quick create", definition.QuickCreate), ("duplicate detection", duplicateDetection),
                ("mail merge", definition.MailMerge), ("connections", definition.Connections), ("queues", definition.Queues),
            })
            {
                if (on is { } value) detail.Add($"{name} {OnOff(value)}");
            }

            detail.Add($"notes {OnOff(definition.Notes ?? false)}");
            detail.Add($"activities {OnOff(definition.Activities ?? false)}");

            Steps.Add(new PlanStep { Op = "createTable", Target = table, Detail = string.Join(", ", detail), Request = request, Publishes = Publish });
        }

        public void UpdateTable()
        {
            var definition = spec.Table;
            var existing = current!;
            var changes = new List<string>();
            var blocked = new List<string>();
            var update = new EntityMetadata { LogicalName = table, MetadataId = existing.MetadataId };
            var request = new UpdateEntityRequest { Entity = update, MergeLabels = true };

            if (definition.Ownership is { } ownership)
            {
                var wanted = ownership == TableOwnership.User ? OwnershipTypes.UserOwned : OwnershipTypes.OrganizationOwned;
                if (existing.OwnershipType is { } owned && owned != wanted)
                    blocked.Add($"The ownership of {table} is {(owned == OwnershipTypes.UserOwned ? "user" : "organization")} and is fixed once created.");
            }

            var renameBlocked = existing.IsRenameable is { Value: false };
            if (definition.DisplayName is { } display && !Labels.Matches(existing.DisplayName, display, language))
            {
                if (renameBlocked) blocked.Add($"Table {table} cannot be renamed (managed property).");
                changes.Add($"display name {Quote(Labels.Text(existing.DisplayName, language))} → {Quote(display)}");
                update.DisplayName = Labels.Make(display, language);
            }

            if (definition.PluralName is { } plural && !Labels.Matches(existing.DisplayCollectionName, plural, language))
            {
                if (renameBlocked) blocked.Add($"Table {table} cannot be renamed (managed property).");
                changes.Add($"plural name {Quote(Labels.Text(existing.DisplayCollectionName, language))} → {Quote(plural)}");
                update.DisplayCollectionName = Labels.Make(plural, language);
            }

            if (definition.Description is { } description && !Labels.Matches(existing.Description, description, language))
            {
                changes.Add($"description {Quote(Labels.Text(existing.Description, language))} → {Quote(description)}");
                update.Description = Labels.Make(description, language);
            }

            if (definition.AuditEnabled is { } audit && (existing.IsAuditEnabled?.Value ?? false) != audit)
            {
                if (existing.IsAuditEnabled is { CanBeChanged: false }) blocked.Add($"Auditing of {table} cannot be changed (managed property).");
                changes.Add($"audit {OnOff(!audit)} → {OnOff(audit)}");
                update.IsAuditEnabled = new BooleanManagedProperty(audit);
            }

            if (definition.ChangeTracking is { } tracking && (existing.ChangeTrackingEnabled ?? false) != tracking)
            {
                if (existing.CanChangeTrackingBeEnabled is { Value: false }) blocked.Add($"Change tracking of {table} cannot be changed (managed property).");
                changes.Add($"change tracking {OnOff(!tracking)} → {OnOff(tracking)}");
                update.ChangeTrackingEnabled = tracking;
            }

            if (definition.Notes is { } notes && (existing.HasNotes ?? false) != notes)
            {
                if (!notes) blocked.Add($"Notes on {table} cannot be turned off once on.");
                changes.Add("notes off → on");
                request.HasNotes = true;
            }

            if (definition.Activities is { } activities && (existing.HasActivities ?? false) != activities)
            {
                if (!activities) blocked.Add($"Activities on {table} cannot be turned off once on.");
                changes.Add("activities off → on");
                request.HasActivities = true;
            }

            void Setting(bool? wanted, bool? now, bool? canChange, string name, bool oneWay, Action<bool> set)
            {
                if (wanted is not { } on || (now ?? false) == on) return;
                var title = char.ToUpperInvariant(name[0]) + name[1..];
                if (canChange == false) blocked.Add($"{title} of {table} cannot be changed (managed property).");
                if (oneWay && !on) blocked.Add($"{title} on {table} cannot be turned off once on.");
                changes.Add($"{name} {OnOff(!on)} → {OnOff(on)}");
                set(on);
            }

            Setting(definition.AccessTeams, existing.AutoCreateAccessTeams, null, "access teams", false, on => update.AutoCreateAccessTeams = on);
            Setting(definition.QuickCreate, existing.IsQuickCreateEnabled, null, "quick create", false, on => update.IsQuickCreateEnabled = on);
            Setting(definition.DuplicateDetection, existing.IsDuplicateDetectionEnabled?.Value, existing.IsDuplicateDetectionEnabled?.CanBeChanged,
                "duplicate detection", false, on => update.IsDuplicateDetectionEnabled = new BooleanManagedProperty(on));
            Setting(definition.MailMerge, existing.IsMailMergeEnabled?.Value, existing.IsMailMergeEnabled?.CanBeChanged,
                "mail merge", false, on => update.IsMailMergeEnabled = new BooleanManagedProperty(on));
            Setting(definition.Connections, existing.IsConnectionsEnabled?.Value, existing.IsConnectionsEnabled?.CanBeChanged,
                "connections", true, on => update.IsConnectionsEnabled = new BooleanManagedProperty(on));
            Setting(definition.Queues, existing.IsValidForQueue?.Value, existing.IsValidForQueue?.CanBeChanged,
                "queues", true, on => update.IsValidForQueue = new BooleanManagedProperty(on));

            if (blocked.Count > 0)
            {
                foreach (var reason in blocked.Distinct()) Steps.Add(PlanStep.Blocked("updateTable", table, reason));
            }
            else if (changes.Count > 0)
            {
                Steps.Add(new PlanStep { Op = "updateTable", Target = table, Detail = string.Join("; ", changes), Request = request, Publishes = Publish });
            }

            if (definition.PrimaryName is { } primary) PrimaryName(primary, existing);
        }

        // ── Duplicate detection rules ────────────────────────────────────────

        public async Task DuplicateRulesAsync(List<DuplicateRuleDefinition> rules, CancellationToken ct)
        {
            var existing = current is null ? [] : await Tables.DuplicateRules.ReadAsync(context.Client, table, ct);
            // newColumns also holds the primary name column of a table this spec creates.
            var adding = (spec.Columns ?? []).Select(c => c.SchemaName).Concat(newColumns);
            var published = existing.Count(r => r.Published && !rules.Any(w => string.Equals(w.Name.Trim(), r.Name, StringComparison.OrdinalIgnoreCase)));

            foreach (var wanted in rules)
            {
                var name = wanted.Name.Trim();
                var matching = wanted.MatchingTable?.Trim().ToLowerInvariant() ?? table;
                var matchingTable = matching == table ? current : await context.Metadata.TableAsync(matching, ct);
                if (matching != table && matchingTable is null) throw TableSpecRules.Invalid($"Duplicate rule '{name}': table {matching} does not exist.");
                if (current?.IsDuplicateDetectionEnabled is { Value: false } && spec.Table.DuplicateDetection != true)
                {
                    Steps.Add(PlanStep.Blocked("createDuplicateRule", name, $"Duplicate detection is off for {table}. Set duplicateDetection to true on the table in the same spec."));
                    continue;
                }

                if (matching != table && matchingTable?.IsDuplicateDetectionEnabled is { Value: false })
                {
                    Steps.Add(PlanStep.Blocked("createDuplicateRule", name, $"Duplicate detection is off for {matching}. Turn it on with table_apply first (duplicateDetection true)."));
                    continue;
                }

                var baseColumns = Tables.DuplicateRules.Columns(current, adding);
                var matchColumns = matching == table ? baseColumns : Tables.DuplicateRules.Columns(matchingTable, []);
                var conditions = wanted.Conditions.Select(c => (
                    Column: c.Column.Trim().ToLowerInvariant(),
                    Matching: (c.MatchingColumn ?? c.Column).Trim().ToLowerInvariant(),
                    Match: c.Match ?? DuplicateMatch.Exact,
                    c.Characters,
                    c.IgnoreBlank)).ToList();
                foreach (var condition in conditions)
                {
                    if (!baseColumns.Contains(condition.Column)) throw TableSpecRules.Invalid($"Duplicate rule '{name}': {table} has no column {condition.Column}.");
                    if (!matchColumns.Contains(condition.Matching)) throw TableSpecRules.Invalid($"Duplicate rule '{name}': {matching} has no column {condition.Matching}.");
                }

                var publish = wanted.Published ?? true;
                if (publish && ++published > Tables.DuplicateRules.MaxPublished)
                {
                    Steps.Add(PlanStep.Blocked("publishDuplicateRule", name,
                        $"{table} would have more than {Tables.DuplicateRules.MaxPublished} published duplicate rules, the most Dataverse allows. Set published false on one."));
                    continue;
                }

                var found = existing.FirstOrDefault(r => string.Equals(r.Name, name, StringComparison.OrdinalIgnoreCase));
                var text = string.Join("; ", conditions.Select(c => Tables.DuplicateRules.ConditionText(c.Column, c.Matching, c.Match, c.Characters, c.IgnoreBlank)));
                if (found is null)
                {
                    var detail = $"{table} ↔ {matching}: {text}";
                    if (wanted.CaseSensitive == true) detail += "; case sensitive";
                    if (wanted.ExcludeInactive == true) detail += "; skips inactive rows";
                    detail += publish ? "; published" : "; unpublished";
                    Steps.Add(new PlanStep
                    {
                        Op = "createDuplicateRule",
                        Target = name,
                        Detail = detail,
                        Action = async (step, token) =>
                        {
                            var rule = new Entity("duplicaterule")
                            {
                                ["name"] = name,
                                ["baseentityname"] = table,
                                ["matchingentityname"] = matching,
                            };
                            if (wanted.Description is { } description) rule["description"] = description;
                            if (wanted.CaseSensitive is { } caseSensitive) rule["iscasesensitive"] = caseSensitive;
                            if (wanted.ExcludeInactive is { } exclude) rule["excludeinactiverecords"] = exclude;
                            var id = await step.Client.CreateAsync(rule, token);
                            step.Ids.Add(id.ToString());
                            foreach (var c in conditions)
                                await step.Client.CreateAsync(Tables.DuplicateRules.Condition(id, c.Column, c.Matching, c.Match, c.Characters, c.IgnoreBlank), token);
                            if (publish) await Tables.DuplicateRules.PublishAsync(step.Client, id, name, delay, token);
                            await Tables.DuplicateRules.AddToSolutionAsync(step, id, token);
                        },
                    });
                    continue;
                }

                var changes = new List<string>();
                var update = new Entity("duplicaterule", found.Rule.Id);
                var currentDescription = found.Rule.GetAttributeValue<string>("description") ?? "";
                if (wanted.Description is { } newDescription && newDescription != currentDescription)
                {
                    changes.Add($"description {Quote(currentDescription)} → {Quote(newDescription)}");
                    update["description"] = newDescription;
                }

                var currentMatching = found.Rule.GetAttributeValue<string>("matchingentityname") ?? table;
                if (!string.Equals(currentMatching, matching, StringComparison.OrdinalIgnoreCase))
                {
                    changes.Add($"matching table {currentMatching} → {matching}");
                    update["matchingentityname"] = matching;
                }

                if (wanted.CaseSensitive is { } wantedCase && wantedCase != (found.Rule.GetAttributeValue<bool?>("iscasesensitive") ?? false))
                {
                    changes.Add($"case sensitive {OnOff(!wantedCase)} → {OnOff(wantedCase)}");
                    update["iscasesensitive"] = wantedCase;
                }

                if (wanted.ExcludeInactive is { } wantedExclude && wantedExclude != (found.Rule.GetAttributeValue<bool?>("excludeinactiverecords") ?? false))
                {
                    changes.Add($"skips inactive rows {OnOff(!wantedExclude)} → {OnOff(wantedExclude)}");
                    update["excludeinactiverecords"] = wantedExclude;
                }

                var stale = new List<Guid>();
                var create = new List<Entity>();
                var keep = new HashSet<Guid>();
                foreach (var c in conditions)
                {
                    var same = found.Conditions.FirstOrDefault(row =>
                        !keep.Contains(row.Id)
                        && string.Equals(row.GetAttributeValue<string>("baseattributename"), c.Column, StringComparison.OrdinalIgnoreCase)
                        && string.Equals(row.GetAttributeValue<string>("matchingattributename"), c.Matching, StringComparison.OrdinalIgnoreCase)
                        && (row.GetAttributeValue<OptionSetValue>("operatorcode")?.Value ?? 0) == (int)c.Match
                        && (!Tables.DuplicateRules.HasCharacters(c.Match) || row.GetAttributeValue<int?>("operatorparam") == c.Characters)
                        && (c.IgnoreBlank is null || (row.GetAttributeValue<bool?>("ignoreblankvalues") ?? false) == c.IgnoreBlank));
                    if (same is not null) keep.Add(same.Id);
                    else create.Add(Tables.DuplicateRules.Condition(found.Rule.Id, c.Column, c.Matching, c.Match, c.Characters, c.IgnoreBlank));
                }

                stale.AddRange(found.Conditions.Where(row => !keep.Contains(row.Id)).Select(row => row.Id));
                if (create.Count > 0 || stale.Count > 0) changes.Add($"conditions {text}");

                var republish = changes.Count > 0 && publish;
                if (changes.Count == 0 && publish == found.Published) continue;
                if (publish != found.Published) changes.Add(publish ? "publish" : "unpublish");
                var wasPublished = found.Published;
                var ruleId = found.Rule.Id;
                Steps.Add(new PlanStep
                {
                    Op = "updateDuplicateRule",
                    Target = name,
                    Detail = string.Join("; ", changes),
                    Action = async (step, token) =>
                    {
                        if (wasPublished) await Tables.DuplicateRules.UnpublishAsync(step.Client, ruleId, token);
                        if (update.Attributes.Count > 0) await step.Client.UpdateAsync(update, token);
                        foreach (var id in stale) await step.Client.DeleteAsync("duplicaterulecondition", id, token);
                        foreach (var row in create) await step.Client.CreateAsync(row, token);
                        if (publish) await Tables.DuplicateRules.PublishAsync(step.Client, ruleId, name, delay, token);
                        await Tables.DuplicateRules.AddToSolutionAsync(step, ruleId, token);
                    },
                });
            }
        }

        // ── Business rules ───────────────────────────────────────────────────

        public async Task BusinessRulesAsync(List<BusinessRuleDefinition> rules, CancellationToken ct)
        {
            var existing = current is null ? [] : await Tables.BusinessRules.ReadAsync(context.Client, table, ct);
            foreach (var wanted in rules)
            {
                var name = wanted.Name.Trim();
                var branches = Tables.BusinessRules.Branches(wanted, RuleColumnOf);
                var scope = wanted.Scope ?? BusinessRuleScope.AllForms;
                var active = wanted.Active ?? true;
                var found = existing.FirstOrDefault(r => string.Equals(r.Name, name, StringComparison.OrdinalIgnoreCase));
                var id = found?.Row.Id ?? Tables.BusinessRules.NewId(table, name);
                var xaml = Tables.BusinessRules.Write(id, table, branches, language);
                var clientData = Tables.BusinessRules.ClientData(id, branches, c => RuleColumnOf(c).Kind == RuleKind.Date, language);
                var summary = Tables.BusinessRules.Summary(branches);
                var triggerScope = scope == BusinessRuleScope.Entity ? Tables.BusinessRules.EntityScope : Tables.BusinessRules.FormScope;
                var scopeText = scope == BusinessRuleScope.Entity ? "entity (forms and server)" : "all forms";

                if (found is null)
                {
                    Steps.Add(new PlanStep
                    {
                        Op = "createBusinessRule",
                        Target = name,
                        Detail = $"{scopeText}; {summary}{(active ? "; activated" : "; left in draft")}",
                        Action = async (step, token) =>
                        {
                            var row = new Entity("workflow", id)
                            {
                                ["name"] = name,
                                ["type"] = new OptionSetValue(1),
                                ["category"] = new OptionSetValue(Tables.BusinessRules.Category),
                                ["mode"] = new OptionSetValue(Tables.BusinessRules.RealTimeMode),
                                ["scope"] = new OptionSetValue(4),
                                ["primaryentity"] = table,
                                ["processtriggerscope"] = new OptionSetValue(triggerScope),
                                ["languagecode"] = language,
                                ["xaml"] = xaml,
                                ["clientdata"] = clientData,
                            };
                            if (wanted.Description is { } description) row["description"] = description;
                            await step.Client.CreateAsync(row, token);
                            step.Ids.Add(id.ToString());
                            await Tables.BusinessRules.AddToSolutionAsync(step, id, token);
                            if (active) await Tables.BusinessRules.SetStateAsync(step.Client, id, activate: true, token);
                        },
                    });
                    continue;
                }

                if (found.Managed)
                {
                    Steps.Add(PlanStep.Blocked("updateBusinessRule", name, $"Business rule {name} is managed; change it in its source environment."));
                    continue;
                }

                var reading = Tables.BusinessRules.Read(found.Row.GetAttributeValue<string>("xaml") ?? "");
                var changes = new List<string>();
                var update = new Entity("workflow", id);
                if (reading.Problems.Count > 0 || !Tables.BusinessRules.Same(reading.Branches, branches))
                {
                    changes.Add(reading.Problems.Count > 0
                        ? $"replaces logic table_apply cannot read ({string.Join(" ", reading.Problems)}) with: {summary}"
                        : $"logic: {summary}");
                    update["xaml"] = xaml;
                    update["clientdata"] = clientData;
                }

                var currentDescription = found.Row.GetAttributeValue<string>("description") ?? "";
                if (wanted.Description is { } newDescription && newDescription != currentDescription)
                {
                    changes.Add($"description {Quote(currentDescription)} → {Quote(newDescription)}");
                    update["description"] = newDescription;
                }

                if (found.Mode != Tables.BusinessRules.RealTimeMode)
                {
                    changes.Add("background → real-time");
                    update["mode"] = new OptionSetValue(Tables.BusinessRules.RealTimeMode);
                }

                if (found.Scope != scope || found.OneForm)
                {
                    changes.Add($"scope {(found.OneForm ? "one form" : found.Scope == BusinessRuleScope.Entity ? "entity" : "all forms")} → {scopeText}");
                    update["processtriggerscope"] = new OptionSetValue(triggerScope);
                    if (found.OneForm) update["processtriggerformid"] = null;
                }

                if (changes.Count == 0 && active == found.Active) continue;
                var wasActive = found.Active;
                if (changes.Count == 0)
                {
                    Steps.Add(new PlanStep
                    {
                        Op = active ? "activateBusinessRule" : "deactivateBusinessRule",
                        Target = name,
                        SolutionAware = false,
                        Action = (step, token) => Tables.BusinessRules.SetStateAsync(step.Client, id, active, token),
                    });
                    continue;
                }

                Steps.Add(new PlanStep
                {
                    Op = "updateBusinessRule",
                    Target = name,
                    Effect = reading.Problems.Count > 0 && update.Contains("xaml") ? PlanEffect.Destructive : PlanEffect.Change,
                    Detail = string.Join("; ", changes) + (wasActive ? "; deactivated while it is saved" : "") + (active ? "; active after" : "; left in draft"),
                    Action = async (step, token) =>
                    {
                        if (wasActive) await Tables.BusinessRules.SetStateAsync(step.Client, id, activate: false, token);
                        await step.Client.UpdateAsync(update, token);
                        await Tables.BusinessRules.AddToSolutionAsync(step, id, token);
                        if (active) await Tables.BusinessRules.SetStateAsync(step.Client, id, activate: true, token);
                    },
                });
            }
        }

        /// <summary>Whether a column exists (or the spec adds it), how a rule compares it, its options and lookup targets.</summary>
        private RuleColumn RuleColumnOf(string column)
        {
            if ((spec.Columns ?? []).FirstOrDefault(c => string.Equals(c.SchemaName, column, StringComparison.OrdinalIgnoreCase)) is { } given)
            {
                var targets = given.Targets ?? (given.Target is { } target ? [target] : null);
                return new RuleColumn(true, Tables.BusinessRules.KindOf(given.Type), null, targets?.Select(t => t.ToLowerInvariant()).ToList());
            }

            if (newColumns.Contains(column)) return new RuleColumn(true, RuleKind.Text);
            var attribute = current?.Attributes?.FirstOrDefault(a => string.Equals(a.LogicalName, column, StringComparison.OrdinalIgnoreCase));
            if (attribute is null) return new RuleColumn(false, RuleKind.Other);
            var options = attribute is PicklistAttributeMetadata picklist
                ? picklist.OptionSet?.Options?.Where(o => o.Value is not null).Select(o => o.Value!.Value).ToList()
                : null;
            var lookupTargets = attribute is LookupAttributeMetadata lookup ? lookup.Targets?.ToList() : null;
            return new RuleColumn(true, Tables.BusinessRules.KindOf(attribute), options, lookupTargets);
        }

        // ── Status reasons ───────────────────────────────────────────────────

        public void StatusReasons()
        {
            var definition = spec.Table;
            if (definition.StatusReasons is null && definition.EnforceStatusTransitions is null) return;
            if (!Tables.StatusReasons.HasStatus(current))
                throw TableSpecRules.Invalid($"Table {table} has no status reason column.");

            var reasons = Tables.StatusReasons.Read(current, language);
            var states = Tables.StatusReasons.States(current, language);
            var used = new HashSet<int>(reasons.Select(r => r.Value));
            foreach (var value in (definition.StatusReasons ?? []).Select(r => r.Value).OfType<int>()) used.Add(value);
            var blocked = false;

            // Match each listed status reason, add the new ones and relabel the rest.
            var matched = new List<(StatusReasonDefinition Wanted, int Value)>();
            foreach (var wanted in definition.StatusReasons ?? [])
            {
                var label = wanted.Label.Trim();
                var found = wanted.Value is { } value
                    ? reasons.FirstOrDefault(r => r.Value == value)
                    : reasons.FirstOrDefault(r => string.Equals(r.Label, label, StringComparison.OrdinalIgnoreCase));
                int? state = wanted.State is { } stateText ? StateOf(stateText, states) : null;
                if (found is null)
                {
                    if (state is null)
                        throw TableSpecRules.Invalid($"Status reason '{label}' is new; give its state ({string.Join(", ", states.Select(s => $"{s.Label}={s.Value}"))}).");
                    var added = wanted.Value ?? NextValue(used);
                    reasons.Add(new StatusReasonModel(added, state.Value, label, []));
                    matched.Add((wanted, added));
                    Steps.Add(new PlanStep
                    {
                        Op = "addStatusReason",
                        Target = $"{Tables.StatusReasons.Column}={added}",
                        Detail = $"{Quote(label)}, status {states.First(s => s.Value == state).Label}",
                        Request = new InsertStatusValueRequest
                        {
                            EntityLogicalName = table,
                            AttributeLogicalName = Tables.StatusReasons.Column,
                            Value = added,
                            StateCode = state.Value,
                            Label = Labels.Make(label, language),
                        },
                        Publishes = Publish,
                    });
                    continue;
                }

                matched.Add((wanted, found.Value));
                if (state is { } wantedState && wantedState != found.State)
                {
                    blocked = true;
                    Steps.Add(PlanStep.Blocked("updateStatusReason", $"{Tables.StatusReasons.Column}={found.Value}",
                        $"Status reason {Quote(found.Label)} ({found.Value}) belongs to status {StateName(found.State, states)}, which is fixed once created. Add a new status reason instead."));
                }

                if (!string.Equals(found.Label, label, StringComparison.Ordinal))
                {
                    Steps.Add(UpdateOption(Tables.StatusReasons.Column, found.Value, found.Label, label));
                    reasons[reasons.IndexOf(found)] = found with { Label = label };
                }
            }

            // The transitions: listed status reasons get theirs, the rest keep what they have.
            var moves = reasons.ToDictionary(r => r.Value, r => r.To);
            foreach (var (wanted, value) in matched)
            {
                if (wanted.To is null) continue;
                var targets = new List<int>();
                foreach (var to in wanted.To)
                {
                    var target = ReasonOf(to.Trim(), reasons);
                    if (target == value) throw TableSpecRules.Invalid($"Status reason '{wanted.Label}' cannot move to itself.");
                    if (!targets.Contains(target)) targets.Add(target);
                }

                moves[value] = targets;
            }

            var enforcedNow = current?.EnforceStateTransitions ?? false;
            var enforce = definition.EnforceStatusTransitions ?? enforcedNow;
            if (current is { IsStateModelAware: false } && (enforce != enforcedNow || matched.Any(m => m.Wanted.To is not null)))
            {
                Steps.Add(PlanStep.Blocked("setStatusTransitions", table,
                    $"Table {table} does not support status reason transitions; only custom tables and Case do."));
                return;
            }

            if (enforce && Tables.StatusReasons.Stuck(reasons, moves) is { Count: > 0 } stuck)
            {
                throw TableSpecRules.Invalid("With enforceStatusTransitions every active status reason needs a path to an inactive one; none from "
                    + string.Join(", ", stuck.Select(v => $"{Quote(reasons.First(r => r.Value == v).Label)} ({v})")) + ".");
            }

            var names = reasons.ToDictionary(r => r.Value, r => r.Label);
            string Names(IReadOnlyList<int> values) => values.Count == 0 ? "none" : string.Join(", ", values.Select(v => names.GetValueOrDefault(v, v.ToString())));
            var changes = reasons
                .Where(r => !r.To.ToHashSet().SetEquals(moves[r.Value]))
                .Select(r => $"{names[r.Value]} → {Names(moves[r.Value])}" + (r.To.Count > 0 ? $" (was {Names(r.To)})" : ""))
                .ToList();
            if (enforce != enforcedNow) changes.Add($"enforced {OnOff(enforcedNow)} → {OnOff(enforce)}");
            if (changes.Count == 0) return;

            if (blocked)
            {
                Steps.Add(PlanStep.Blocked("setStatusTransitions", table, "A status reason above is blocked; fix it first."));
                return;
            }

            var publisher = solution.Publisher;
            var capabilities = context.Capabilities;
            var saved = moves.ToDictionary(m => m.Key, m => m.Value);
            Steps.Add(new PlanStep
            {
                Op = "setStatusTransitions",
                Target = table,
                Detail = string.Join("; ", changes) + " (through a temporary solution import)",
                Action = (step, token) => Tables.StatusReasons.SaveAsync(step.Client, capabilities, table, publisher, saved, enforce, null, token),
                Publishes = Publish,
            });
        }

        private static int StateOf(string text, List<(int Value, string Label)> states)
        {
            var trimmed = text.Trim();
            if (int.TryParse(trimmed, out var number) && states.Any(s => s.Value == number)) return number;
            var hits = states.Where(s => string.Equals(s.Label, trimmed, StringComparison.OrdinalIgnoreCase)).ToList();
            if (hits.Count == 1) return hits[0].Value;
            throw TableSpecRules.Invalid($"Status '{trimmed}' does not exist. Statuses: {string.Join(", ", states.Select(s => $"{s.Label}={s.Value}"))}.");
        }

        private static string StateName(int value, List<(int Value, string Label)> states) =>
            states.FirstOrDefault(s => s.Value == value).Label ?? value.ToString();

        private static int ReasonOf(string text, List<StatusReasonModel> reasons)
        {
            if (int.TryParse(text, out var number) && reasons.Any(r => r.Value == number)) return number;
            var hits = reasons.Where(r => string.Equals(r.Label, text, StringComparison.OrdinalIgnoreCase)).ToList();
            if (hits.Count == 1) return hits[0].Value;
            throw TableSpecRules.Invalid($"Status reason '{text}' "
                + (hits.Count > 1 ? "is ambiguous; use its value" : "does not exist")
                + $". Status reasons: {string.Join(", ", reasons.Select(r => $"{r.Label}={r.Value}"))}.");
        }

        private void PrimaryName(PrimaryNameDefinition primary, EntityMetadata existing)
        {
            var name = existing.PrimaryNameAttribute;
            if (primary.SchemaName is { } schemaName && !string.Equals(schemaName, name, StringComparison.OrdinalIgnoreCase))
            {
                Steps.Add(PlanStep.Blocked("updateColumn", schemaName.ToLowerInvariant(),
                    $"The primary name column of {table} is {name} and is fixed once the table is created."));
                return;
            }

            var attribute = existing.Attributes?.FirstOrDefault(a => string.Equals(a.LogicalName, name, StringComparison.OrdinalIgnoreCase));
            if (attribute is null) return;
            var column = new ColumnDefinition
            {
                SchemaName = attribute.SchemaName ?? attribute.LogicalName,
                Type = ColumnType.Text,
                DisplayName = primary.DisplayName,
                MaxLength = primary.MaxLength,
            };
            UpdateColumn(column, attribute);
        }

        // ── Columns ──────────────────────────────────────────────────────────

        public async Task ColumnAsync(ColumnDefinition column, int index, CancellationToken ct)
        {
            var logical = column.SchemaName.ToLowerInvariant();
            var existing = current?.Attributes?.FirstOrDefault(a => string.Equals(a.LogicalName, logical, StringComparison.OrdinalIgnoreCase));
            if (existing is null)
            {
                await NewColumnAsync(column, index, ct);
                return;
            }

            var type = TypeOf(existing);
            if (type is null)
            {
                Steps.Add(PlanStep.Blocked("updateColumn", logical,
                    $"{logical} is a {existing.AttributeTypeName?.Value ?? existing.AttributeType?.ToString()} column, which table_apply does not change."));
                return;
            }

            var dates = new[] { ColumnType.DateTime, ColumnType.DateOnly };
            if (type != column.Type && !(dates.Contains(type.Value) && dates.Contains(column.Type)))
            {
                Steps.Add(PlanStep.Blocked("updateColumn", logical,
                    $"{logical} is a {TypeName(type.Value)} column; a column's type cannot change. To change it, remove the column (its data is lost) and apply again."));
                return;
            }

            if (Computed(existing) is { } computed)
            {
                ComputedColumn(column, existing, computed);
                return;
            }

            UpdateColumn(column, existing);
            if (existing is LookupAttributeMetadata lookup)
            {
                if (column.Targets is { } targets) await AddLookupTargetsAsync(column, lookup, targets, ct);
                if (column.RelationshipBehavior is { } behavior) await RelationshipBehaviorAsync(logical, behavior, ct);
            }
        }

        /// <summary>
        /// A formula, calculated, rollup or prompt column: only its label, description and auditing change here. Its
        /// definition, and settings that come from it, change only in the Power Apps editor, so asking for one is blocked.
        /// </summary>
        private void ComputedColumn(ColumnDefinition column, AttributeMetadata existing, string computed)
        {
            var logical = existing.LogicalName;
            var others = Changes(column, existing, language).Where(c => !ComputedChanges.Contains(c.Field)).Select(c => c.Field).ToList();
            if (column.Options is not null || column.GlobalChoice is not null) others.Add("options");
            if (column.TrueLabel is not null || column.FalseLabel is not null) others.Add("yes and no labels");
            if (column.RelationshipBehavior is not null || column.Targets is not null) others.Add("relationship");
            if (others.Count > 0)
            {
                Steps.Add(PlanStep.Blocked("updateColumn", logical,
                    $"{logical} is a {computed} column: its definition sets its {string.Join(", ", others.Distinct())}, and Microsoft supports changing that definition only in the Power Apps editor. table_apply changes only its display name, description and auditing."));
                return;
            }

            UpdateColumn(new ColumnDefinition
            {
                SchemaName = column.SchemaName,
                Type = column.Type,
                DisplayName = column.DisplayName,
                Description = column.Description,
                AuditEnabled = column.AuditEnabled,
            }, existing);
        }

        private void UpdateColumn(ColumnDefinition column, AttributeMetadata existing)
        {
            var logical = existing.LogicalName;
            var stepsBefore = Steps.Count;
            var changes = Changes(column, existing, language).ToList();
            var blocked = changes.Where(c => c.BlockedReason is not null).ToList();
            var runnable = changes.Where(c => c.BlockedReason is null).ToList();

            if (runnable.Count > 0)
            {
                var detail = string.Join("; ", runnable.Select(c => $"{c.Field} {c.From} → {c.To}{(c.LosesData ? " (longer values already stored can be cut)" : "")}"));
                var entity = table;
                Steps.Add(new PlanStep
                {
                    Op = "updateColumn",
                    Effect = runnable.Any(c => c.LosesData) ? PlanEffect.Destructive : PlanEffect.Change,
                    Target = logical,
                    Detail = detail,
                    Publishes = Publish,
                    // Read the column again just before the write and change only what the plan names.
                    Action = async (step, token) =>
                    {
                        var attribute = await ReadColumnAsync(step.Client, entity, logical, token);
                        foreach (var change in runnable) change.Apply(attribute);
                        var update = new UpdateAttributeRequest { EntityName = entity, Attribute = attribute, MergeLabels = true };
                        if (step.SolutionUniqueName is { } name) update.SolutionUniqueName = name;
                        await step.Client.ExecuteAsync(update, token);
                        if (!runnable.Any(c => c.Field == "required")) return;

                        // Online, UpdateAttribute accepts a new required level and silently keeps the old one; the Web API
                        // applies it. On-premises the SDK message is enough.
                        var level = attribute.RequiredLevel.Value;
                        if ((await ReadColumnAsync(step.Client, entity, logical, token)).RequiredLevel?.Value == level) return;
                        await RequireWithWebApiAsync(step, entity, attribute, level, token);
                        // The Web API starts from the published column, so send the unpublished rest again.
                        await step.Client.ExecuteAsync(update, token);
                    },
                });
            }

            foreach (var change in blocked) Steps.Add(PlanStep.Blocked("updateColumn", logical, change.BlockedReason!));

            switch (existing)
            {
                case LookupAttributeMetadata lookup:
                    if (column.Target is { } target && !(lookup.Targets ?? []).Contains(target, StringComparer.OrdinalIgnoreCase))
                    {
                        Steps.Add(PlanStep.Blocked("updateColumn", logical,
                            $"{logical} points to {string.Join(", ", lookup.Targets ?? [])}; a lookup's target is fixed once created. Use a new lookup column."));
                    }

                    break;
                case BooleanAttributeMetadata boolean:
                    BooleanLabel(logical, boolean.OptionSet?.TrueOption, 1, column.TrueLabel);
                    BooleanLabel(logical, boolean.OptionSet?.FalseOption, 0, column.FalseLabel);
                    break;
                case EnumAttributeMetadata choice when column.Type is ColumnType.Choice or ColumnType.MultiChoice:
                    ExistingOptions(column, logical, choice.OptionSet);
                    break;
            }

            if (existing.IsCustomizable is { Value: false } && Steps.Count > stepsBefore)
                BlockFrom(stepsBefore, $"Column {logical} is managed and not customizable.");
        }

        private static async Task<AttributeMetadata> ReadColumnAsync(IAgentClient client, string table, string column, CancellationToken ct) =>
            ((RetrieveAttributeResponse)await client.ExecuteAsync(
                new RetrieveAttributeRequest { EntityLogicalName = table, LogicalName = column, RetrieveAsIfPublished = true }, ct)).AttributeMetadata;

        /// <summary>Sets a column's required level by sending its definition back whole, the only way the Web API updates one.</summary>
        private static async Task RequireWithWebApiAsync(StepContext step, string table, AttributeMetadata column, AttributeRequiredLevel level, CancellationToken ct)
        {
            var type = $"Microsoft.Dynamics.CRM.{column.GetType().Name}";
            var path = $"EntityDefinitions(LogicalName='{table}')/Attributes(LogicalName='{column.LogicalName}')";
            var definition = JsonNode.Parse(await step.Client.WebApiAsync(HttpMethod.Get, $"{path}/{type}", null, null, ct))!.AsObject();
            definition.Remove("@odata.context");
            definition["@odata.type"] = $"#{type}";
            definition["RequiredLevel"] = new JsonObject
            {
                ["Value"] = level.ToString(), ["CanBeChanged"] = true, ["ManagedPropertyLogicalName"] = "canmodifyrequirementlevelsettings",
            };
            var headers = new Dictionary<string, string> { ["MSCRM.MergeLabels"] = "true" };
            if (step.SolutionUniqueName is { } solution) headers["MSCRM.SolutionUniqueName"] = solution;
            await step.Client.WebApiAsync(HttpMethod.Put, path, definition.ToJsonString(), headers, ct);
        }

        private void BooleanLabel(string logical, OptionMetadata? option, int value, string? wanted)
        {
            if (wanted is null || Labels.Matches(option?.Label, wanted, language)) return;
            Steps.Add(new PlanStep
            {
                Op = "updateOption",
                Target = $"{logical}={value}",
                Detail = $"label {Quote(Labels.Text(option?.Label, language))} → {Quote(wanted)}",
                Request = new UpdateOptionValueRequest
                {
                    EntityLogicalName = table,
                    AttributeLogicalName = logical,
                    Value = value,
                    Label = Labels.Make(wanted, language),
                    MergeLabels = true,
                },
                Publishes = Publish,
            });
        }

        private void ExistingOptions(ColumnDefinition column, string logical, OptionSetMetadata? set)
        {
            var global = set?.IsGlobal == true;
            if (column.GlobalChoice is { } wantedGlobal)
            {
                if (!global || !string.Equals(set?.Name, wantedGlobal, StringComparison.OrdinalIgnoreCase))
                {
                    var now = global ? $"uses global choice {set?.Name}" : "has its own options";
                    Steps.Add(PlanStep.Blocked("updateColumn", logical,
                        $"{logical} {now}; which choice a column uses is fixed once created. Use a new column."));
                }

                return;
            }

            if (column.Options is null) return;
            if (global)
            {
                Steps.Add(PlanStep.Blocked("updateColumn", logical,
                    $"{logical} uses global choice {set?.Name}; change its options on the global choice, not through the column."));
                return;
            }

            var existing = (set?.Options ?? [])
                .Where(o => o.Value is not null)
                .ToDictionary(o => o.Value!.Value, o => o);
            var used = new HashSet<int>(existing.Keys);
            foreach (var value in column.Options.Select(o => o.Value).OfType<int>()) used.Add(value);

            foreach (var option in column.Options)
            {
                if (option.Value is { } value)
                {
                    if (existing.TryGetValue(value, out var found))
                    {
                        if (!Labels.Matches(found.Label, option.Label, language))
                            Steps.Add(UpdateOption(logical, value, Labels.Text(found.Label, language), option.Label));
                    }
                    else
                    {
                        Steps.Add(InsertOption(logical, value, option.Label));
                    }

                    continue;
                }

                if (existing.Values.Any(o => Labels.Matches(o.Label, option.Label, language))) continue;
                var next = NextValue(used);
                Steps.Add(InsertOption(logical, next, option.Label));
            }
        }

        private int NextValue(HashSet<int> used)
        {
            var next = checked(solution.OptionValuePrefix * 10000);
            while (used.Contains(next)) next++;
            used.Add(next);
            return next;
        }

        private PlanStep InsertOption(string logical, int value, string label) => new()
        {
            Op = "addOption",
            Target = $"{logical}={value}",
            Detail = Quote(label),
            Request = new InsertOptionValueRequest
            {
                EntityLogicalName = table,
                AttributeLogicalName = logical,
                Value = value,
                Label = Labels.Make(label, language),
            },
            Publishes = Publish,
        };

        private PlanStep UpdateOption(string logical, int value, string? from, string to) => new()
        {
            Op = "updateOption",
            Target = $"{logical}={value}",
            Detail = $"label {Quote(from)} → {Quote(to)}",
            Request = new UpdateOptionValueRequest
            {
                EntityLogicalName = table,
                AttributeLogicalName = logical,
                Value = value,
                Label = Labels.Make(to, language),
                MergeLabels = true,
            },
            Publishes = Publish,
        };

        private async Task NewColumnAsync(ColumnDefinition column, int index, CancellationToken ct)
        {
            var logical = column.SchemaName.ToLowerInvariant();
            CheckPrefix(column.SchemaName);
            if (string.IsNullOrWhiteSpace(column.DisplayName))
                throw TableSpecRules.Invalid($"columns[{index}]: {logical} does not exist yet; a new column needs displayName.");
            newColumns.Add(logical);

            if (column.Type is ColumnType.File or ColumnType.Image && !context.Capabilities.HasTable(FileStorageTable))
            {
                Steps.Add(PlanStep.Unsupported("createColumn", logical,
                    $"{TypeName(column.Type)} columns need file storage, which this environment does not have.",
                    "Store files as note attachments, or keep a link in a text column."));
                return;
            }

            if (column.Type == ColumnType.Lookup)
            {
                if (column.Targets is not null) await NewMultiTableLookupAsync(column, logical, ct);
                else await NewLookupAsync(column, logical, ct);
                return;
            }

            if (column.Type == ColumnType.Customer)
            {
                await NewCustomerAsync(column, logical, ct);
                return;
            }

            var attribute = New(column);
            attribute.DisplayName = Labels.Make(column.DisplayName!, language);
            if (column.Description is { } description) attribute.Description = Labels.Make(description, language);
            var detail = NewDetail(column);

            if (attribute is BooleanAttributeMetadata boolean)
            {
                boolean.OptionSet = new BooleanOptionSetMetadata(
                    new OptionMetadata(Labels.Make(column.TrueLabel ?? "Yes", language), 1),
                    new OptionMetadata(Labels.Make(column.FalseLabel ?? "No", language), 0));
            }

            if (attribute is EnumAttributeMetadata choice)
            {
                if (column.GlobalChoice is { } globalName)
                {
                    var found = await GlobalChoiceAsync(globalName, ct);
                    if (found is null)
                    {
                        Steps.Add(PlanStep.Blocked("createColumn", logical, $"Global choice {globalName} does not exist. Create it first."));
                        return;
                    }

                    choice.OptionSet = new OptionSetMetadata { IsGlobal = true, Name = found.Name, MetadataId = found.MetadataId };
                    detail += $", global choice {found.Name}";
                }
                else
                {
                    var options = column.Options ?? throw TableSpecRules.Invalid(
                        $"columns[{index}]: the new {TypeName(column.Type)} column {logical} needs options or globalChoice.");
                    var used = new HashSet<int>(options.Select(o => o.Value).OfType<int>());
                    var set = new OptionSetMetadata { IsGlobal = false, OptionSetType = OptionSetType.Picklist };
                    var named = new List<string>();
                    foreach (var option in options)
                    {
                        var value = option.Value ?? NextValue(used);
                        set.Options.Add(new OptionMetadata(Labels.Make(option.Label, language), value));
                        named.Add($"{value} {Quote(option.Label)}");
                    }

                    choice.OptionSet = set;
                    detail += $", options {string.Join(", ", named)}";
                }
            }

            Steps.Add(new PlanStep
            {
                Op = "createColumn",
                Target = logical,
                Detail = detail,
                Request = new CreateAttributeRequest { EntityName = table, Attribute = attribute },
                Publishes = Publish,
            });
        }

        private async Task NewLookupAsync(ColumnDefinition column, string logical, CancellationToken ct)
        {
            var target = column.Target!;
            var self = string.Equals(target, table, StringComparison.OrdinalIgnoreCase);
            var referenced = self ? current : await context.Metadata.TableAsync(target, ct);
            if (referenced is null && !self)
            {
                Steps.Add(PlanStep.Blocked("createColumn", logical, $"Table {target} does not exist. Create it first, then apply this spec again."));
                return;
            }

            var relationship = column.RelationshipName
                ?? PolymorphicLookupRules.TruncateRelationshipSchemaName(
                    $"{solution.Prefix}_{target}_{table}_{logical[(solution.Prefix.Length + 1)..]}");
            CheckPrefix(relationship);
            var lookup = new LookupAttributeMetadata
            {
                SchemaName = column.SchemaName,
                DisplayName = Labels.Make(column.DisplayName!, language),
                RequiredLevel = new AttributeRequiredLevelManagedProperty(Level(column.RequiredLevel ?? RequiredLevel.None)),
            };
            if (column.Description is { } description) lookup.Description = Labels.Make(description, language);
            if (column.AuditEnabled is { } audit) lookup.IsAuditEnabled = new BooleanManagedProperty(audit);

            var behavior = column.RelationshipBehavior ?? LookupBehavior.Referential;
            if (behavior == LookupBehavior.Parental && ParentalProblem(logical, referenced) is { } problem)
            {
                Steps.Add(PlanStep.Blocked("createLookup", logical, problem));
                return;
            }

            var detail = $"lookup to {target}, {Quote(column.DisplayName)}, relationship {relationship}, required {(column.RequiredLevel ?? RequiredLevel.None).ToString().ToLowerInvariant()}, behavior {RelationshipBehaviorName(behavior)}";
            if (column.Description is { } text) detail += $", description {Quote(text)}";
            if (column.AuditEnabled is { } auditOn) detail += $", audit {OnOff(auditOn)}";

            Steps.Add(new PlanStep
            {
                Op = "createLookup",
                Target = logical,
                Detail = detail,
                Request = new CreateOneToManyRequest
                {
                    Lookup = lookup,
                    OneToManyRelationship = new OneToManyRelationshipMetadata
                    {
                        SchemaName = relationship,
                        ReferencedEntity = target,
                        ReferencedAttribute = referenced?.PrimaryIdAttribute ?? $"{target}id",
                        ReferencingEntity = table,
                        IsValidForAdvancedFind = true,
                        CascadeConfiguration = Cascade(behavior),
                        AssociatedMenuConfiguration = Menu(),
                    },
                },
                Publishes = self ? Publish : [.. Publish, new PublishTarget(PublishKind.Entity, target)],
            });
        }

        /// <summary>A new lookup's metadata: name, label, required level, description and audit from the spec.</summary>
        private LookupAttributeMetadata NewLookupMetadata(ColumnDefinition column)
        {
            var lookup = new LookupAttributeMetadata
            {
                SchemaName = column.SchemaName,
                DisplayName = Labels.Make(column.DisplayName!, language),
                RequiredLevel = new AttributeRequiredLevelManagedProperty(Level(column.RequiredLevel ?? RequiredLevel.None)),
            };
            if (column.Description is { } description) lookup.Description = Labels.Make(description, language);
            if (column.AuditEnabled is { } audit) lookup.IsAuditEnabled = new BooleanManagedProperty(audit);
            return lookup;
        }

        private string RelationshipNameFor(string target, string logical) =>
            PolymorphicLookupRules.TruncateRelationshipSchemaName($"{solution.Prefix}_{target}_{table}_{logical[(solution.Prefix.Length + 1)..]}");

        private OneToManyRelationshipMetadata Relationship(string name, string target, EntityMetadata? referenced, LookupBehavior behavior, string? referencingAttribute = null) => new()
        {
            SchemaName = name,
            ReferencedEntity = target,
            ReferencedAttribute = referenced?.PrimaryIdAttribute ?? $"{target}id",
            ReferencingEntity = table,
            ReferencingAttribute = referencingAttribute,
            IsValidForAdvancedFind = true,
            CascadeConfiguration = Cascade(behavior),
            AssociatedMenuConfiguration = Menu(),
        };

        /// <summary>
        /// Why this table cannot get a parental lookup, or null: it already has one (a table has at most one parent),
        /// or it is a system table and the parent a custom table.
        /// </summary>
        private string? ParentalProblem(string logical, EntityMetadata? referenced)
        {
            var other = current?.ManyToOneRelationships?.FirstOrDefault(r =>
                !string.Equals(r.ReferencingAttribute, logical, StringComparison.OrdinalIgnoreCase) && IsParental(r.CascadeConfiguration));
            if (other is not null)
                return $"{table} already has a parental lookup, {other.ReferencingAttribute} (relationship {other.SchemaName}); a table has at most one. Use referential or restrictDelete.";
            if (current is { IsCustomEntity: false } && referenced is { IsCustomEntity: true })
                return $"{table} is a system table and {referenced.LogicalName} a custom table; a custom table cannot be the parent of a system table.";
            return null;
        }

        /// <summary>The tables a lookup points to, read before planning; a missing one blocks the step.</summary>
        private async Task<Dictionary<string, EntityMetadata?>?> TargetsAsync(string op, string logical, IEnumerable<string> targets, CancellationToken ct)
        {
            var found = new Dictionary<string, EntityMetadata?>(StringComparer.OrdinalIgnoreCase);
            foreach (var target in targets)
            {
                var self = string.Equals(target, table, StringComparison.OrdinalIgnoreCase);
                var referenced = self ? current : await context.Metadata.TableAsync(target, ct);
                if (referenced is null && !self)
                {
                    Steps.Add(PlanStep.Blocked(op, logical, $"Table {target} does not exist. Create it first, then apply this spec again."));
                    return null;
                }

                found[target] = referenced;
            }

            return found;
        }

        /// <summary>
        /// A lookup that points to several tables, made with CreatePolymorphicLookupAttribute: one relationship per
        /// table, named like a single-table lookup's. Dataverse has the message from version 9.2.
        /// </summary>
        private async Task NewMultiTableLookupAsync(ColumnDefinition column, string logical, CancellationToken ct)
        {
            if (context.Capabilities.ParsedVersion is { } version && version < new Version(9, 2))
            {
                Steps.Add(PlanStep.Unsupported("createLookup", logical,
                    $"Lookups to several tables need Dataverse 9.2 or later; this environment is {version}.",
                    "Use one lookup column per table."));
                return;
            }

            var targets = column.Targets!;
            if (await TargetsAsync("createLookup", logical, targets, ct) is not { } referenced) return;
            var behavior = column.RelationshipBehavior ?? LookupBehavior.Referential;
            var relationships = targets.Select(target =>
            {
                var name = RelationshipNameFor(target, logical);
                CheckPrefix(name);
                return Relationship(name, target, referenced[target], behavior);
            }).ToArray();

            var detail = $"lookup to {string.Join(", ", targets)}, {Quote(column.DisplayName)}, relationships {string.Join(", ", relationships.Select(r => r.SchemaName))}, required {(column.RequiredLevel ?? RequiredLevel.None).ToString().ToLowerInvariant()}, behavior {RelationshipBehaviorName(behavior)}";
            if (column.Description is { } text) detail += $", description {Quote(text)}";
            if (column.AuditEnabled is { } auditOn) detail += $", audit {OnOff(auditOn)}";
            Steps.Add(new PlanStep
            {
                Op = "createLookup",
                Target = logical,
                Detail = detail,
                Request = new OrganizationRequest("CreatePolymorphicLookupAttribute")
                {
                    ["Lookup"] = NewLookupMetadata(column),
                    ["OneToManyRelationships"] = relationships,
                },
                Publishes = [.. Publish, .. targets.Where(t => !string.Equals(t, table, StringComparison.OrdinalIgnoreCase)).Select(t => new PublishTarget(PublishKind.Entity, t))],
            });
        }

        /// <summary>Tables added to a multi-table lookup: one relationship each, on the existing column.</summary>
        private async Task AddLookupTargetsAsync(ColumnDefinition column, LookupAttributeMetadata lookup, List<string> targets, CancellationToken ct)
        {
            var logical = lookup.LogicalName;
            var now = lookup.Targets ?? [];
            if (now.Length < 2)
            {
                Steps.Add(PlanStep.Blocked("addLookupTarget", logical,
                    $"{logical} is a lookup to {string.Join(", ", now)} only; it cannot become a lookup to several tables. Use a new lookup column."));
                return;
            }

            var added = targets.Where(t => !now.Contains(t, StringComparer.OrdinalIgnoreCase)).ToList();
            if (added.Count == 0) return;
            if (await TargetsAsync("addLookupTarget", logical, added, ct) is not { } referenced) return;
            var behavior = column.RelationshipBehavior ?? LookupBehavior.Referential;
            foreach (var target in added)
            {
                var name = RelationshipNameFor(target, logical);
                CheckPrefix(name);
                Steps.Add(new PlanStep
                {
                    Op = "addLookupTarget",
                    Target = logical,
                    Detail = $"{logical} can also point to {target}; relationship {name}, behavior {RelationshipBehaviorName(behavior)}",
                    Request = new CreateOneToManyRequest { Lookup = lookup, OneToManyRelationship = Relationship(name, target, referenced[target], behavior, logical) },
                    Publishes = string.Equals(target, table, StringComparison.OrdinalIgnoreCase) ? Publish : [.. Publish, new PublishTarget(PublishKind.Entity, target)],
                });
            }
        }

        /// <summary>A customer column: one lookup with relationships to account and contact.</summary>
        private async Task NewCustomerAsync(ColumnDefinition column, string logical, CancellationToken ct)
        {
            string[] targets = ["account", "contact"];
            if (await TargetsAsync("createCustomer", logical, targets, ct) is not { } referenced) return;
            var behavior = column.RelationshipBehavior ?? LookupBehavior.Referential;
            if (behavior == LookupBehavior.Parental && ParentalProblem(logical, null) is { } problem)
            {
                Steps.Add(PlanStep.Blocked("createCustomer", logical, problem));
                return;
            }

            var relationships = targets.Select(target =>
            {
                var name = RelationshipNameFor(target, logical);
                CheckPrefix(name);
                return Relationship(name, target, referenced[target], behavior);
            }).ToArray();
            var detail = $"customer (account or contact), {Quote(column.DisplayName)}, relationships {string.Join(", ", relationships.Select(r => r.SchemaName))}, required {(column.RequiredLevel ?? RequiredLevel.None).ToString().ToLowerInvariant()}, behavior {RelationshipBehaviorName(behavior)}";
            if (column.Description is { } text) detail += $", description {Quote(text)}";
            if (column.AuditEnabled is { } auditOn) detail += $", audit {OnOff(auditOn)}";
            Steps.Add(new PlanStep
            {
                Op = "createCustomer",
                Target = logical,
                Detail = detail,
                Request = new CreateCustomerRelationshipsRequest { Lookup = NewLookupMetadata(column), OneToManyRelationships = relationships },
                Publishes = [.. Publish, new PublishTarget(PublishKind.Entity, "account"), new PublishTarget(PublishKind.Entity, "contact")],
            });
        }

        /// <summary>
        /// Sets the relationship behavior of an existing lookup or customer column: every relationship of the column
        /// gets the cascades of the behavior. Merge and rollup keep what they have.
        /// </summary>
        private async Task RelationshipBehaviorAsync(string logical, LookupBehavior behavior, CancellationToken ct)
        {
            var relationships = current?.ManyToOneRelationships?
                .Where(r => string.Equals(r.ReferencingAttribute, logical, StringComparison.OrdinalIgnoreCase)).ToList() ?? [];
            foreach (var relationship in relationships)
            {
                var now = BehaviorOf(relationship.CascadeConfiguration);
                if (now == behavior) continue;
                var name = relationship.SchemaName;
                var from = RelationshipBehaviorName(now);
                if (relationship.IsCustomizable is { Value: false })
                {
                    Steps.Add(PlanStep.Blocked("updateRelationship", name, $"Relationship {name} is managed and not customizable."));
                    continue;
                }

                if (behavior == LookupBehavior.Parental && ParentalProblem(logical, await context.Metadata.TableAsync(relationship.ReferencedEntity, ct)) is { } problem)
                {
                    Steps.Add(PlanStep.Blocked("updateRelationship", name, problem));
                    continue;
                }

                var wanted = Cascade(behavior);
                Steps.Add(new PlanStep
                {
                    Op = "updateRelationship",
                    Target = name,
                    Detail = $"behavior {from} → {RelationshipBehaviorName(behavior)} ({relationship.ReferencedEntity} → {table}.{logical})"
                        + (behavior == LookupBehavior.Parental ? $"; deleting a {relationship.ReferencedEntity} row then deletes its {table} rows" : ""),
                    Publishes = Publish,
                    Action = async (step, token) =>
                    {
                        var read = (RetrieveRelationshipResponse)await step.Client.ExecuteAsync(new RetrieveRelationshipRequest { Name = name, RetrieveAsIfPublished = true }, token);
                        var metadata = (OneToManyRelationshipMetadata)read.RelationshipMetadata;
                        var cascade = metadata.CascadeConfiguration ?? new CascadeConfiguration();
                        cascade.Assign = wanted.Assign;
                        cascade.Reparent = wanted.Reparent;
                        cascade.Share = wanted.Share;
                        cascade.Unshare = wanted.Unshare;
                        cascade.Delete = wanted.Delete;
                        metadata.CascadeConfiguration = cascade;
                        var update = new UpdateRelationshipRequest { Relationship = metadata, MergeLabels = true };
                        if (step.SolutionUniqueName is { } solutionName) update.SolutionUniqueName = solutionName;
                        await step.Client.ExecuteAsync(update, token);
                    },
                });
            }
        }

        private async Task<OptionSetMetadata?> GlobalChoiceAsync(string name, CancellationToken ct)
        {
            try
            {
                var response = (RetrieveOptionSetResponse)await context.Client.ExecuteAsync(
                    new RetrieveOptionSetRequest { Name = name, RetrieveAsIfPublished = true }, ct);
                return response.OptionSetMetadata as OptionSetMetadata;
            }
            catch (Exception ex) when (RetryPolicy.FindFault(ex) is { } fault && !RetryPolicy.ServiceProtectionCodes.Contains(fault.ErrorCode))
            {
                return null;
            }
        }

        // ── Many-to-many relationships ───────────────────────────────────────

        public async Task ManyToManyAsync(ManyToManyDefinition relationship, CancellationToken ct)
        {
            var name = relationship.SchemaName;
            var other = relationship.Table;
            var existing = current?.ManyToManyRelationships?.FirstOrDefault(r => string.Equals(r.SchemaName, name, StringComparison.OrdinalIgnoreCase));
            if (existing is not null)
            {
                var pair = new[] { existing.Entity1LogicalName, existing.Entity2LogicalName };
                if (!pair.Contains(table, StringComparer.OrdinalIgnoreCase) || !pair.Contains(other, StringComparer.OrdinalIgnoreCase))
                {
                    Steps.Add(PlanStep.Blocked("createManyToMany", name,
                        $"{name} already links {existing.Entity1LogicalName} and {existing.Entity2LogicalName}; the tables of a relationship are fixed once created."));
                }

                return;
            }

            CheckPrefix(name);
            var self = string.Equals(other, table, StringComparison.OrdinalIgnoreCase);
            if (!self && await context.Metadata.TableAsync(other, ct) is null)
            {
                Steps.Add(PlanStep.Blocked("createManyToMany", name, $"Table {other} does not exist. Create it first, then apply this spec again."));
                return;
            }

            Steps.Add(new PlanStep
            {
                Op = "createManyToMany",
                Target = name,
                Detail = $"{table} ↔ {other}, intersect table {name.ToLowerInvariant()}",
                Request = new CreateManyToManyRequest
                {
                    IntersectEntitySchemaName = name,
                    ManyToManyRelationship = new ManyToManyRelationshipMetadata
                    {
                        SchemaName = name,
                        Entity1LogicalName = table,
                        Entity2LogicalName = other,
                        IntersectEntityName = name.ToLowerInvariant(),
                        Entity1AssociatedMenuConfiguration = Menu(),
                        Entity2AssociatedMenuConfiguration = Menu(),
                    },
                },
                Publishes = self ? Publish : [.. Publish, new PublishTarget(PublishKind.Entity, other)],
            });
        }

        private static AssociatedMenuConfiguration Menu() => new()
        {
            Behavior = AssociatedMenuBehavior.UseCollectionName,
            Group = AssociatedMenuGroup.Details,
            Order = PolymorphicLookupRules.DefaultMenuOrder,
        };

        // ── Keys ─────────────────────────────────────────────────────────────

        public void Key(KeyDefinition key, TablePlanner planner)
        {
            var logical = key.SchemaName.ToLowerInvariant();
            var columns = key.Columns.Select(c => c.ToLowerInvariant()).ToList();
            var existing = current?.Keys?.FirstOrDefault(k => string.Equals(k.LogicalName ?? k.SchemaName, logical, StringComparison.OrdinalIgnoreCase));
            if (existing is not null)
            {
                var now = (existing.KeyAttributes ?? []).Select(c => c.ToLowerInvariant()).Order(StringComparer.Ordinal).ToList();
                if (!now.SequenceEqual(columns.Order(StringComparer.Ordinal)))
                {
                    Steps.Add(PlanStep.Blocked("createKey", logical,
                        $"Key {logical} is on {string.Join(", ", now)}; a key's columns are fixed once created. Remove the key and apply again."));
                    return;
                }

                switch (existing.EntityKeyIndexStatus)
                {
                    case EntityKeyIndexStatus.Failed:
                        Steps.Add(new PlanStep
                        {
                            Op = "reactivateKey",
                            Target = logical,
                            Detail = $"the index on {string.Join(", ", columns)} failed; build it again",
                            Action = async (step, token) =>
                            {
                                await step.Client.ExecuteAsync(
                                    new ReactivateEntityKeyRequest { EntityLogicalName = table, EntityKeyLogicalName = logical }, token);
                                await planner.WaitForKeyAsync(step.Client, table, logical, token);
                            },
                        });
                        break;
                    case EntityKeyIndexStatus.Pending or EntityKeyIndexStatus.InProgress:
                        Warnings.Add($"The index of key {logical} is still being built; the key works once it is active.");
                        break;
                }

                return;
            }

            CheckPrefix(key.SchemaName);
            var known = new HashSet<string>(newColumns, StringComparer.OrdinalIgnoreCase);
            foreach (var attribute in current?.Attributes ?? []) known.Add(attribute.LogicalName);
            var missing = columns.Where(c => !known.Contains(c)).ToList();
            if (missing.Count > 0)
                throw TableSpecRules.Invalid($"Key {logical} uses {string.Join(", ", missing)}, which {table} does not have and the spec does not create.");

            var display = key.DisplayName ?? key.SchemaName;
            Steps.Add(new PlanStep
            {
                Op = "createKey",
                Target = logical,
                Detail = $"{Quote(display)} on {string.Join(", ", columns)}; waits for the index",
                Action = async (step, token) =>
                {
                    var create = new CreateEntityKeyRequest
                    {
                        EntityName = table,
                        EntityKey = new EntityKeyMetadata
                        {
                            SchemaName = key.SchemaName,
                            DisplayName = Labels.Make(display, language),
                            KeyAttributes = [.. columns],
                        },
                    };
                    if (step.SolutionUniqueName is { } name) create.SolutionUniqueName = name;
                    await step.Client.ExecuteAsync(create, token);
                    await planner.WaitForKeyAsync(step.Client, table, logical, token);
                },
            });
        }

        // ── Managed components ───────────────────────────────────────────────

        /// <summary>Turns every step from <paramref name="start"/> on into a blocked step with <paramref name="reason"/>.</summary>
        private void BlockFrom(int start, string reason)
        {
            for (var i = start; i < Steps.Count; i++)
            {
                if (Steps[i].Kind == PlanStepKind.Run) Steps[i] = PlanStep.Blocked(Steps[i].Op, Steps[i].Target, reason);
            }
        }

        public void BlockAll(string reason) => BlockFrom(0, reason);
    }
}
