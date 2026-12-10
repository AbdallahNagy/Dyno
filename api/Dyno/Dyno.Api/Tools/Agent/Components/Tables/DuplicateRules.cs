using System.ComponentModel;
using System.Text.Json.Serialization;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.Agent.Components.Plugins;
using Dyno.Api.Tools.Agent.Components.Shared;
using Dyno.Api.Tools.Agent.Kernel;

namespace Dyno.Api.Tools.Agent.Components.Tables;

[JsonConverter(typeof(JsonStringEnumConverter<DuplicateMatch>))]
public enum DuplicateMatch
{
    [JsonStringEnumMemberName("exact")] Exact = 0,
    [JsonStringEnumMemberName("firstCharacters")] FirstCharacters = 1,
    [JsonStringEnumMemberName("lastCharacters")] LastCharacters = 2,
    [JsonStringEnumMemberName("sameDate")] SameDate = 3,
    [JsonStringEnumMemberName("sameDateTime")] SameDateTime = 4,
    [JsonStringEnumMemberName("choiceLabel")] ChoiceLabel = 5,
    [JsonStringEnumMemberName("choiceValue")] ChoiceValue = 6,
}

[Description("A duplicate detection rule for rows of this table; name finds it. Its conditions replace the rule's conditions; all must match.")]
public sealed class DuplicateRuleDefinition
{
    public required string Name { get; init; }

    public string? Description { get; init; }

    [Description("Logical name of the table rows are compared with. Default: this table.")]
    public string? MatchingTable { get; init; }

    public bool? CaseSensitive { get; init; }

    [Description("Skip inactive matching rows.")]
    public bool? ExcludeInactive { get; init; }

    [Description("Only published rules detect duplicates; at most 5 per table. Default true.")]
    public bool? Published { get; init; }

    public required List<DuplicateConditionDefinition> Conditions { get; init; }
}

public sealed class DuplicateConditionDefinition
{
    [Description("Logical name of a column of this table.")]
    public required string Column { get; init; }

    [Description("Column of the matching table. Default: the same name.")]
    public string? MatchingColumn { get; init; }

    [Description("Default exact. Use exact for choice columns; choiceLabel and choiceValue are read-only, from older rules.")]
    public DuplicateMatch? Match { get; init; }

    [Description("How many characters, for firstCharacters and lastCharacters only.")]
    public int? Characters { get; init; }

    [Description("Blank values never match.")]
    public bool? IgnoreBlank { get; init; }
}

/// <summary>A duplicate rule as stored: its row and its condition rows.</summary>
public sealed record DuplicateRuleRow(Entity Rule, IReadOnlyList<Entity> Conditions)
{
    public string Name => Rule.GetAttributeValue<string>("name") ?? "";

    public bool Published => Rule.GetAttributeValue<OptionSetValue>("statuscode")?.Value == DuplicateRules.PublishedStatus;
}

/// <summary>
/// Duplicate detection rules (duplicaterule and duplicaterulecondition rows) for table_apply. A published rule cannot
/// change, so a change unpublishes it first and publishes it again after; publishing is an async job that apply waits
/// for. Rows and SDK messages only, so it works the same online and on-premises.
/// </summary>
public static class DuplicateRules
{
    /// <summary>The solution component table; its component type comes from solutioncomponentdefinition, since Dataverse refuses the classic 44.</summary>
    public const string ComponentTable = "duplicaterule";
    public const int PublishedStatus = 2;
    public const int MaxPublished = 5;

    public static async Task<List<DuplicateRuleRow>> ReadAsync(IAgentClient client, string table, CancellationToken ct)
    {
        var query = new QueryExpression("duplicaterule")
        {
            NoLock = true,
            ColumnSet = new ColumnSet("name", "description", "baseentityname", "matchingentityname", "iscasesensitive", "excludeinactiverecords", "statecode", "statuscode"),
        };
        query.Criteria.AddCondition("baseentityname", ConditionOperator.Equal, table);
        var rules = (await client.RetrieveMultipleAsync(query, ct)).Entities;
        var result = new List<DuplicateRuleRow>();
        foreach (var rule in rules)
        {
            var conditions = new QueryExpression("duplicaterulecondition")
            {
                NoLock = true,
                ColumnSet = new ColumnSet("baseattributename", "matchingattributename", "operatorcode", "operatorparam", "ignoreblankvalues"),
            };
            conditions.Criteria.AddCondition("regardingobjectid", ConditionOperator.Equal, rule.Id);
            result.Add(new DuplicateRuleRow(rule, [.. (await client.RetrieveMultipleAsync(conditions, ct)).Entities]));
        }

        return result;
    }

    /// <summary>A rule in table_apply's shape.</summary>
    public static DuplicateRuleDefinition Describe(DuplicateRuleRow row, string table)
    {
        var matching = row.Rule.GetAttributeValue<string>("matchingentityname");
        return new DuplicateRuleDefinition
        {
            Name = row.Name,
            Description = row.Rule.GetAttributeValue<string>("description") is { Length: > 0 } text ? text : null,
            MatchingTable = string.Equals(matching, table, StringComparison.OrdinalIgnoreCase) ? null : matching,
            CaseSensitive = row.Rule.GetAttributeValue<bool?>("iscasesensitive") ?? false,
            ExcludeInactive = row.Rule.GetAttributeValue<bool?>("excludeinactiverecords") ?? false,
            Published = row.Published,
            Conditions = [.. row.Conditions.Select(c =>
            {
                var column = c.GetAttributeValue<string>("baseattributename") ?? "";
                var other = c.GetAttributeValue<string>("matchingattributename");
                var match = (DuplicateMatch)(c.GetAttributeValue<OptionSetValue>("operatorcode")?.Value ?? 0);
                return new DuplicateConditionDefinition
                {
                    Column = column,
                    MatchingColumn = string.Equals(other, column, StringComparison.OrdinalIgnoreCase) ? null : other,
                    Match = match,
                    Characters = HasCharacters(match) ? c.GetAttributeValue<int?>("operatorparam") : null,
                    IgnoreBlank = c.GetAttributeValue<bool?>("ignoreblankvalues") ?? false,
                };
            })],
        };
    }

    public static bool HasCharacters(DuplicateMatch match) => match is DuplicateMatch.FirstCharacters or DuplicateMatch.LastCharacters;

    /// <summary>
    /// Operator codes 5 and 6 (pick list label and value) exist on duplicaterulecondition, but creating a condition
    /// with them fails with "The operator is not valid or it is not supported" (0x80048415). Choice columns compare
    /// with exact, as the rule designer does. They stay in the enum so older rules still read back.
    /// </summary>
    public static bool CanCreate(DuplicateMatch match) => match is not (DuplicateMatch.ChoiceLabel or DuplicateMatch.ChoiceValue);

    public static string MatchName(DuplicateMatch match) => match switch
    {
        DuplicateMatch.FirstCharacters => "first characters",
        DuplicateMatch.LastCharacters => "last characters",
        DuplicateMatch.SameDate => "same date",
        DuplicateMatch.SameDateTime => "same date and time",
        DuplicateMatch.ChoiceLabel => "same choice label",
        DuplicateMatch.ChoiceValue => "same choice value",
        _ => "exact",
    };

    public static string ConditionText(string column, string matchingColumn, DuplicateMatch match, int? characters, bool? ignoreBlank)
    {
        var text = string.Equals(column, matchingColumn, StringComparison.OrdinalIgnoreCase) ? column : $"{column} = {matchingColumn}";
        text += $" {MatchName(match)}";
        if (HasCharacters(match)) text += $" {characters}";
        if (ignoreBlank == true) text += ", blanks never match";
        return text;
    }

    /// <summary>Publishes a rule and waits for the job, which builds the match codes of the table's rows.</summary>
    public static async Task PublishAsync(IAgentClient client, Guid id, string name, Func<TimeSpan, CancellationToken, Task>? delay, CancellationToken ct)
    {
        var response = (PublishDuplicateRuleResponse)await client.ExecuteAsync(new PublishDuplicateRuleRequest { DuplicateRuleId = id }, ct);
        var status = await new AsyncJobs(client, delay).WaitAsync(response.JobId, null, ct);
        if (!status.Succeeded)
            throw new AgentProblemException(new AgentProblem(StatusCodes.Status502BadGateway, "DataverseFault", $"Publishing duplicate rule {name} failed: {status.Message}"));
    }

    public static Task UnpublishAsync(IAgentClient client, Guid id, CancellationToken ct) =>
        client.ExecuteAsync(new UnpublishDuplicateRuleRequest { DuplicateRuleId = id }, ct);

    public static Entity Condition(Guid rule, string column, string matchingColumn, DuplicateMatch match, int? characters, bool? ignoreBlank)
    {
        var row = new Entity("duplicaterulecondition")
        {
            ["regardingobjectid"] = new EntityReference("duplicaterule", rule),
            ["baseattributename"] = column,
            ["matchingattributename"] = matchingColumn,
            ["operatorcode"] = new OptionSetValue((int)match),
        };
        if (HasCharacters(match)) row["operatorparam"] = characters;
        if (ignoreBlank is { } ignore) row["ignoreblankvalues"] = ignore;
        return row;
    }

    /// <summary>
    /// Adds a rule to the call's solution. AddSolutionComponent refuses the classic type 44 ("Invalid component type
    /// provided 44", seen on PL400), so the type is read from solutioncomponentdefinition; without one the rule stays
    /// out of the solution.
    /// </summary>
    public static async Task AddToSolutionAsync(StepContext step, Guid id, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(step.SolutionUniqueName)) return;
        var type = await ComponentKinds.ComponentTypeOfTableAsync(step.Client, ComponentTable, ct);
        if (type == 0) return;
        await PluginDeployPlanner.AddToSolutionAsync(step, id, type, ct);
    }

    /// <summary>The logical names of a table's columns, plus the ones a spec is about to add.</summary>
    public static HashSet<string> Columns(EntityMetadata? table, IEnumerable<string> adding)
    {
        var names = new HashSet<string>((table?.Attributes ?? []).Select(a => a.LogicalName), StringComparer.OrdinalIgnoreCase);
        foreach (var name in adding) names.Add(name.ToLowerInvariant());
        return names;
    }
}
