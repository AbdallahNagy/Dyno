using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.Agent.Components.Shared;
using Dyno.Api.Tools.Agent.Components.WebResources;
using Dyno.Api.Tools.Agent.Kernel;

namespace Dyno.Api.Tools.Agent.Components.BusinessProcessFlows;

/// <summary>
/// Plans bpf_apply: a business process flow written as a workflow row (category 4) with the designer's XAML and client
/// data (see <see cref="BpfXaml"/>). Everything goes through SDK messages, so online and on-premises take the same
/// path. An active flow is deactivated while it is saved, as the designer does. Activating a flow creates the table
/// that holds each record's progress; that table joins the solution too, so the flow exports whole.
/// </summary>
public sealed class BpfPlanner : IComponentPlanner<BpfApplySpec>
{
    public const string Family = "bpf";

    public const int Category = 4;

    public async Task<Plan> PlanAsync(BpfApplySpec spec, PlanContext context, CancellationToken ct)
    {
        var name = spec.Name?.Trim() ?? "";
        if (name.Length == 0) throw Invalid("name is required.");
        var table = spec.Table?.Trim().ToLowerInvariant() ?? "";
        if (table.Length == 0) throw Invalid("table is required.");
        var client = context.Client;
        var solution = await context.SolutionAsync(spec.Solution, ct);
        var lockKeys = new List<string> { LockKey(name) };
        if (spec.Order is not null) lockKeys.Add($"bpforder:{table}");

        var existing = await ComponentKinds.FindAsync(client, ComponentKind.Process, name, null, ct);
        var row = existing?.Row;
        if (row is not null)
        {
            var category = row.GetAttributeValue<OptionSetValue>("category")?.Value;
            if (category != Category) throw Invalid($"{name} is a process of another kind, not a business process flow. Give another name.");
            if (row.GetAttributeValue<OptionSetValue>("businessprocesstype")?.Value == 1)
                throw Invalid($"{name} is a task flow; bpf_apply writes business process flows only.");
            var current = row.GetAttributeValue<string>("primaryentity");
            if (!string.Equals(current, table, StringComparison.OrdinalIgnoreCase))
                throw Invalid($"{name} runs on {current}; table cannot change. Give another name for a flow on {table}.");
            if (existing!.Managed || !existing.Customizable)
                return new Plan([PlanStep.Blocked("updateBpf", name, $"{name} is managed; change it in its source environment.")], lockKeys: lockKeys);
        }

        if (row is null && spec.Stages is null) throw Invalid($"Business process flow {name} does not exist yet; a new flow needs stages.");
        var metadata = await context.Metadata.TableAsync(table, ct) ?? throw Invalid($"Table {table} was not found.");
        var currentXaml = row?.GetAttributeValue<string>("xaml");
        var reading = currentXaml is null ? null : BpfXaml.Read(currentXaml);
        if (spec.Stages is not null && reading is { Problems.Count: > 0 })
            throw Invalid($"{name} has what bpf_apply cannot write back: {string.Join(" ", reading.Problems)} Change it in the designer.");

        var id = row?.Id ?? NewId(name, table);
        var language = await context.BaseLanguageAsync(ct);
        var warnings = new List<string>();
        var stages = spec.Stages is null
            ? reading?.Stages ?? []
            : await LinkAsync(client, spec.Stages, Stages(spec.Stages, id, metadata, reading, language), table, warnings, ct);
        var description = spec.Description ?? row?.GetAttributeValue<string>("description");
        var xaml = BpfXaml.Write(id, table, stages, language);
        var clientData = BpfXaml.ClientData(id, name, description, table, stages, language);

        if (spec.Stages is not null) warnings.AddRange(EmptyColumnWarnings(stages));
        var steps = new List<PlanStep>();
        if (metadata.IsBusinessProcessEnabled != true)
        {
            var update = new UpdateEntityRequest
            {
                Entity = new EntityMetadata { LogicalName = table, MetadataId = metadata.MetadataId, IsBusinessProcessEnabled = true },
                MergeLabels = true,
            };
            steps.Add(new PlanStep
            {
                Op = "enableBusinessProcessFlows",
                Target = table,
                Detail = "turns on business process flows for the table; this cannot be turned off",
                Request = update,
                SolutionAware = false,
                Publishes = [new PublishTarget(PublishKind.Entity, table)],
            });
        }

        var active = row?.GetAttributeValue<OptionSetValue>("statecode")?.Value == 1;
        var wantActive = spec.State switch
        {
            BpfState.Active => true,
            BpfState.Draft => false,
            _ => row is null || active,
        };

        if (row is null)
        {
            var flow = new Entity("workflow", id)
            {
                ["name"] = name,
                ["type"] = new OptionSetValue(1),
                ["category"] = new OptionSetValue(Category),
                ["businessprocesstype"] = new OptionSetValue(0),
                ["mode"] = new OptionSetValue(0),
                ["scope"] = new OptionSetValue(4),
                ["runas"] = new OptionSetValue(1),
                ["ondemand"] = false,
                ["primaryentity"] = table,
                ["languagecode"] = language,
                ["xaml"] = xaml,
                ["clientdata"] = clientData,
            };
            SetTriggers(flow);
            if (description is not null) flow["description"] = description;
            steps.Add(new PlanStep
            {
                Op = "createBpf",
                Target = name,
                Detail = $"on {table}; {Summary(stages)}{(wantActive ? "; activated after, which creates the table that holds each record's progress" : "; left in draft")}",
                Request = new CreateRequest { Target = flow },
            });
            if (wantActive) steps.Add(Activate(name, id));
            var (orderStep, _) = await OrderAsync(client, id, name, table, spec.Order, ct);
            if (orderStep is not null) steps.Add(orderStep);
            return new Plan(steps, warnings, lockKeys);
        }

        var changes = new List<string>();
        var updateRow = new Entity("workflow", id);
        if (spec.Stages is not null && !Same(reading!.Stages, stages))
        {
            updateRow["xaml"] = xaml;
            updateRow["clientdata"] = clientData;
            SetTriggers(updateRow);
            changes.AddRange(StageChanges(reading.Stages, stages));
        }
        else if (spec.Stages is not null && stages.Any(s => s.Workflows.Count > 0) && !HasTriggers(row))
        {
            updateRow["xaml"] = xaml;
            updateRow["clientdata"] = clientData;
            SetTriggers(updateRow);
            changes.Add("turns on the triggers of the stage workflows, which do not run without them");
        }

        if (spec.Description is not null && spec.Description != (row.GetAttributeValue<string>("description") ?? ""))
        {
            updateRow["description"] = spec.Description;
            if (!updateRow.Contains("clientdata")) updateRow["clientdata"] = clientData;
            changes.Add("description");
        }

        var removed = reading?.Stages.Where(s => stages.All(w => w.Id != s.Id)).Select(s => s.Name).ToList() ?? [];
        if (changes.Count > 0)
        {
            steps.Add(new PlanStep
            {
                Op = "updateBpf",
                Target = name,
                Effect = removed.Count > 0 ? PlanEffect.Destructive : PlanEffect.Change,
                Detail = string.Join("; ", changes) + (active ? "; deactivated while it is saved" : "") + (wantActive ? "; active after" : "; left in draft"),
                Action = async (step, token) =>
                {
                    if (active) await SetStateAsync(step.Client, id, activate: false, token);
                    await step.Client.UpdateAsync(updateRow, token);
                    await WebResourcePlanner.AddToSolutionAsync(step, id, ComponentKinds.WorkflowType, token);
                    if (wantActive) await ActivateAsync(step, id, token);
                },
            });
        }
        else if (wantActive != active)
        {
            steps.Add(wantActive
                ? Activate(name, id)
                : new PlanStep
                {
                    Op = "deactivateBpf",
                    Target = name,
                    SolutionAware = false,
                    Action = (step, token) => SetStateAsync(step.Client, id, activate: false, token),
                });
        }

        var (reorder, order) = await OrderAsync(client, id, name, table, spec.Order, ct);
        if (reorder is not null) steps.Add(reorder);
        var stateToken = Hash((currentXaml ?? "") + "|" + row.GetAttributeValue<string>("description") + "|" + order);
        return new Plan(steps, warnings, lockKeys, stateToken);
    }

    /// <summary>
    /// The settings that make Dataverse register the flow's triggers when it is activated: the stage workflows and the
    /// form script of the branches. The designer always sets them. Without them the flow activates all the same, but
    /// its workflows never run.
    /// </summary>
    private static void SetTriggers(Entity flow)
    {
        flow["triggeroncreate"] = true;
        flow["processtriggerscope"] = new OptionSetValue(1);
    }

    private static bool HasTriggers(Entity flow) =>
        flow.GetAttributeValue<bool>("triggeroncreate") && flow.GetAttributeValue<OptionSetValue>("processtriggerscope") is not null;

    public static string LockKey(string name) => $"bpf:{name.ToLowerInvariant()}";

    /// <summary>
    /// Puts the flow at a place among the table's business process flows by numbering them 1, 2, … in that order
    /// (workflow.processorder), as Order Process Flow in the designer does. Only flows whose number changes are written.
    /// Returns the step, or null when nothing changes, and the current order for the plan's state token.
    /// </summary>
    private static async Task<(PlanStep? Step, string Current)> OrderAsync(IAgentClient client, Guid id, string name, string table, int? wanted, CancellationToken ct)
    {
        if (wanted is null) return (null, "");
        if (wanted < 1) throw Invalid("order starts at 1.");
        var query = new QueryExpression("workflow") { ColumnSet = new ColumnSet("name", "processorder", "businessprocesstype", "ismanaged") };
        query.Criteria.AddCondition("category", ConditionOperator.Equal, Category);
        query.Criteria.AddCondition("type", ConditionOperator.Equal, 1);
        query.Criteria.AddCondition("primaryentity", ConditionOperator.Equal, table);
        var flows = (await client.RetrieveMultipleAsync(query, ct)).Entities
            .Where(f => f.GetAttributeValue<OptionSetValue>("businessprocesstype")?.Value != 1)
            .OrderBy(f => f.GetAttributeValue<int?>("processorder") ?? int.MaxValue)
            .ThenBy(f => f.GetAttributeValue<string>("name"), StringComparer.OrdinalIgnoreCase)
            .ToList();
        var current = string.Join(",", flows.Select(f => $"{f.Id:N}:{f.GetAttributeValue<int?>("processorder")}"));
        var ordered = flows.Where(f => f.Id != id).ToList();
        var self = flows.FirstOrDefault(f => f.Id == id) ?? new Entity("workflow", id) { ["name"] = name };
        ordered.Insert(Math.Min(wanted.Value, ordered.Count + 1) - 1, self);

        var writes = ordered.Select((f, i) => (Flow: f, Order: i + 1))
            .Where(x => x.Flow.GetAttributeValue<int?>("processorder") != x.Order)
            .ToList();
        if (writes.Count == 0) return (null, current);
        var managed = writes.Where(x => x.Flow.GetAttributeValue<bool>("ismanaged")).Select(x => x.Flow.GetAttributeValue<string>("name")).ToList();
        var step = new PlanStep
        {
            Op = "orderBpf",
            Target = name,
            Detail = $"business process flows on {table} in order: {string.Join(", ", ordered.Select(f => f.GetAttributeValue<string>("name")))}"
                + (managed.Count > 0 ? $"; renumbers managed flow(s) {string.Join(", ", managed)} too" : ""),
            SolutionAware = false,
            Action = async (context, token) =>
            {
                foreach (var (flow, order) in writes)
                    await context.Client.UpdateAsync(new Entity("workflow", flow.Id) { ["processorder"] = order }, token);
            },
        };
        return (step, current);
    }

    /// <summary>
    /// The wanted stages. A stage with the name of a current stage keeps its id and category, and a step on a column
    /// the current stage has keeps its id, control and label; anything new gets an id from the flow, stage and column,
    /// so planning twice writes the same XAML.
    /// </summary>
    internal static List<BpfStageModel> Stages(IReadOnlyList<BpfStage> given, Guid flowId, EntityMetadata table, BpfReading? reading, int language)
    {
        if (given.Count == 0) throw Invalid("stages: a flow needs at least one stage.");
        if (given.Count > 30) throw Invalid("stages: a flow can have at most 30 stages.");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var controls = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var result = new List<BpfStageModel>();
        foreach (var stage in given)
        {
            var stageName = stage.Name?.Trim() ?? "";
            if (stageName.Length == 0) throw Invalid("stages: every stage needs a name.");
            if (!names.Add(stageName)) throw Invalid($"stages: two stages are named {stageName}; stage names must be unique.");
            var current = reading?.Stages.FirstOrDefault(s => string.Equals(s.Name, stageName, StringComparison.OrdinalIgnoreCase));
            var stageId = current?.Id ?? IdOf($"bpf|{flowId:D}|stage|{stageName.ToLowerInvariant()}");
            var columns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var steps = new List<BpfStepModel>();
            foreach (var step in stage.Steps ?? [])
            {
                var column = step.Column?.Trim().ToLowerInvariant() ?? "";
                if (column.Length == 0) throw Invalid($"Stage {stageName}: every step needs a column.");
                if (!columns.Add(column)) throw Invalid($"Stage {stageName}: column {column} appears twice.");
                var attribute = table.Attributes?.FirstOrDefault(a => string.Equals(a.LogicalName, column, StringComparison.OrdinalIgnoreCase))
                    ?? throw Invalid($"Stage {stageName}: {table.LogicalName} has no column {column}.");
                var classId = ClassId(attribute) ?? throw Invalid($"Stage {stageName}: {column} is a {attribute.AttributeType} column, which a stage step cannot show.");
                if (attribute.IsValidForUpdate == false && attribute.IsValidForCreate == false)
                    throw Invalid($"Stage {stageName}: {column} cannot be set by users, so it cannot be a step.");
                var had = current?.Steps.FirstOrDefault(s => s.Column == column);
                var displayName = Labels.Text(attribute.DisplayName, language) ?? attribute.DisplayName?.UserLocalizedLabel?.Label ?? column;
                var count = controls.TryGetValue(column, out var seen) ? seen : 0;
                controls[column] = count + 1;
                var controlId = count == 0 ? column : $"{column}{count}";
                steps.Add(new BpfStepModel(
                    had?.Id ?? IdOf($"bpf|{stageId:D}|step|{column}"),
                    column,
                    step.Label?.Trim() is { Length: > 0 } label ? label : had?.Label ?? displayName,
                    step.Required ?? had?.Required ?? false,
                    controlId,
                    had?.ClassId is { Length: > 0 } keptClass ? keptClass : classId,
                    displayName));
            }

            result.Add(new BpfStageModel(stageId, stageName, current is null ? "-1" : current.Category, steps, null, [], current?.Workflows ?? []));
        }

        return Route(given, result, table);
    }

    /// <summary>
    /// The stages with the classic workflows the spec names, found among the workflows of the flow's table. A stage
    /// whose spec leaves workflows out keeps its links. A link the stage already has is kept as it is, so what was read
    /// can be sent back; a workflow that is linked but no longer active is only warned about.
    /// </summary>
    private static async Task<List<BpfStageModel>> LinkAsync(IAgentClient client, IReadOnlyList<BpfStage> given, List<BpfStageModel> stages, string table, List<string> warnings, CancellationToken ct)
    {
        var rows = new Dictionary<Guid, Entity>();
        async Task Find(string column, object[] values)
        {
            if (values.Length == 0) return;
            var query = new QueryExpression("workflow") { NoLock = true, ColumnSet = new ColumnSet("name", "category", "primaryentity", "statecode", "ondemand", "mode") };
            query.Criteria.AddCondition("type", ConditionOperator.Equal, 1);
            query.Criteria.AddCondition(column, ConditionOperator.In, values);
            foreach (var row in (await client.RetrieveMultipleAsync(query, ct)).Entities) rows[row.Id] = row;
        }

        await Find("name", [.. given.SelectMany(s => s.Workflows ?? []).Select(w => w.Name?.Trim() ?? "").Where(n => n.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase)]);
        await Find("workflowid", [.. stages.SelectMany(s => s.Workflows).Select(w => w.Workflow).Distinct().Where(id => !rows.ContainsKey(id)).Cast<object>()]);

        var result = new List<BpfStageModel>();
        for (var i = 0; i < stages.Count; i++)
        {
            var stage = stages[i];
            var links = given[i].Workflows is not null ? new List<BpfWorkflowModel>() : [.. stage.Workflows];
            foreach (var entry in given[i].Workflows ?? [])
            {
                var name = entry.Name?.Trim() ?? "";
                if (name.Length == 0) throw Invalid($"Stage {stage.Name}: every workflow needs a name.");
                var named = rows.Values.Where(r => string.Equals(r.GetAttributeValue<string>("name"), name, StringComparison.OrdinalIgnoreCase)).ToList();
                var link = stage.Workflows.FirstOrDefault(w => w.On == entry.On && named.Any(r => r.Id == w.Workflow));
                if (link is null)
                {
                    var workflow = Usable(stage.Name, name, table, named);
                    link = new BpfWorkflowModel(IdOf($"bpf|{stage.Id:D}|workflow|{workflow.Id:D}|{entry.On}"), workflow.Id, workflow.GetAttributeValue<string>("name"), entry.On, IsBackground(workflow));
                }

                if (links.Any(l => l.Workflow == link.Workflow && l.On == link.On))
                    throw Invalid($"Stage {stage.Name}: workflow {name} is given twice for {EventText(entry.On)}.");
                links.Add(link);
            }

            for (var l = 0; l < links.Count; l++)
            {
                var link = links[l];
                if (rows.TryGetValue(link.Workflow, out var row)) links[l] = link with { Background = IsBackground(row) };
                if (row is null) warnings.Add($"Stage {stage.Name} runs workflow {link.Name}, which no longer exists.");
                else if (!IsActive(row)) warnings.Add($"Stage {stage.Name} runs workflow {row.GetAttributeValue<string>("name")}, which is not activated, so it does not run.");
            }

            result.Add(stage with { Workflows = links });
        }

        return result;
    }

    /// <summary>The one workflow a stage can run among the processes with the name, or why there is none.</summary>
    private static Entity Usable(string stage, string name, string table, IReadOnlyList<Entity> named)
    {
        var classic = named.Where(r => (r.GetAttributeValue<OptionSetValue>("category")?.Value ?? 0) == 0).ToList();
        if (classic.Count == 0)
        {
            throw Invalid(named.Count == 0
                ? $"Stage {stage}: there is no classic workflow named {name}. Create it with process_apply first."
                : $"Stage {stage}: {name} is not a classic workflow; a stage can run classic workflows only.");
        }

        var here = classic.Where(r => string.Equals(r.GetAttributeValue<string>("primaryentity"), table, StringComparison.OrdinalIgnoreCase)).ToList();
        if (here.Count == 0) throw Invalid($"Stage {stage}: workflow {name} runs on {classic[0].GetAttributeValue<string>("primaryentity")}, not on {table}.");
        if (here.Count > 1) throw Invalid($"Stage {stage}: {here.Count} workflows on {table} are named {name}. Rename one, so the name says which to run.");
        if (!IsActive(here[0])) throw Invalid($"Stage {stage}: workflow {name} is not activated. Activate it with process_apply first.");
        if (!here[0].GetAttributeValue<bool>("ondemand"))
            throw Invalid($"Stage {stage}: workflow {name} cannot be run on demand, which a stage needs. Turn on its onDemand trigger with process_apply first.");
        return here[0];
    }

    private static bool IsActive(Entity workflow) => workflow.GetAttributeValue<OptionSetValue>("statecode")?.Value == 1;

    private static bool IsBackground(Entity workflow) => workflow.GetAttributeValue<OptionSetValue>("mode")?.Value != 1;

    private static string EventText(BpfStageEvent on) => on == BpfStageEvent.Enter ? "enter" : "exit";

    /// <summary>The most branching stages on one path, as the designer allows (Microsoft Learn: five levels deep).</summary>
    internal const int MaxBranchDepth = 5;

    /// <summary>
    /// Where each stage goes next: its branches, then <see cref="BpfStage.Next"/>, the stage after it in the list, or
    /// the end. Checks what the designer checks: a branch tests a choice or number column that is a step of its own stage, the
    /// stages it names exist, every stage can be reached from the first, no path comes back to a stage, and no path
    /// branches more than five times.
    /// </summary>
    private static List<BpfStageModel> Route(IReadOnlyList<BpfStage> given, List<BpfStageModel> stages, EntityMetadata table)
    {
        var byName = stages.ToDictionary(s => s.Name, s => s.Id, StringComparer.OrdinalIgnoreCase);
        Guid Find(string stage, string? name, string what) =>
            byName.TryGetValue(name?.Trim() ?? "", out var id) ? id : throw Invalid($"Stage {stage}: {what} names no stage {name}. Stages: {string.Join(", ", stages.Select(s => s.Name))}.");

        var routed = new List<BpfStageModel>();
        for (var i = 0; i < stages.Count; i++)
        {
            var stage = stages[i];
            var spec = given[i];
            if (spec.End == true && spec.Next is not null) throw Invalid($"Stage {stage.Name}: give next or end, not both.");
            Guid? next = spec.End == true ? null : spec.Next is not null ? Find(stage.Name, spec.Next, "next") : i + 1 < stages.Count ? stages[i + 1].Id : null;

            var branches = new List<BpfBranchModel>();
            var tests = new HashSet<(BpfOperator, decimal)>();
            foreach (var branch in spec.Branches ?? [])
            {
                var column = branch.Column?.Trim().ToLowerInvariant() ?? "";
                if (stage.Steps.All(s => s.Column != column))
                    throw Invalid($"Stage {stage.Name}: a branch tests {column}, which is not a step of this stage. A branch can only test a step of the stage it follows.");
                if (branches.Count > 0 && branches[0].Column != column)
                    throw Invalid($"Stage {stage.Name}: all branches of a stage test one column; this one tests {column}, the first tests {branches[0].Column}.");
                var attribute = table.Attributes!.First(a => string.Equals(a.LogicalName, column, StringComparison.OrdinalIgnoreCase));
                var kind = ValueKind(attribute)
                    ?? throw Invalid($"Stage {stage.Name}: {column} is a {attribute.AttributeType} column; branches test choice, whole number, decimal, float and currency columns only.");
                var comparison = branch.Operator ?? BpfOperator.Equals;
                var value = BpfXaml.Plain(branch.Value);
                if (attribute is PicklistAttributeMetadata choice)
                {
                    if (comparison != BpfOperator.Equals)
                        throw Invalid($"Stage {stage.Name}: {column} is a choice column, which a branch tests with equals only. The other operators work on number and currency columns.");
                    var options = choice.OptionSet?.Options.Where(o => o.Value is not null).Select(o => o.Value!.Value).ToList() ?? [];
                    if (value != decimal.Truncate(value) || (options.Count > 0 && !options.Any(o => o == value)))
                        throw Invalid($"Stage {stage.Name}: {Number(value)} is not an option of {column}. Options: {string.Join(", ", options)}.");
                }
                else if (kind == BpfValueKind.Integer && (value != decimal.Truncate(value) || value is < int.MinValue or > int.MaxValue))
                {
                    throw Invalid($"Stage {stage.Name}: {column} is a whole number column, so a branch cannot compare it with {Number(value)}.");
                }

                if (!tests.Add((comparison, value))) throw Invalid($"Stage {stage.Name}: two branches test {Test(column, comparison, value)}.");
                var target = Find(stage.Name, branch.Stage, "a branch");
                if (target == stage.Id) throw Invalid($"Stage {stage.Name}: a branch cannot go back to its own stage.");
                branches.Add(new BpfBranchModel(column, comparison, value, kind, target));
            }

            if (next == stage.Id) throw Invalid($"Stage {stage.Name}: next cannot be the stage itself.");
            routed.Add(stage with { Next = next, Branches = branches });
        }

        CheckPaths(routed);
        return routed;
    }

    /// <summary>Every stage is reachable from the first, no path loops, and no path branches more than <see cref="MaxBranchDepth"/> times.</summary>
    private static void CheckPaths(IReadOnlyList<BpfStageModel> stages)
    {
        var byId = stages.ToDictionary(s => s.Id);
        var reached = new HashSet<Guid>();
        void Walk(BpfStageModel stage, List<Guid> path, int depth)
        {
            if (path.Contains(stage.Id))
            {
                var loop = path.SkipWhile(id => id != stage.Id).Append(stage.Id).Select(id => byId[id].Name);
                throw Invalid($"The stages loop: {string.Join(" → ", loop)}. A record moves forward only; users can still go back to an earlier stage by hand.");
            }

            if (stage.Branches.Count > 0 && ++depth > MaxBranchDepth)
                throw Invalid($"The path to {stage.Name} branches more than {MaxBranchDepth} times, more than a business process flow allows.");
            reached.Add(stage.Id);
            path.Add(stage.Id);
            foreach (var next in stage.Branches.Select(b => b.Stage).Append(stage.Next ?? Guid.Empty).Where(id => id != Guid.Empty).Distinct())
                Walk(byId[next], path, depth);
            path.RemoveAt(path.Count - 1);
        }

        Walk(stages[0], [], 0);
        var unreached = stages.Where(s => !reached.Contains(s.Id)).Select(s => s.Name).ToList();
        if (unreached.Count > 0)
            throw Invalid($"No path reaches stage(s) {string.Join(", ", unreached)}. Point a branch or next at them, or set end on the stage before them.");
    }

    /// <summary>The kind of value a branch compares a column with, or null when branches cannot test the column.</summary>
    private static BpfValueKind? ValueKind(AttributeMetadata attribute) => attribute switch
    {
        PicklistAttributeMetadata => BpfValueKind.Choice,
        IntegerAttributeMetadata => BpfValueKind.Integer,
        DecimalAttributeMetadata => BpfValueKind.Decimal,
        DoubleAttributeMetadata => BpfValueKind.Float,
        MoneyAttributeMetadata => BpfValueKind.Money,
        _ => null,
    };

    private static string Number(decimal value) => value.ToString(System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>Warns where a record with an empty column can take a branch, which a required step prevents.</summary>
    private static IEnumerable<string> EmptyColumnWarnings(IReadOnlyList<BpfStageModel> stages) =>
        from stage in stages
        let branch = stage.Branches.FirstOrDefault(BpfXaml.MatchesEmptyOnForm)
        where branch is not null && stage.Steps.Any(s => s.Column == branch.Column && !s.Required)
        select $"Stage {stage.Name}: on a form, a record with an empty {branch.Column} also takes the branch {Test(branch.Column, branch.Operator, branch.Value)}. Make the step required to prevent that.";

    /// <summary>A comparison as the plan shows it, for example new_budget > 100000.</summary>
    private static string Test(string column, BpfOperator comparison, decimal value)
    {
        var sign = comparison switch
        {
            BpfOperator.NotEquals => "≠",
            BpfOperator.GreaterThan => ">",
            BpfOperator.GreaterOrEqual => "≥",
            BpfOperator.LessThan => "<",
            BpfOperator.LessOrEqual => "≤",
            _ => "=",
        };
        return $"{column} {sign} {Number(value)}";
    }

    /// <summary>The form control class the designer uses for a column of each type.</summary>
    internal static string? ClassId(AttributeMetadata attribute) => attribute switch
    {
        StringAttributeMetadata { FormatName.Value: "Email" } => "ada2203e-b4cd-49be-9ddf-234642b43b52",
        StringAttributeMetadata { FormatName.Value: "Url" } => "71716b6c-711e-476c-8ab8-5d11542bfb47",
        StringAttributeMetadata { FormatName.Value: "Phone" } => "8c10015a-b339-4982-9474-a95fe05631a5",
        StringAttributeMetadata { FormatName.Value: "TickerSymbol" } => "1e1fc551-f7a8-43af-ac34-a8dc35c7b6d4",
        StringAttributeMetadata { FormatName.Value: "TextArea" } => "e0dece4b-6fc8-4a8f-a065-082708572369",
        StringAttributeMetadata => "4273edbd-ac1d-40d3-9fb2-095c621b552d",
        MemoAttributeMetadata => "e0dece4b-6fc8-4a8f-a065-082708572369",
        IntegerAttributeMetadata => "c6d124ca-7eda-4a60-aea9-7fb8d318b68f",
        DecimalAttributeMetadata => "c3efe0c3-0ec6-42be-8349-cbd9079dfd8e",
        DoubleAttributeMetadata => "0d2c745a-e5a8-4c8f-ba63-c6d3bb604660",
        MoneyAttributeMetadata => "533b9e00-756b-4312-95a0-dc888637ac78",
        DateTimeAttributeMetadata => "5b773807-9fb2-42db-97c3-7a91eff8adff",
        BooleanAttributeMetadata => "67fac785-cd58-4f9f-abb3-4b7ddc6ed5ed",
        MultiSelectPicklistAttributeMetadata => "4aa28ab7-9c13-4f57-a73d-ad894d048b5f",
        StatusAttributeMetadata => "5d68b988-0661-4db2-bc3e-17598ad3be6c",
        PicklistAttributeMetadata => "3ef39988-22bb-4f0b-bbbe-64b5a3748aee",
        LookupAttributeMetadata => "270bd3db-d9af-4782-9025-509e298dec0a",
        _ => null,
    };

    private static bool Same(IReadOnlyList<BpfStageModel> current, IReadOnlyList<BpfStageModel> wanted) =>
        JsonSerializer.Serialize(current.Select(Shape)) == JsonSerializer.Serialize(wanted.Select(Shape));

    /// <summary>
    /// What a user sees of a stage; control ids and classes the designer varies, and the name a workflow had when it was
    /// linked, do not count.
    /// </summary>
    private static object Shape(BpfStageModel stage) => new { Path = PathShape(stage), Workflows = WorkflowShape(stage) };

    private static object PathShape(BpfStageModel stage) => new
    {
        stage.Id,
        stage.Name,
        Steps = stage.Steps.Select(s => new { s.Id, s.Column, s.Label, s.Required }),
        stage.Next,
        Branches = stage.Branches.Select(b => new { b.Column, b.Operator, b.Value, b.Stage }),
    };

    private static object WorkflowShape(BpfStageModel stage) => stage.Workflows.Select(w => new { w.Workflow, w.On, w.Background });

    private static IEnumerable<string> StageChanges(IReadOnlyList<BpfStageModel> current, IReadOnlyList<BpfStageModel> wanted)
    {
        var added = wanted.Where(w => current.All(c => c.Id != w.Id)).Select(w => w.Name).ToList();
        var removed = current.Where(c => wanted.All(w => w.Id != c.Id)).Select(c => c.Name).ToList();
        List<string> Changed(Func<BpfStageModel, object> part) => wanted.Where(w => current.FirstOrDefault(c => c.Id == w.Id) is { } c
            && JsonSerializer.Serialize(part(c)) != JsonSerializer.Serialize(part(w))).Select(w => w.Name).ToList();
        var changed = Changed(PathShape);
        var relinked = Changed(WorkflowShape);
        if (added.Count > 0) yield return $"adds stage(s) {string.Join(", ", added)}";
        if (removed.Count > 0) yield return $"removes stage(s) {string.Join(", ", removed)}; records at a removed stage lose their place in the flow";
        if (changed.Count > 0) yield return $"changes the steps or branches of {string.Join(", ", changed)}";
        if (relinked.Count > 0) yield return $"changes the workflows of {string.Join(", ", relinked)}";
        var kept = wanted.Where(w => current.Any(c => c.Id == w.Id)).Select(w => w.Id).ToList();
        if (added.Count == 0 && removed.Count == 0 && !kept.SequenceEqual(current.Select(c => c.Id))) yield return "reorders the stages";
        yield return Summary(wanted);
    }

    private static string Summary(IReadOnlyList<BpfStageModel> stages)
    {
        var names = stages.ToDictionary(s => s.Id, s => s.Name);
        var linear = stages.Select((s, i) => s.Branches.Count == 0 && s.Next == (i + 1 < stages.Count ? stages[i + 1].Id : null)).All(x => x);
        return $"{stages.Count} stage(s): " + string.Join(linear ? " → " : "; ", stages.Select((s, i) =>
        {
            var parts = new List<string> { s.Steps.Count == 0 ? "no steps" : string.Join(", ", s.Steps.Select(t => t.Required ? $"{t.Column}*" : t.Column)) };
            parts.AddRange(s.Workflows.Select(w => $"on {EventText(w.On)} runs {w.Name}"));
            var text = $"{s.Name} ({string.Join("; ", parts)})";
            if (linear) return text;
            var routes = s.Branches.Select(b => $"{Test(b.Column, b.Operator, b.Value)} → {names[b.Stage]}").ToList();
            routes.Add((routes.Count > 0 ? "else " : "") + (s.Next is { } next ? $"→ {names[next]}" : "→ end"));
            return $"{text} [{string.Join(", ", routes)}]";
        }));
    }

    private static PlanStep Activate(string name, Guid id) => new()
    {
        Op = "activateBpf",
        Target = name,
        Detail = "creates the table that holds each record's progress the first time, and adds it to the solution",
        Action = (step, token) => ActivateAsync(step, id, token),
    };

    /// <summary>Activates the flow, then adds the table that holds its progress to the solution.</summary>
    private static async Task ActivateAsync(StepContext step, Guid id, CancellationToken ct)
    {
        await SetStateAsync(step.Client, id, activate: true, ct);
        if (string.IsNullOrWhiteSpace(step.SolutionUniqueName)) return;
        var saved = await step.Client.RetrieveAsync("workflow", id, new ColumnSet("uniquename"), ct);
        if (saved.GetAttributeValue<string>("uniquename") is not { Length: > 0 } backing) return;
        var response = (RetrieveEntityResponse)await step.Client.ExecuteAsync(
            new RetrieveEntityRequest { LogicalName = backing, EntityFilters = EntityFilters.Entity }, ct);
        if (response.EntityMetadata.MetadataId is { } metadataId)
            await WebResourcePlanner.AddToSolutionAsync(step, metadataId, 1, ct);
    }

    private static Task SetStateAsync(IAgentClient client, Guid id, bool activate, CancellationToken ct) =>
        client.ExecuteAsync(new SetStateRequest
        {
            EntityMoniker = new EntityReference("workflow", id),
            State = new OptionSetValue(activate ? 1 : 0),
            Status = new OptionSetValue(activate ? 2 : 1),
        }, ct);

    /// <summary>
    /// The flow in the shape bpf_apply takes (without solution), for inspect_solution kind bpf. Stage workflows come
    /// back under their current name when names are given, or else the name they had when they were linked.
    /// </summary>
    public static Dictionary<string, object?> Describe(Entity row, IReadOnlyDictionary<Guid, string>? workflowNames = null)
    {
        var result = new Dictionary<string, object?>
        {
            ["name"] = row.GetAttributeValue<string>("name"),
            ["table"] = row.GetAttributeValue<string>("primaryentity"),
        };
        if (row.GetAttributeValue<string>("description") is { Length: > 0 } description) result["description"] = description;
        var reading = BpfXaml.Read(row.GetAttributeValue<string>("xaml") ?? "");
        var names = reading.Stages.ToDictionary(s => s.Id, s => s.Name);
        result["stages"] = reading.Stages.Select((stage, i) =>
        {
            var described = new Dictionary<string, object?>
            {
                ["name"] = stage.Name,
                ["steps"] = stage.Steps.Select(step => new Dictionary<string, object?>
                {
                    ["column"] = step.Column,
                    ["label"] = step.Label,
                    ["required"] = step.Required,
                }).ToList(),
            };
            if (stage.Branches.Count > 0)
            {
                described["branches"] = stage.Branches.Select(b => new Dictionary<string, object?>
                {
                    ["column"] = b.Column,
                    ["operator"] = b.Operator,
                    ["value"] = b.Value,
                    ["stage"] = names.GetValueOrDefault(b.Stage),
                }).ToList();
            }

            if (stage.Workflows.Count > 0)
            {
                described["workflows"] = stage.Workflows.Select(w => new Dictionary<string, object?>
                {
                    ["name"] = workflowNames?.GetValueOrDefault(w.Workflow) ?? w.Name,
                    ["on"] = w.On,
                }).ToList();
            }

            Guid? following = i + 1 < reading.Stages.Count ? reading.Stages[i + 1].Id : null;
            if (stage.Next != following)
            {
                if (stage.Next is { } next) described["next"] = names.GetValueOrDefault(next);
                else described["end"] = true;
            }

            return described;
        }).ToList();
        result["state"] = row.GetAttributeValue<OptionSetValue>("statecode")?.Value == 1 ? "active" : "draft";
        if (row.GetAttributeValue<string>("uniquename") is { Length: > 0 } backing) result["progressTable"] = backing;
        if (reading.Problems.Count > 0) result["problems"] = reading.Problems;
        return result;
    }

    /// <summary>A new flow's id comes from its name and table, so planning twice gives the same XAML and hash.</summary>
    private static Guid NewId(string name, string table) => IdOf($"bpf|{table}|{name.ToLowerInvariant()}");

    private static Guid IdOf(string text) => new(MD5.HashData(Encoding.UTF8.GetBytes(text)));

    private static string Hash(string text) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)))[..12];

    private static AgentProblemException Invalid(string message) => new(AgentFaults.InvalidRequest(message));
}
