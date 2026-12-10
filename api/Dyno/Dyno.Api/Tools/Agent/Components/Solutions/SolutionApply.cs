using System.ComponentModel;
using System.Text.RegularExpressions;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.Agent.Components.Shared;
using Dyno.Api.Tools.Agent.Kernel;

namespace Dyno.Api.Tools.Agent.Components.Solutions;

[Description("The desired state of a solution: its publisher, the solution, a patch, the components in it, and a roll-up of its patches. To add components to a patch, give the parent solution with patch.version and components, or give the patch's unique name with components only.")]
public sealed class SolutionApplySpec : IApplySpec
{
    [Description("A publisher to create or update.")]
    public PublisherDefinition? Publisher { get; init; }

    public required SolutionDefinition Solution { get; init; }

    [Description("Components that must be in the solution, or in the patch when patch is given. Components already in it are skipped; none are removed. A column, key, form or view is already in it when its table is in it with all subcomponents, as a table this call adds is.")]
    public List<SolutionComponentDefinition>? Components { get; init; }

    [Description("A patch of the solution with this version. Created when the solution has none with it. The components go into this patch, not the solution.")]
    public PatchDefinition? Patch { get; init; }

    [Description("Destructive: rolls the solution's patches into it with a new version (clone). The patches are deleted.")]
    public RollUpDefinition? RollUp { get; init; }

    string? IApplySpec.Solution => null;
}

public sealed class PublisherDefinition
{
    public required string UniqueName { get; init; }

    public string? DisplayName { get; init; }

    [Description("Customization prefix, 2 to 8 letters or digits, starting with a letter.")]
    public string? Prefix { get; init; }

    [Description("Option value prefix, 10000 to 99999.")]
    public int? OptionValuePrefix { get; init; }

    public string? Description { get; init; }
}

public sealed class SolutionDefinition
{
    public required string UniqueName { get; init; }

    [Description("Needed for a new solution.")]
    public string? DisplayName { get; init; }

    [Description("Unique name of the publisher. Needed for a new solution; fixed afterwards.")]
    public string? Publisher { get; init; }

    [Description("Like 1.0.0.0.")]
    public string? Version { get; init; }

    public string? Description { get; init; }
}

public sealed class SolutionComponentDefinition
{
    public required ComponentKind Kind { get; init; }

    [Description("Logical, unique or schema name (by kind), or the id.")]
    public required string Name { get; init; }

    [Description("Table logical name, for column, key, form and view.")]
    public string? Table { get; init; }

    [Description("Also add the components it needs. Default false.")]
    public bool? AddRequired { get; init; }
}

public sealed class PatchDefinition
{
    [Description("The patch version, same major and minor as the solution, for example 1.0.1.0.")]
    public required string Version { get; init; }

    public string? DisplayName { get; init; }
}

public sealed class RollUpDefinition
{
    [Description("The solution's new version, for example 2.0.0.0.")]
    public required string Version { get; init; }

    public string? DisplayName { get; init; }
}

/// <summary>
/// Plans solution_apply in this order: publisher, solution, patch, components, roll-up. Every check reads the
/// environment, so a spec sent again plans nothing.
/// </summary>
public sealed partial class SolutionPlanner : IComponentPlanner<SolutionApplySpec>
{
    public const string Family = "solution";

    [GeneratedRegex(@"^\d+\.\d+\.\d+\.\d+$")]
    private static partial Regex VersionPattern();

    [GeneratedRegex("^[A-Za-z_][A-Za-z0-9_]*$")]
    private static partial Regex UniqueNamePattern();

    [GeneratedRegex("^[A-Za-z][A-Za-z0-9]{1,7}$")]
    private static partial Regex PrefixPattern();

    private static readonly HashSet<string> SystemSolutions = new(StringComparer.OrdinalIgnoreCase) { "Default", "Active", "Basic" };

    public async Task<Plan> PlanAsync(SolutionApplySpec spec, PlanContext context, CancellationToken ct)
    {
        Validate(spec);
        var client = context.Client;
        var steps = new List<PlanStep>();
        var name = spec.Solution.UniqueName.Trim();
        var locks = new List<string> { $"solution:{name.ToLowerInvariant()}" };

        if (spec.Publisher is { } publisher) await PublisherAsync(client, publisher, steps, ct);

        var solution = await FindSolutionAsync(client, name, ct);
        if (solution?.GetAttributeValue<EntityReference>("parentsolutionid") is { } parentRef && solution.GetAttributeValue<bool?>("ismanaged") != true)
        {
            // A patch takes components only; its name, version and publisher come from its parent.
            var parentName = parentRef.Name
                ?? (await client.RetrieveAsync("solution", parentRef.Id, new ColumnSet("uniquename"), ct))?.GetAttributeValue<string>("uniquename")
                ?? "its parent solution";
            if (spec.Publisher is not null || spec.Patch is not null || spec.RollUp is not null
                || spec.Solution.DisplayName is not null || spec.Solution.Version is not null || spec.Solution.Description is not null || spec.Solution.Publisher is not null)
                throw Invalid($"Solution {name} is a patch of {parentName}; give only components to add to it, or apply {parentName} to change it.");
            await ComponentsAsync(client, spec.Components, new ComponentTarget(name, solution.Id), steps, ct);
            return new Plan(steps, lockKeys: locks);
        }

        if (solution is null)
        {
            var publisherName = spec.Solution.Publisher ?? spec.Publisher?.UniqueName
                ?? throw Invalid($"Solution {name} does not exist yet; a new solution needs solution.publisher.");
            if (string.IsNullOrWhiteSpace(spec.Solution.DisplayName)) throw Invalid($"Solution {name} does not exist yet; a new solution needs displayName.");
            var publisherRow = await FindAsync(client, "publisher", "uniquename", publisherName, ct);
            if (publisherRow is null && !string.Equals(publisherName, spec.Publisher?.UniqueName, StringComparison.OrdinalIgnoreCase))
                throw Invalid($"Publisher {publisherName} does not exist. Give publisher to create it.");
            var version = spec.Solution.Version ?? "1.0.0.0";
            steps.Add(new PlanStep
            {
                Op = "createSolution",
                Target = name,
                Detail = $"{spec.Solution.DisplayName}; publisher {publisherName}; version {version}{(spec.Solution.Description is null ? "" : $"; {spec.Solution.Description}")}",
                SolutionAware = false,
                Action = async (step, token) =>
                {
                    var owner = await FindAsync(step.Client, "publisher", "uniquename", publisherName, token)
                        ?? throw Invalid($"Publisher {publisherName} does not exist.");
                    var row = new Entity("solution")
                    {
                        ["uniquename"] = name,
                        ["friendlyname"] = spec.Solution.DisplayName,
                        ["version"] = version,
                        ["publisherid"] = owner.ToEntityReference(),
                    };
                    if (spec.Solution.Description is not null) row["description"] = spec.Solution.Description;
                    step.Ids.Add((await step.Client.CreateAsync(row, token)).ToString("D"));
                },
            });
        }
        else
        {
            if (solution.GetAttributeValue<bool?>("ismanaged") == true)
                return new Plan([PlanStep.Blocked("updateSolution", name, $"Solution {name} is managed; it can only change by importing a new version.")], lockKeys: locks);
            if (SystemSolutions.Contains(name)) throw Invalid($"Solution {name} is a system solution; apply your own solution instead.");

            var update = new Entity("solution", solution.Id);
            var changes = new List<string>();
            Compare(solution, update, changes, "friendlyname", spec.Solution.DisplayName, "name");
            Compare(solution, update, changes, "version", spec.Solution.Version, "version");
            Compare(solution, update, changes, "description", spec.Solution.Description, "description");
            if (spec.Solution.Publisher is { } wanted
                && solution.GetAttributeValue<EntityReference>("publisherid") is { } owner
                && await client.RetrieveAsync("publisher", owner.Id, new ColumnSet("uniquename"), ct) is { } current
                && !string.Equals(current.GetAttributeValue<string>("uniquename"), wanted, StringComparison.OrdinalIgnoreCase))
            {
                steps.Add(PlanStep.Blocked("updateSolution", name, $"The publisher of a solution cannot change (it is {current.GetAttributeValue<string>("uniquename")})."));
            }

            if (changes.Count > 0)
            {
                steps.Add(new PlanStep
                {
                    Op = "updateSolution",
                    Target = name,
                    Detail = string.Join("; ", changes),
                    Request = new UpdateRequest { Target = update },
                    SolutionAware = false,
                });
            }
        }

        var target = spec.Patch is { } patch
            ? await PatchAsync(client, name, solution, patch, steps, ct)
            : new ComponentTarget(name, solution?.Id);
        if (target.Name is { } targetName && !string.Equals(targetName, name, StringComparison.OrdinalIgnoreCase))
            locks.Add($"solution:{targetName.ToLowerInvariant()}");
        await ComponentsAsync(client, spec.Components, target, steps, ct);

        if (spec.RollUp is { } rollUp) await RollUpAsync(client, name, solution, rollUp, steps, ct);
        return new Plan(steps, lockKeys: locks);
    }

    /// <summary>
    /// The solution or patch the components go into. A patch this call creates has no name or id until its step runs,
    /// so the create step fills in the name for the add steps after it.
    /// </summary>
    private sealed class ComponentTarget(string? name, Guid? id, string? pendingLabel = null)
    {
        public string? Name { get; set; } = name;

        public Guid? Id { get; } = id;

        /// <summary>How the plan names a patch that does not exist yet, for example "the new patch 1.0.1.0".</summary>
        public string? PendingLabel { get; } = pendingLabel;
    }

    /// <summary>
    /// Plans adding the components to the target. The in-solution checks read the target itself, so a view goes into a
    /// patch even when the parent solution holds its table with all subcomponents.
    /// </summary>
    private static async Task ComponentsAsync(
        IAgentClient client, List<SolutionComponentDefinition>? components, ComponentTarget target, List<PlanStep> steps, CancellationToken ct)
    {
        // A table in the target with all its subcomponents holds its columns, keys, forms and views; so does a table
        // this call adds, since AddSolutionComponent includes subcomponents. Adding one of those again writes no row.
        var tablesInSpec = (components ?? []).Where(c => c.Kind == ComponentKind.Table).Select(c => c.Name.Trim()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var tablesWithSubcomponents = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        foreach (var (component, index) in (components ?? []).Select((c, i) => (c, i)))
        {
            if (ComponentKinds.NeedsTable(component.Kind) && component.Table?.Trim().ToLowerInvariant() is { Length: > 0 } parent)
            {
                if (!tablesWithSubcomponents.TryGetValue(parent, out var included))
                {
                    var state = target.Id is { } targetId ? await TableStateAsync(client, targetId, parent, ct) : null;
                    included = state is { } inSolution ? inSolution : tablesInSpec.Contains(parent);
                    tablesWithSubcomponents[parent] = included;
                }

                if (included) continue;
            }

            var found = await ComponentKinds.FindAsync(client, component.Kind, component.Name, component.Table, ct);
            var label = $"{ComponentKinds.Name(component.Kind)} {found?.Label ?? component.Name}";
            if (found is null)
            {
                steps.Add(PlanStep.Blocked("addComponent", label, $"components[{index}]: {label} was not found."));
                continue;
            }

            if (found.ComponentType == 0)
            {
                steps.Add(PlanStep.Unsupported("addComponent", label, $"This environment has no solution component type for {ComponentKinds.Name(component.Kind)}."));
                continue;
            }

            if (target.Id is { } id && await ComponentKinds.InSolutionAsync(client, id, found.Id, ct)) continue;
            var addRequired = component.AddRequired ?? false;
            var detail = $"type {found.ComponentType}; id {found.Id:D}{(addRequired ? "; with required components" : "")}"
                + (target.PendingLabel is { } pending ? $"; into {pending}" : "");
            if (target.Name is { } knownName)
            {
                steps.Add(new PlanStep
                {
                    Op = "addComponent",
                    Target = label,
                    Detail = detail,
                    Request = AddRequest(found.Id, found.ComponentType, knownName, addRequired),
                    SolutionAware = false,
                });
                continue;
            }

            var (componentId, componentType) = (found.Id, found.ComponentType);
            steps.Add(new PlanStep
            {
                Op = "addComponent",
                Target = label,
                Detail = detail,
                SolutionAware = false,
                Action = async (step, token) =>
                {
                    var solutionName = target.Name ?? throw Invalid($"The patch to add {label} to was not created.");
                    await step.Client.ExecuteAsync(AddRequest(componentId, componentType, solutionName, addRequired), token);
                },
            });
        }
    }

    private static AddSolutionComponentRequest AddRequest(Guid componentId, int componentType, string solutionName, bool addRequired) => new()
    {
        ComponentId = componentId,
        ComponentType = componentType,
        SolutionUniqueName = solutionName,
        AddRequiredComponents = addRequired,
    };

    /// <summary>rootcomponentbehavior of a table added with all of its subcomponents.</summary>
    private const int IncludeSubcomponents = 0;

    /// <summary>
    /// Whether the solution holds the table with all of its subcomponents (true) or without them (false); null when the
    /// table is not in the solution.
    /// </summary>
    private static async Task<bool?> TableStateAsync(IAgentClient client, Guid solutionId, string table, CancellationToken ct)
    {
        var found = await ComponentKinds.FindAsync(client, ComponentKind.Table, table, null, ct);
        if (found is null) return null;
        var query = new QueryExpression("solutioncomponent") { NoLock = true, TopCount = 1, ColumnSet = new ColumnSet("rootcomponentbehavior") };
        query.Criteria.AddCondition("solutionid", ConditionOperator.Equal, solutionId);
        query.Criteria.AddCondition("objectid", ConditionOperator.Equal, found.Id);
        query.Criteria.AddCondition("componenttype", ConditionOperator.Equal, ComponentKinds.EntityType);
        var row = (await client.RetrieveMultipleAsync(query, ct)).Entities.FirstOrDefault();
        if (row is null) return null;
        return (row.GetAttributeValue<OptionSetValue>("rootcomponentbehavior")?.Value ?? IncludeSubcomponents) == IncludeSubcomponents;
    }

    private static async Task PublisherAsync(IAgentClient client, PublisherDefinition publisher, List<PlanStep> steps, CancellationToken ct)
    {
        var name = publisher.UniqueName.Trim();
        if (string.Equals(name, AgentPublishers.MicrosoftPublisher, StringComparison.OrdinalIgnoreCase))
            throw Invalid("Microsoft's publisher cannot be changed.");
        var row = await FindAsync(client, "publisher", "uniquename", name, ct);
        if (row is null)
        {
            if (publisher.Prefix is null || publisher.DisplayName is null || publisher.OptionValuePrefix is null)
                throw Invalid($"Publisher {name} does not exist yet; a new publisher needs displayName, prefix and optionValuePrefix.");
            var entity = new Entity("publisher")
            {
                ["uniquename"] = name,
                ["friendlyname"] = publisher.DisplayName,
                ["customizationprefix"] = publisher.Prefix.ToLowerInvariant(),
                ["customizationoptionvalueprefix"] = publisher.OptionValuePrefix,
            };
            if (publisher.Description is not null) entity["description"] = publisher.Description;
            steps.Add(new PlanStep
            {
                Op = "createPublisher",
                Target = name,
                Detail = $"{publisher.DisplayName}; prefix {publisher.Prefix.ToLowerInvariant()}; option values {publisher.OptionValuePrefix}",
                Request = new CreateRequest { Target = entity },
                SolutionAware = false,
            });
            return;
        }

        var update = new Entity("publisher", row.Id);
        var changes = new List<string>();
        Compare(row, update, changes, "friendlyname", publisher.DisplayName, "name");
        Compare(row, update, changes, "customizationprefix", publisher.Prefix?.ToLowerInvariant(), "prefix");
        Compare(row, update, changes, "description", publisher.Description, "description");
        if (publisher.OptionValuePrefix is { } prefix && row.GetAttributeValue<int?>("customizationoptionvalueprefix") != prefix)
        {
            update["customizationoptionvalueprefix"] = prefix;
            changes.Add($"option values {row.GetAttributeValue<int?>("customizationoptionvalueprefix")} → {prefix}");
        }

        if (changes.Count == 0) return;
        steps.Add(new PlanStep
        {
            Op = "updatePublisher",
            Target = name,
            Detail = string.Join("; ", changes),
            Request = new UpdateRequest { Target = update },
            SolutionAware = false,
        });
    }

    /// <summary>Plans the patch with this version and returns it as the target of the components.</summary>
    private static async Task<ComponentTarget> PatchAsync(
        IAgentClient client, string name, Entity? solution, PatchDefinition patch, List<PlanStep> steps, CancellationToken ct)
    {
        if (solution is not null)
        {
            var query = new QueryExpression("solution") { NoLock = true, ColumnSet = new ColumnSet("version", "uniquename") };
            query.Criteria.AddCondition("parentsolutionid", ConditionOperator.Equal, solution.Id);
            var patches = (await client.RetrieveMultipleAsync(query, ct)).Entities;
            if (patches.FirstOrDefault(p => p.GetAttributeValue<string>("version") == patch.Version) is { } existing)
                return new ComponentTarget(existing.GetAttributeValue<string>("uniquename"), existing.Id);
        }

        var target = new ComponentTarget(null, null, $"the new patch {patch.Version}");
        steps.Add(new PlanStep
        {
            Op = "createPatch",
            Target = name,
            Detail = $"version {patch.Version}{(patch.DisplayName is null ? "" : $"; {patch.DisplayName}")}",
            SolutionAware = false,
            Action = async (step, token) =>
            {
                var response = await step.Client.ExecuteAsync(new CloneAsPatchRequest
                {
                    ParentSolutionUniqueName = name,
                    DisplayName = patch.DisplayName ?? $"{name} patch",
                    VersionNumber = patch.Version,
                }, token);
                if (response.Results.TryGetValue("SolutionId", out var id) && id is Guid guid)
                {
                    step.Ids.Add(guid.ToString("D"));
                    var created = await step.Client.RetrieveAsync("solution", guid, new ColumnSet("uniquename"), token);
                    target.Name = created?.GetAttributeValue<string>("uniquename");
                }
            },
        });
        return target;
    }

    private static async Task RollUpAsync(IAgentClient client, string name, Entity? solution, RollUpDefinition rollUp, List<PlanStep> steps, CancellationToken ct)
    {
        if (solution is not null)
        {
            var query = new QueryExpression("solution") { NoLock = true, TopCount = 1, ColumnSet = new ColumnSet("version") };
            query.Criteria.AddCondition("parentsolutionid", ConditionOperator.Equal, solution.Id);
            var hasPatches = (await client.RetrieveMultipleAsync(query, ct)).Entities.Count > 0;
            if (!hasPatches && solution.GetAttributeValue<string>("version") == rollUp.Version) return;
        }

        steps.Add(new PlanStep
        {
            Op = "rollUpPatches",
            Target = name,
            Effect = PlanEffect.Destructive,
            Detail = $"new version {rollUp.Version}; the patches are merged into the solution and deleted",
            SolutionAware = false,
            Request = new CloneAsSolutionRequest
            {
                ParentSolutionUniqueName = name,
                DisplayName = rollUp.DisplayName ?? solution?.GetAttributeValue<string>("friendlyname") ?? name,
                VersionNumber = rollUp.Version,
            },
        });
    }

    private static void Compare(Entity row, Entity update, List<string> changes, string column, string? wanted, string what)
    {
        if (wanted is null || string.Equals(row.GetAttributeValue<string>(column) ?? "", wanted, StringComparison.Ordinal)) return;
        update[column] = wanted;
        changes.Add($"{what} {row.GetAttributeValue<string>(column)} → {wanted}");
    }

    private static void Validate(SolutionApplySpec spec)
    {
        var name = spec.Solution?.UniqueName ?? throw Invalid("solution is required.");
        if (!UniqueNamePattern().IsMatch(name.Trim())) throw Invalid("solution.uniqueName may only hold letters, digits and underscores, and must not start with a digit.");
        foreach (var (version, what) in new[] { (spec.Solution.Version, "solution.version"), (spec.Patch?.Version, "patch.version"), (spec.RollUp?.Version, "rollUp.version") })
            if (version is not null && !VersionPattern().IsMatch(version)) throw Invalid($"{what} must look like 1.0.0.0.");
        if (spec.Publisher is { } publisher)
        {
            if (!UniqueNamePattern().IsMatch(publisher.UniqueName.Trim())) throw Invalid("publisher.uniqueName may only hold letters, digits and underscores.");
            if (publisher.Prefix is { } prefix && (!PrefixPattern().IsMatch(prefix) || prefix.StartsWith("mscrm", StringComparison.OrdinalIgnoreCase)))
                throw Invalid("publisher.prefix must be 2 to 8 letters or digits, start with a letter, and not start with mscrm.");
            if (publisher.OptionValuePrefix is < 10000 or > 99999) throw Invalid("publisher.optionValuePrefix must be from 10000 to 99999.");
        }

        if (spec.Patch is not null && spec.RollUp is not null) throw Invalid("Give patch or rollUp, not both.");
    }

    internal static async Task<Entity?> FindSolutionAsync(IAgentClient client, string name, CancellationToken ct) =>
        await FindAsync(client, "solution", "uniquename", name, ct);

    private static async Task<Entity?> FindAsync(IAgentClient client, string table, string column, string value, CancellationToken ct)
    {
        var query = new QueryExpression(table) { NoLock = true, TopCount = 1, ColumnSet = new ColumnSet(true) };
        query.Criteria.AddCondition(column, ConditionOperator.Equal, value.Trim());
        return (await client.RetrieveMultipleAsync(query, ct)).Entities.FirstOrDefault();
    }

    private static AgentProblemException Invalid(string message) => new(AgentFaults.InvalidRequest(message));
}
