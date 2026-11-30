using System.ComponentModel;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Xml.Linq;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.Agent.Components.Plugins;
using Dyno.Api.Tools.Agent.Components.Processes;
using Dyno.Api.Tools.Agent.Components.Shared;
using Dyno.Api.Tools.Agent.Kernel;

namespace Dyno.Api.Tools.Agent.Components.Tables;

[JsonConverter(typeof(JsonStringEnumConverter<BusinessRuleScope>))]
public enum BusinessRuleScope
{
    [JsonStringEnumMemberName("allForms")] AllForms,
    [JsonStringEnumMemberName("entity")] Entity,
}

[JsonConverter(typeof(JsonStringEnumConverter<BusinessRuleOperator>))]
public enum BusinessRuleOperator
{
    [JsonStringEnumMemberName("equals")] Equals,
    [JsonStringEnumMemberName("notEquals")] NotEquals,
    [JsonStringEnumMemberName("hasValue")] HasValue,
    [JsonStringEnumMemberName("noValue")] NoValue,
    [JsonStringEnumMemberName("greaterThan")] GreaterThan,
    [JsonStringEnumMemberName("greaterOrEqual")] GreaterOrEqual,
    [JsonStringEnumMemberName("lessThan")] LessThan,
    [JsonStringEnumMemberName("lessOrEqual")] LessOrEqual,
}

[JsonConverter(typeof(JsonStringEnumConverter<BusinessRuleMatch>))]
public enum BusinessRuleMatch
{
    [JsonStringEnumMemberName("all")] All,
    [JsonStringEnumMemberName("any")] Any,
}

[JsonConverter(typeof(JsonStringEnumConverter<BusinessRuleActionKind>))]
public enum BusinessRuleActionKind
{
    [JsonStringEnumMemberName("show")] Show,
    [JsonStringEnumMemberName("hide")] Hide,
    [JsonStringEnumMemberName("lock")] Lock,
    [JsonStringEnumMemberName("unlock")] Unlock,
    [JsonStringEnumMemberName("require")] Require,
    [JsonStringEnumMemberName("optional")] Optional,
    [JsonStringEnumMemberName("setValue")] SetValue,
    [JsonStringEnumMemberName("setDefault")] SetDefault,
    [JsonStringEnumMemberName("showError")] ShowError,
    [JsonStringEnumMemberName("recommend")] Recommend,
}

[Description("A business rule on this table; name finds it. The first branch whose conditions hold acts, else otherwise. Its logic replaces the rule's logic.")]
public sealed class BusinessRuleDefinition
{
    public required string Name { get; init; }

    public string? Description { get; init; }

    [Description("allForms (default): every form. entity: also on the server at every save.")]
    public BusinessRuleScope? Scope { get; init; }

    [Description("Default true.")]
    public bool? Active { get; init; }

    public required List<BusinessRuleBranch> Branches { get; init; }

    [Description("Actions when no branch's conditions hold.")]
    public List<BusinessRuleAction>? Otherwise { get; init; }
}

public sealed class BusinessRuleBranch
{
    [Description("One or more conditions.")]
    public required List<BusinessRuleCondition> When { get; init; }

    [Description("all (default): every condition holds. any: at least one.")]
    public BusinessRuleMatch? Match { get; init; }

    public required List<BusinessRuleAction> Then { get; init; }
}

public sealed class BusinessRuleCondition
{
    [Description("Logical name of a column of this table. hasValue and noValue take any column.")]
    public required string Column { get; init; }

    [Description("equals, notEquals: text, choice, yes/no, whole number or lookup columns. greaterThan, greaterOrEqual, lessThan, lessOrEqual: whole numbers.")]
    public required BusinessRuleOperator Operator { get; init; }

    [Description("Text, a choice value, true/false, a whole number, or for a lookup {table, id, name}.")]
    public JsonElement? Value { get; init; }
}

public sealed class BusinessRuleAction
{
    [Description("show, hide, lock, unlock, require, optional; setValue (value or fromColumn); setDefault (value, on new rows); showError (message); recommend (message as title, details, apply).")]
    public required BusinessRuleActionKind Action { get; init; }

    [Description("Logical name of a column of this table.")]
    public required string Column { get; init; }

    [Description("setValue, setDefault: text, a choice value, true/false or a whole number.")]
    public JsonElement? Value { get; init; }

    [Description("setValue only, instead of value: a column of the same type to copy.")]
    public string? FromColumn { get; init; }

    [Description("showError: the error. recommend: the title.")]
    public string? Message { get; init; }

    [Description("recommend only: the text under the title.")]
    public string? Details { get; init; }

    [Description("recommend only: the setValue actions applying the recommendation runs.")]
    public List<BusinessRuleAction>? Apply { get; init; }
}

/// <summary>How a business rule compares or sets a column.</summary>
public enum RuleKind { Text, Choice, Bool, Integer, Lookup, Date, Other }

/// <summary>
/// A value as written: the text, the choice value, 1/0 for yes/no, or the number. For a lookup, <see cref="Literal"/>
/// is the row's id and <see cref="Table"/> and <see cref="Name"/> say which row.
/// </summary>
public sealed record RuleValue(RuleKind Kind, string Literal, string? Table = null, string? Name = null);

public sealed record RuleCondition(string Column, BusinessRuleOperator Operator, RuleValue? Value = null);

/// <summary>An action. setValue copies <see cref="FromColumn"/> (of <see cref="FromKind"/>) when it is set.</summary>
public sealed record RuleAction(
    BusinessRuleActionKind Kind,
    string Column,
    RuleValue? Value = null,
    string? FromColumn = null,
    RuleKind? FromKind = null,
    string? Message = null,
    string? Details = null,
    IReadOnlyList<RuleAction>? Apply = null);

/// <summary>One branch; <see cref="When"/> is empty for otherwise, which is always last.</summary>
public sealed record RuleBranch(IReadOnlyList<RuleCondition> When, bool Any, IReadOnlyList<RuleAction> Then)
{
    [JsonIgnore]
    public bool Otherwise => When.Count == 0;
}

/// <summary>What table_apply knows about a column a rule uses.</summary>
public sealed record RuleColumn(bool Exists, RuleKind Kind, IReadOnlyCollection<int>? Options = null, IReadOnlyCollection<string>? Targets = null);

/// <summary>What <see cref="BusinessRules.Read"/> found, and what table_apply cannot write back.</summary>
public sealed class RuleReading
{
    public List<RuleBranch> Branches { get; } = [];

    public List<string> Problems { get; } = [];
}

/// <summary>A business rule as stored: its definition row (type 1).</summary>
public sealed record BusinessRuleRow(Entity Row)
{
    public string Name => Row.GetAttributeValue<string>("name") ?? "";

    public bool Active => Row.GetAttributeValue<OptionSetValue>("statecode")?.Value == 1;

    public BusinessRuleScope Scope => Row.GetAttributeValue<OptionSetValue>("processtriggerscope")?.Value == BusinessRules.EntityScope
        ? BusinessRuleScope.Entity
        : BusinessRuleScope.AllForms;

    public bool OneForm => Row.GetAttributeValue<Guid?>("processtriggerformid") is { } form && form != Guid.Empty;

    public bool Managed => Row.GetAttributeValue<bool?>("ismanaged") == true;

    /// <summary>The workflow mode; a row without one reads as real-time.</summary>
    public int Mode => Row.GetAttributeValue<OptionSetValue>("mode")?.Value ?? BusinessRules.RealTimeMode;
}

/// <summary>
/// Business rules for table_apply: a workflow row of category 2 whose XAML runs on the server (entity scope) and whose
/// client data holds the script forms run. Both are written in the layout the designer saves (read from rules on
/// PL400): one ConditionSequence of ConditionBranches, the first that holds acts, and an otherwise branch on True.
/// A branch's conditions are combined with EvaluateLogicalCondition. Actions are SetVisibility, SetDisplayMode,
/// SetFieldRequiredLevel, SetAttributeValue, SetDefaultValue and SetMessage (errors and recommendations). Rules
/// that use more (else branches inside a condition, mixed and/or, formulas, other value types) are read as problems,
/// so table_apply leaves them to the designer.
/// </summary>
public static class BusinessRules
{
    public const int Category = 2;
    public const int FormScope = 1;
    public const int EntityScope = 2;

    /// <summary>Workflow mode 1: business rules run real-time. Mode 0 (background) makes an entity-scope rule an async job.</summary>
    public const int RealTimeMode = 1;
    public const int MaxConditions = 10;

    private const string Version = "Version=9.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35";
    private static readonly XNamespace Mcwc = $"clr-namespace:Microsoft.Crm.Workflow.ClientActivities;assembly=Microsoft.Crm.Workflow, {Version}";
    private static readonly XNamespace Mcwo = $"clr-namespace:Microsoft.Crm.Workflow.ObjectModel;assembly=Microsoft.Crm, {Version}";
    private const string PrimaryEntity = "[InputEntities(\"primaryEntity\")]";
    private const string TempEntity = "[CreatedEntities(\"primaryEntity#Temp\")]";
    private const string Recommendation = "RECOMMENDATION";

    // ── Rows ─────────────────────────────────────────────────────────────────

    public static async Task<List<BusinessRuleRow>> ReadAsync(IAgentClient client, string table, CancellationToken ct)
    {
        var query = new QueryExpression("workflow")
        {
            NoLock = true,
            ColumnSet = new ColumnSet("name", "description", "statecode", "processtriggerscope", "processtriggerformid", "xaml", "ismanaged", "mode"),
        };
        query.Criteria.AddCondition("category", ConditionOperator.Equal, Category);
        query.Criteria.AddCondition("type", ConditionOperator.Equal, 1);
        query.Criteria.AddCondition("primaryentity", ConditionOperator.Equal, table);
        return [.. (await client.RetrieveMultipleAsync(query, ct)).Entities.Select(e => new BusinessRuleRow(e))];
    }

    /// <summary>A rule in table_apply's shape, or the reason it cannot be one.</summary>
    public static (BusinessRuleDefinition? Rule, string? Problem) Describe(BusinessRuleRow row)
    {
        var reading = Read(row.Row.GetAttributeValue<string>("xaml") ?? "");
        if (row.OneForm) reading.Problems.Insert(0, "it runs on one form only.");
        if (reading.Problems.Count > 0) return (null, $"{row.Name}: {string.Join(" ", reading.Problems)}");
        return (new BusinessRuleDefinition
        {
            Name = row.Name,
            Description = row.Row.GetAttributeValue<string>("description") is { Length: > 0 } text ? text : null,
            Scope = row.Scope,
            Active = row.Active,
            Branches = [.. reading.Branches.Where(b => !b.Otherwise).Select(b => new BusinessRuleBranch
            {
                When = [.. b.When.Select(c => new BusinessRuleCondition { Column = c.Column, Operator = c.Operator, Value = Json(c.Value) })],
                Match = b.Any ? BusinessRuleMatch.Any : null,
                Then = [.. b.Then.Select(ActionOf)],
            })],
            Otherwise = reading.Branches.FirstOrDefault(b => b.Otherwise) is { } otherwise ? [.. otherwise.Then.Select(ActionOf)] : null,
        }, null);
    }

    private static BusinessRuleAction ActionOf(RuleAction action) => new()
    {
        Action = action.Kind,
        Column = action.Column,
        Value = Json(action.Value),
        FromColumn = action.FromColumn,
        Message = action.Message,
        Details = action.Details,
        Apply = action.Apply is null ? null : [.. action.Apply.Select(ActionOf)],
    };

    private static JsonElement? Json(RuleValue? value) => value?.Kind switch
    {
        RuleKind.Text => JsonSerializer.SerializeToElement(value.Literal),
        RuleKind.Choice or RuleKind.Integer => int.TryParse(value.Literal, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n)
            ? JsonSerializer.SerializeToElement(n)
            : JsonSerializer.SerializeToElement(value.Literal),
        RuleKind.Bool => JsonSerializer.SerializeToElement(Literals.Bool(value.Literal)),
        RuleKind.Lookup => JsonSerializer.SerializeToElement(new Dictionary<string, string>
        {
            ["table"] = value.Table ?? "",
            ["id"] = value.Literal,
            ["name"] = value.Name ?? "",
        }),
        _ => null,
    };

    /// <summary>How a rule compares or sets a column of this type.</summary>
    public static RuleKind KindOf(AttributeMetadata column) => column.AttributeType switch
    {
        AttributeTypeCode.String or AttributeTypeCode.Memo => RuleKind.Text,
        AttributeTypeCode.Picklist => RuleKind.Choice,
        AttributeTypeCode.Boolean => RuleKind.Bool,
        AttributeTypeCode.Integer => RuleKind.Integer,
        AttributeTypeCode.Lookup or AttributeTypeCode.Customer or AttributeTypeCode.Owner => RuleKind.Lookup,
        AttributeTypeCode.DateTime => RuleKind.Date,
        _ => RuleKind.Other,
    };

    public static RuleKind KindOf(ColumnType type) => type switch
    {
        ColumnType.Text or ColumnType.Memo => RuleKind.Text,
        ColumnType.Choice => RuleKind.Choice,
        ColumnType.Boolean => RuleKind.Bool,
        ColumnType.Integer => RuleKind.Integer,
        ColumnType.Lookup or ColumnType.Customer => RuleKind.Lookup,
        ColumnType.DateTime or ColumnType.DateOnly => RuleKind.Date,
        _ => RuleKind.Other,
    };

    private static string KindText(RuleKind kind) => kind switch
    {
        RuleKind.Text => "text",
        RuleKind.Choice => "choice",
        RuleKind.Bool => "yes/no",
        RuleKind.Integer => "whole number",
        RuleKind.Lookup => "lookup",
        RuleKind.Date => "date",
        _ => "other",
    };

    /// <summary>The value of a spec value for a column of this kind, or the reason it does not fit.</summary>
    public static (RuleValue? Value, string? Problem) Literal(JsonElement value, RuleKind kind) => kind switch
    {
        RuleKind.Text when value.ValueKind == JsonValueKind.String => (new RuleValue(kind, value.GetString()!), null),
        RuleKind.Text => (null, "needs text"),
        RuleKind.Choice when value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var n) => (new RuleValue(kind, n.ToString(CultureInfo.InvariantCulture)), null),
        RuleKind.Choice => (null, "needs a choice value (a whole number)"),
        RuleKind.Integer when value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var n) => (new RuleValue(kind, n.ToString(CultureInfo.InvariantCulture)), null),
        RuleKind.Integer => (null, "needs a whole number"),
        RuleKind.Bool when value.ValueKind is JsonValueKind.True or JsonValueKind.False => (new RuleValue(kind, value.GetBoolean() ? "1" : "0"), null),
        RuleKind.Bool => (null, "needs true or false"),
        RuleKind.Lookup => LookupLiteral(value),
        _ => (null, "is not a column business rules can compare with a value"),
    };

    private static (RuleValue? Value, string? Problem) LookupLiteral(JsonElement value)
    {
        const string shape = "needs {table, id, name} of the row it points to";
        if (value.ValueKind != JsonValueKind.Object) return (null, shape);
        string? Text(string property) =>
            value.EnumerateObject().FirstOrDefault(p => string.Equals(p.Name, property, StringComparison.OrdinalIgnoreCase)) is { Value.ValueKind: JsonValueKind.String } p
                ? p.Value.GetString()
                : null;
        var table = Text("table")?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(table) || !Guid.TryParse(Text("id"), out var id)) return (null, shape);
        return (new RuleValue(RuleKind.Lookup, id.ToString("D"), table, Text("name") ?? ""), null);
    }

    public static Guid NewId(string table, string name) => new(MD5.HashData(Encoding.UTF8.GetBytes($"businessrule|{table}|{name.ToLowerInvariant()}")));

    /// <summary>The id of a label, process or name a step needs, the same each time the rule is written.</summary>
    private static Guid StepId(Guid rule, int step, string part) => new(MD5.HashData(Encoding.UTF8.GetBytes($"businessrule|{rule:D}|{step}|{part}")));

    public static Task AddToSolutionAsync(StepContext step, Guid id, CancellationToken ct) =>
        PluginDeployPlanner.AddToSolutionAsync(step, id, ComponentKinds.WorkflowType, ct);

    public static Task SetStateAsync(IAgentClient client, Guid id, bool activate, CancellationToken ct) =>
        client.ExecuteAsync(new SetStateRequest
        {
            EntityMoniker = new EntityReference("workflow", id),
            State = new OptionSetValue(activate ? 1 : 0),
            Status = new OptionSetValue(activate ? 2 : 1),
        }, ct);

    public static bool Same(IReadOnlyList<RuleBranch> a, IReadOnlyList<RuleBranch> b) =>
        JsonSerializer.Serialize(a) == JsonSerializer.Serialize(b);

    /// <summary>The rule's logic in one line, for a plan step.</summary>
    public static string Summary(IReadOnlyList<RuleBranch> branches)
    {
        var parts = new List<string>();
        foreach (var (branch, i) in branches.Select((b, i) => (b, i)))
        {
            var head = branch.Otherwise
                ? "otherwise"
                : $"{(i == 0 ? "if" : "else if")} {string.Join(branch.Any ? " or " : " and ", branch.When.Select(ConditionText))}";
            parts.Add($"{head}: {string.Join(", ", branch.Then.Select(ActionText))}");
        }

        return string.Join("; ", parts);
    }

    private static string ConditionText(RuleCondition c) => c.Operator switch
    {
        BusinessRuleOperator.Equals => $"{c.Column} = {ValueText(c.Value)}",
        BusinessRuleOperator.NotEquals => $"{c.Column} ≠ {ValueText(c.Value)}",
        BusinessRuleOperator.GreaterThan => $"{c.Column} > {ValueText(c.Value)}",
        BusinessRuleOperator.GreaterOrEqual => $"{c.Column} ≥ {ValueText(c.Value)}",
        BusinessRuleOperator.LessThan => $"{c.Column} < {ValueText(c.Value)}",
        BusinessRuleOperator.LessOrEqual => $"{c.Column} ≤ {ValueText(c.Value)}",
        BusinessRuleOperator.HasValue => $"{c.Column} has a value",
        _ => $"{c.Column} is empty",
    };

    private static string ActionText(RuleAction a) => a.Kind switch
    {
        BusinessRuleActionKind.Show => $"show {a.Column}",
        BusinessRuleActionKind.Hide => $"hide {a.Column}",
        BusinessRuleActionKind.Lock => $"lock {a.Column}",
        BusinessRuleActionKind.Unlock => $"unlock {a.Column}",
        BusinessRuleActionKind.Require => $"require {a.Column}",
        BusinessRuleActionKind.Optional => $"make {a.Column} optional",
        BusinessRuleActionKind.SetDefault => $"default {a.Column} to {ValueText(a.Value)}",
        BusinessRuleActionKind.ShowError => $"show error '{a.Message}' on {a.Column}",
        BusinessRuleActionKind.Recommend => $"recommend '{a.Message}' on {a.Column} ({string.Join(", ", (a.Apply ?? []).Select(ActionText))})",
        _ when a.FromColumn is not null => $"set {a.Column} to {a.FromColumn}",
        _ => $"set {a.Column} to {ValueText(a.Value)}",
    };

    private static string ValueText(RuleValue? value) => value?.Kind switch
    {
        RuleKind.Text => $"'{value.Literal}'",
        RuleKind.Bool => Literals.Bool(value.Literal) ? "true" : "false",
        RuleKind.Lookup => $"{value.Table} '{(string.IsNullOrEmpty(value.Name) ? value.Literal : value.Name)}'",
        _ => value?.Literal ?? "",
    };

    // ── Reading ──────────────────────────────────────────────────────────────

    public static RuleReading Read(string xaml)
    {
        var reading = new RuleReading();
        XElement root;
        try
        {
            root = XElement.Parse(xaml);
        }
        catch (System.Xml.XmlException e)
        {
            reading.Problems.Add($"Its XAML could not be read: {e.Message}");
            return reading;
        }

        var workflow = root.Elements().FirstOrDefault(e => e.Name.LocalName == "Workflow");
        var sequences = workflow?.Elements().ToList() ?? [];
        if (sequences.Count != 1 || Activity(sequences[0]) != "ConditionSequence")
        {
            reading.Problems.Add("Its logic is not one list of conditions.");
            return reading;
        }

        var sequence = sequences[0];
        if (Keyed(sequence, "ContainsElseBranch")?.Value is "True") reading.Problems.Add("It has an else branch inside a condition.");
        var found = new Found();
        foreach (var element in Activities(sequence))
        {
            switch (element.Name.LocalName, Activity(element))
            {
                case ("GetEntityProperty", _):
                    found.Columns[VbText.Brackets(element.Attribute("Value")?.Value)] = element.Attribute("Attribute")?.Value ?? "";
                    break;
                case ("ActivityReference", "EvaluateExpression"):
                    if (Argument(element, "ExpressionOperator") != "CreateCrmType")
                    {
                        reading.Problems.Add($"It uses a {Argument(element, "ExpressionOperator")} expression.");
                        break;
                    }

                    found.Values[VbText.Brackets(Argument(element, "Result"))] = Value(Argument(element, "Parameters") ?? "", found.Values);
                    break;
                case ("ActivityReference", "EvaluateCondition"):
                    var parameters = VbText.Items(Argument(element, "Parameters") ?? "");
                    found.Conditions[VbText.Brackets(Argument(element, "Result"))] = (
                        Argument(element, "ConditionOperator") ?? "",
                        VbText.Brackets(Argument(element, "Operand")),
                        parameters.Count == 1 ? parameters[0] : null);
                    if (parameters.Count > 1) reading.Problems.Add("A condition compares with more than one value.");
                    break;
                case ("ActivityReference", "EvaluateLogicalCondition"):
                    found.Logicals[VbText.Brackets(Argument(element, "Result"))] = (
                        Argument(element, "LogicalOperator") ?? "",
                        VbText.Brackets(Argument(element, "LeftOperand")),
                        VbText.Brackets(Argument(element, "RightOperand")));
                    break;
                case ("ActivityReference", "ConditionBranch"):
                    Branch(element, found, reading);
                    break;
                default:
                    reading.Problems.Add($"It has a {Activity(element) ?? element.Name.LocalName} step.");
                    break;
            }
        }

        var otherwise = reading.Branches.FindIndex(b => b.Otherwise);
        if (otherwise >= 0 && otherwise != reading.Branches.Count - 1) reading.Problems.Add("A branch follows the otherwise branch.");
        if (reading.Branches.Count == 0) reading.Problems.Add("It has no conditions.");
        return reading;
    }

    /// <summary>What the steps before a branch computed, by the variable each wrote.</summary>
    private sealed class Found
    {
        public Dictionary<string, string> Columns { get; } = [];

        public Dictionary<string, (RuleValue? Value, string? Problem)> Values { get; } = [];

        public Dictionary<string, (string Operator, string Operand, string? Parameter)> Conditions { get; } = [];

        public Dictionary<string, (string Operator, string Left, string Right)> Logicals { get; } = [];
    }

    private static void Branch(XElement element, Found found, RuleReading reading)
    {
        var properties = Properties(element).ToList();
        if (properties.FirstOrDefault(p => Key(p) == "Else") is { } other && other.Name.LocalName != "Null")
            reading.Problems.Add("A condition has an else branch of its own.");
        var condition = VbText.Brackets(Argument(element, "Condition"));
        var when = new List<RuleCondition>();
        var any = false;
        if (condition != "True")
        {
            var leaves = new List<string>();
            var operators = new HashSet<string>();
            if (!Leaves(condition, found, leaves, operators, 0))
            {
                reading.Problems.Add("A condition is built in a way table_apply cannot read.");
                return;
            }

            if (operators.Count > 1)
            {
                reading.Problems.Add("A condition mixes and with or.");
                return;
            }

            any = operators.Contains("Or");
            foreach (var leaf in leaves)
            {
                if (Condition(found.Conditions[leaf], found, reading) is not { } read) return;
                when.Add(read);
            }
        }

        var then = properties.FirstOrDefault(p => Key(p) == "Then");
        reading.Branches.Add(new RuleBranch(when, any, Actions(then is null ? [] : Activities(then), reading, nested: false)));
    }

    /// <summary>The conditions an and/or tree combines, left to right.</summary>
    private static bool Leaves(string variable, Found found, List<string> leaves, HashSet<string> operators, int depth)
    {
        if (depth > MaxConditions) return false;
        if (found.Conditions.ContainsKey(variable))
        {
            leaves.Add(variable);
            return true;
        }

        if (!found.Logicals.TryGetValue(variable, out var logical) || logical.Operator is not ("And" or "Or")) return false;
        operators.Add(logical.Operator);
        return Leaves(logical.Left, found, leaves, operators, depth + 1) && Leaves(logical.Right, found, leaves, operators, depth + 1);
    }

    private static RuleCondition? Condition((string Operator, string Operand, string? Parameter) found, Found all, RuleReading reading)
    {
        BusinessRuleOperator? op = found.Operator switch
        {
            "Equal" => BusinessRuleOperator.Equals,
            "NotEqual" => BusinessRuleOperator.NotEquals,
            "NotNull" => BusinessRuleOperator.HasValue,
            "Null" => BusinessRuleOperator.NoValue,
            "GreaterThan" => BusinessRuleOperator.GreaterThan,
            "GreaterEqual" => BusinessRuleOperator.GreaterOrEqual,
            "LessThan" => BusinessRuleOperator.LessThan,
            "LessEqual" => BusinessRuleOperator.LessOrEqual,
            _ => null,
        };
        if (op is null)
        {
            reading.Problems.Add($"A condition uses the {found.Operator} operator.");
            return null;
        }

        if (!all.Columns.TryGetValue(found.Operand, out var column))
        {
            reading.Problems.Add("A condition compares something other than a column of the table.");
            return null;
        }

        if (!Valued(op.Value)) return new RuleCondition(column, op.Value);
        if (found.Parameter is null || !all.Values.TryGetValue(found.Parameter, out var value))
        {
            reading.Problems.Add($"The condition on {column} compares with another column or a formula.");
            return null;
        }

        if (value.Problem is { } problem)
        {
            reading.Problems.Add($"The condition on {column} {problem}");
            return null;
        }

        return new RuleCondition(column, op.Value, value.Value);
    }

    private static bool Valued(BusinessRuleOperator op) => op is not (BusinessRuleOperator.HasValue or BusinessRuleOperator.NoValue);

    private static List<RuleAction> Actions(IEnumerable<XElement> steps, RuleReading reading, bool nested)
    {
        var actions = new List<RuleAction>();
        foreach (var step in steps)
        {
            if (step.Name.LocalName != "Sequence")
            {
                reading.Problems.Add($"An action is a {Activity(step) ?? step.Name.LocalName}.");
                continue;
            }

            if (Action(step, reading) is { } action)
            {
                if (nested && action.Kind != BusinessRuleActionKind.SetValue)
                {
                    reading.Problems.Add("A recommendation does more than set values.");
                    continue;
                }

                actions.Add(action);
            }
        }

        return actions;
    }

    private static RuleAction? Action(XElement step, RuleReading reading)
    {
        var inner = step.Elements().Where(e => e.Name.LocalName != "Sequence.Variables").ToList();
        var names = inner.Select(e => e.Name.LocalName).ToList();
        if (inner.Count == 1)
        {
            var only = inner[0];
            var column = only.Attribute("ControlId")?.Value ?? "";
            switch (only.Name.LocalName)
            {
                case "SetVisibility":
                    return new RuleAction(IsTrue(only, "IsVisible") ? BusinessRuleActionKind.Show : BusinessRuleActionKind.Hide, column);
                case "SetDisplayMode":
                    return new RuleAction(IsTrue(only, "IsReadOnly") ? BusinessRuleActionKind.Lock : BusinessRuleActionKind.Unlock, column);
                case "SetMessage":
                    return Message(only, column, reading);
            }
        }

        if (names.SequenceEqual(["Assign", "Assign", "SetFieldRequiredLevel"]))
        {
            var level = inner[2].Attribute("RequiredLevel")?.Value;
            var column = inner[2].Attribute("ControlId")?.Value ?? "";
            if (level is "Required") return new RuleAction(BusinessRuleActionKind.Require, column);
            if (level is "None") return new RuleAction(BusinessRuleActionKind.Optional, column);
            reading.Problems.Add($"It makes {column} {level}.");
            return null;
        }

        if (inner.Count == 6 && names[0] == "Assign" && names[1] == "Assign" && names[3] == "SetEntityProperty" && names[5] == "Assign"
            && names[4] is "SetAttributeValue" or "SetDefaultValue")
        {
            var set = inner[3];
            var column = set.Attribute("Attribute")?.Value ?? "";
            var kind = names[4] == "SetDefaultValue" ? BusinessRuleActionKind.SetDefault : BusinessRuleActionKind.SetValue;
            if (inner[2].Name.LocalName == "GetEntityProperty" && kind == BusinessRuleActionKind.SetValue)
            {
                var type = KindOfType(TypeOf(inner[2].Elements().FirstOrDefault(e => e.Name.LocalName == "GetEntityProperty.TargetType")));
                if (type is null)
                {
                    reading.Problems.Add($"Setting {column} copies a column of a type table_apply cannot copy.");
                    return null;
                }

                return new RuleAction(kind, column, FromColumn: inner[2].Attribute("Attribute")?.Value ?? "", FromKind: type);
            }

            if (Activity(inner[2]) == "EvaluateExpression" && Argument(inner[2], "ExpressionOperator") == "CreateCrmType")
            {
                var value = Value(Argument(inner[2], "Parameters") ?? "", []);
                if (value.Problem is { } problem || value.Value is not { Kind: RuleKind.Text or RuleKind.Choice or RuleKind.Bool or RuleKind.Integer })
                {
                    reading.Problems.Add($"Setting {column} {value.Problem ?? "uses a value table_apply cannot write."}");
                    return null;
                }

                return new RuleAction(kind, column, value.Value);
            }
        }

        reading.Problems.Add($"It has a {names.FirstOrDefault(n => n is not ("Assign" or "ActivityReference" or "SetEntityProperty" or "GetEntityProperty")) ?? "step"} action.");
        return null;
    }

    private static RuleAction? Message(XElement message, string column, RuleReading reading)
    {
        var title = Label(message.Elements().FirstOrDefault(e => e.Name.LocalName == "SetMessage.StepLabels"));
        var level = message.Attribute("Level")?.Value;
        if (level == "[Nothing]") return new RuleAction(BusinessRuleActionKind.ShowError, column, Message: title);
        if (level != Recommendation)
        {
            reading.Problems.Add($"It shows a message of level {level}.");
            return null;
        }

        var composite = message.Elements().FirstOrDefault(e => e.Name.LocalName == "SetMessage.Activities")?.Elements().ToList() ?? [];
        if (composite.Count != 1 || Activity(composite[0]) != "ActionComposite")
        {
            reading.Problems.Add("A recommendation's actions are not one list.");
            return null;
        }

        var count = reading.Problems.Count;
        var apply = Actions(Activities(composite[0]), reading, nested: true);
        if (reading.Problems.Count > count) return null;
        return new RuleAction(BusinessRuleActionKind.Recommend, column, Message: title, Details: Label(Keyed(composite[0], "StepLabels")), Apply: apply);
    }

    /// <summary>The text of the first label in a StepLabels element.</summary>
    private static string Label(XElement? labels) =>
        labels?.Elements().FirstOrDefault(e => e.Name.LocalName == "StepLabel")?.Attribute("Description")?.Value ?? "";

    private static bool IsTrue(XElement element, string attribute) =>
        string.Equals(element.Attribute(attribute)?.Value, "True", StringComparison.OrdinalIgnoreCase);

    private static string? TypeOf(XElement? targetType) =>
        targetType?.Descendants().FirstOrDefault(e => e.Name.LocalName == "ReferenceLiteral")?.Attribute("Value")?.Value;

    /// <summary>The value of a CreateCrmType expression, from its parameter list.</summary>
    private static (RuleValue? Value, string? Problem) Value(string expression, Dictionary<string, (RuleValue? Value, string? Problem)> values)
    {
        var items = VbText.Items(expression);
        if (items.Count < 2) return (null, "uses a value table_apply cannot read.");
        var type = items[0][(items[0].LastIndexOf('.') + 1)..];
        var literal = VbText.Unquote(items[1]);
        switch (type)
        {
            case "String": return (new RuleValue(RuleKind.Text, literal), null);
            case "OptionSetValue": return (new RuleValue(RuleKind.Choice, literal), null);
            case "Boolean": return (new RuleValue(RuleKind.Bool, Literals.Bool(literal) ? "1" : "0"), null);
            case "Integer": return (new RuleValue(RuleKind.Integer, literal), null);
            case "Guid": return (new RuleValue(RuleKind.Other, Guid.TryParse(literal, out var guid) ? guid.ToString("D") : literal), null);
            case "EntityReference" when items.Count == 5 && values.TryGetValue(items[3], out var id) && id.Value is { Kind: RuleKind.Other } row:
                return (new RuleValue(RuleKind.Lookup, row.Literal, literal, VbText.Unquote(items[2])), null);
            default: return (null, $"uses a {type} value.");
        }
    }

    private static RuleKind? KindOfType(string? type) => type switch
    {
        "x:String" => RuleKind.Text,
        "mxs:OptionSetValue" => RuleKind.Choice,
        "x:Boolean" => RuleKind.Bool,
        "x:Int32" => RuleKind.Integer,
        "mxs:EntityReference" => RuleKind.Lookup,
        "s:DateTime" => RuleKind.Date,
        _ => null,
    };

    private static string TypeName(RuleKind kind) => kind switch
    {
        RuleKind.Text => "x:String",
        RuleKind.Choice => "mxs:OptionSetValue",
        RuleKind.Bool => "x:Boolean",
        RuleKind.Integer => "x:Int32",
        RuleKind.Lookup => "mxs:EntityReference",
        RuleKind.Date => "s:DateTime",
        _ => throw new ArgumentOutOfRangeException(nameof(kind)),
    };

    private static string? Activity(XElement element) =>
        element.Name.LocalName == "ActivityReference" ? Xns.CrmActivity(element.Attribute("AssemblyQualifiedName")?.Value) : null;

    private static string? Key(XElement element) => element.Attribute(Xns.X + "Key")?.Value;

    private static IEnumerable<XElement> Properties(XElement element) =>
        element.Elements().FirstOrDefault(e => e.Name.LocalName == "ActivityReference.Properties")?.Elements() ?? [];

    private static XElement? Keyed(XElement element, string key) => Properties(element).FirstOrDefault(p => Key(p) == key);

    private static IEnumerable<XElement> Activities(XElement element) => Keyed(element, "Activities")?.Elements() ?? [];

    private static string? Argument(XElement element, string key) =>
        element.Elements().FirstOrDefault(e => e.Name.LocalName == "ActivityReference.Arguments")?.Elements().FirstOrDefault(a => Key(a) == key)?.Value;

    // ── Step numbers ─────────────────────────────────────────────────────────

    /// <summary>
    /// The step number of each action, counted through the rule: a recommendation's own composite takes the number
    /// after it, and its actions the numbers after that. Labels and notification ids are made from these numbers.
    /// </summary>
    private static Dictionary<RuleAction, int> Numbers(IReadOnlyList<RuleBranch> branches)
    {
        var numbers = new Dictionary<RuleAction, int>(ReferenceEqualityComparer.Instance);
        var next = 1;
        foreach (var action in branches.SelectMany(b => b.Then))
        {
            numbers[action] = next++;
            if (action.Kind != BusinessRuleActionKind.Recommend) continue;
            next++;
            foreach (var apply in action.Apply ?? []) numbers[apply] = next++;
        }

        return numbers;
    }

    private static bool IsMessage(RuleAction action) => action.Kind is BusinessRuleActionKind.ShowError or BusinessRuleActionKind.Recommend;

    // ── Writing ──────────────────────────────────────────────────────────────

    /// <summary>The XAML the designer saves for these branches.</summary>
    public static string Write(Guid id, string table, IReadOnlyList<RuleBranch> branches, int language = 1033)
    {
        var className = $"XrmWorkflow{id:N}";
        var messages = branches.SelectMany(b => b.Then).Any(IsMessage);
        var root = new XElement(Xns.A + "Activity", new XAttribute(Xns.X + "Class", className), Declarations(messages),
            new XElement(Xns.X + "Members",
                Property("InputEntities"),
                Property("CreatedEntities")),
            ThisArgument(className, "InputEntities"),
            ThisArgument(className, "CreatedEntities"),
            new XElement(Xns.Mva + "VisualBasic.Settings", "Assembly references and imported namespaces for internal implementation"));

        var writer = new ActionWriter(id, table, language, Numbers(branches));
        var variables = new List<XElement>();
        var activities = new List<XElement>();
        foreach (var (branch, index) in branches.Select((b, i) => (b, i)))
        {
            var step = $"ConditionBranchStep{index + 2}";
            string condition;
            if (!branch.Otherwise)
            {
                condition = $"{step}_condition";
                variables.Add(Variable("x:Boolean", condition, "False"));
                var single = branch.When.Count == 1;
                var number = 1;
                string Next() => $"{step}_{number++}";
                var results = new List<string>();
                foreach (var when in branch.When)
                {
                    var result = condition;
                    if (!single)
                    {
                        result = Next();
                        variables.Add(Variable("x:Boolean", result, "False"));
                    }

                    var operand = Next();
                    variables.Add(Variable("x:Object", operand));
                    activities.Add(GetProperty(when.Column, table, operand, null));
                    string? parameter = null;
                    if (when.Value is { } value)
                    {
                        parameter = Next();
                        variables.Add(Variable("x:Object", parameter));
                        if (value.Kind == RuleKind.Lookup)
                        {
                            var row = Next();
                            variables.Add(Variable("x:Object", row));
                            activities.Add(CreateCrmType("Guid", $"\"{value.Literal}\", \"UniqueIdentifier\"", "s:Guid", row));
                            activities.Add(CreateCrmType("EntityReference", $"\"{value.Table}\", {VbText.Quote(value.Name ?? "")}, {row}, \"Lookup\"", null, parameter));
                        }
                        else
                        {
                            activities.Add(CreateCrmType(value, parameter));
                        }
                    }

                    activities.Add(Evaluate(when.Operator, operand, parameter, result));
                    results.Add(result);
                }

                if (!single)
                {
                    var combined = new List<XElement>();
                    var left = results[0];
                    for (var i = 1; i < results.Count; i++)
                    {
                        var target = i == results.Count - 1 ? condition : Next();
                        if (target != condition) combined.Add(Variable("x:Boolean", target, "False"));
                        activities.Add(Logical(branch.Any ? "Or" : "And", left, results[i], target));
                        left = target;
                    }

                    variables.AddRange(combined);
                }
            }
            else
            {
                condition = "True";
                variables.Add(Variable("x:Boolean", "True", "False"));
                variables.Add(Variable("x:Object", $"{step}_1"));
                activities.Add(CreateCrmType(new RuleValue(RuleKind.Bool, "True"), $"{step}_1"));
            }

            activities.Add(Reference("ConditionBranch", step,
                [In("x:Boolean", "Condition", $"[{condition}]")],
                [
                    Reference("Composite", step, null, [Collection("Variable", "Variables"), Collection("Activity", "Activities", branch.Then.Select(writer.Write))], "Then"),
                    new XElement(Xns.X + "Null", new XAttribute(Xns.X + "Key", "Else")),
                    new XElement(Xns.X + "String", new XAttribute(Xns.X + "Key", "Description"), ""),
                ]));
        }

        root.Add(new XElement(Xns.Mxswa + "Workflow",
            Reference("ConditionSequence", "ConditionStep1",
                [In("x:Boolean", "Wait", "False")],
                [
                    Collection("Variable", "Variables", variables),
                    Collection("Activity", "Activities", activities),
                    new XElement(Xns.X + "Boolean", new XAttribute(Xns.X + "Key", "ContainsElseBranch"), "False"),
                ])));
        return root.ToString(SaveOptions.DisableFormatting);
    }

    private sealed class ActionWriter(Guid id, string table, int language, Dictionary<RuleAction, int> numbers)
    {
        public XElement Write(RuleAction action)
        {
            var number = numbers[action];
            switch (action.Kind)
            {
                case BusinessRuleActionKind.Show or BusinessRuleActionKind.Hide:
                    var show = action.Kind == BusinessRuleActionKind.Show;
                    return Sequence($"SetVisibilityStep{number}: {(show ? "Show" : "Hide")} {action.Column}",
                        new XElement(Mcwc + "SetVisibility", Control(action.Column), new XAttribute("IsVisible", show ? "True" : "False")));
                case BusinessRuleActionKind.Lock or BusinessRuleActionKind.Unlock:
                    var locked = action.Kind == BusinessRuleActionKind.Lock;
                    return Sequence($"SetDisplayModeStep{number}: {(locked ? "Lock" : "Unlock")} {action.Column}",
                        new XElement(Mcwc + "SetDisplayMode", Control(action.Column), new XAttribute("IsReadOnly", locked ? "True" : "False")));
                case BusinessRuleActionKind.Require or BusinessRuleActionKind.Optional:
                    var required = action.Kind == BusinessRuleActionKind.Require;
                    var level = $"SetFieldRequiredLevelStep{number}";
                    return Sequence($"{level}: {(required ? "Require" : "Do not require")} {action.Column}",
                        NewTemp(),
                        TempId(),
                        new XElement(Mcwc + "SetFieldRequiredLevel",
                            new XAttribute("ControlId", action.Column),
                            new XAttribute("ControlType", "standard"),
                            new XAttribute("DisplayName", level),
                            new XAttribute("Entity", PrimaryEntity),
                            new XAttribute("EntityName", table),
                            new XAttribute("RequiredLevel", required ? "Required" : "None")));
                case BusinessRuleActionKind.ShowError:
                    return Sequence($"SetMessageStep{number}: Show error on {action.Column}",
                        new XElement(Mcwc + "SetMessage",
                            new XAttribute("ControlId", action.Column),
                            new XAttribute("Entity", PrimaryEntity),
                            new XAttribute("EntityName", table),
                            new XAttribute("Level", "[Nothing]"),
                            new XElement(Mcwc + "SetMessage.StepLabels", StepLabel(action.Message ?? "", Labels(id, number).Message))));
                case BusinessRuleActionKind.Recommend:
                    var composite = number + 1;
                    return Sequence($"SetMessageStep{number}: Recommend for {action.Column}",
                        new XElement(Mcwc + "SetMessage",
                            new XAttribute("ControlId", action.Column),
                            new XAttribute("Entity", PrimaryEntity),
                            new XAttribute("EntityName", table),
                            new XAttribute("Level", Recommendation),
                            new XElement(Mcwc + "SetMessage.Activities",
                                Reference("ActionComposite", $"ActionStep{composite}: Action step", null,
                                [
                                    Collection("Variable", "Variables"),
                                    Collection("Activity", "Activities", (action.Apply ?? []).Select(Write)),
                                    Collection("mcwo:StepLabel", "StepLabels", [StepLabel(action.Details ?? "", Labels(id, number).Details)]),
                                    new XElement(Xns.X + "Null", new XAttribute(Xns.X + "Key", "ActionId")),
                                    new XElement(Xns.X + "Int32", new XAttribute(Xns.X + "Key", "ActionType"), "4"),
                                    new XElement(Xns.S + "Guid", new XAttribute(Xns.X + "Key", "ProcessId"), StepId(id, number, "process").ToString("D")),
                                    new XElement(Xns.X + "String", new XAttribute(Xns.X + "Key", "UniqueName"), $"id_{StepId(id, number, "action"):N}ActionStep"),
                                    new XElement(Xns.X + "Null", new XAttribute(Xns.X + "Key", "TriggerEvents")),
                                    new XElement(Xns.X + "Null", new XAttribute(Xns.X + "Key", "ActionControl")),
                                ])),
                            new XElement(Mcwc + "SetMessage.StepLabels", StepLabel(action.Message ?? "", Labels(id, number).Message))));
                default:
                    return SetValue(action, number);
            }
        }

        private XElement SetValue(RuleAction action, int number)
        {
            var isDefault = action.Kind == BusinessRuleActionKind.SetDefault;
            var activity = isDefault ? "SetDefaultValue" : "SetAttributeValue";
            var step = $"{activity}Step{number}";
            var kind = action.FromKind ?? action.Value!.Kind;
            return Sequence($"{step}: {(isDefault ? "Default" : "Set")} {action.Column}",
                new XElement(Xns.A + "Sequence.Variables", Variable("x:Object", $"{step}_1")),
                NewTemp(),
                TempId(),
                action.FromColumn is { } from ? GetProperty(from, table, $"{step}_1", TypeName(kind)) : CreateCrmType(action.Value!, $"{step}_1"),
                new XElement(Xns.Mxswa + "SetEntityProperty",
                    new XAttribute("Attribute", action.Column),
                    new XAttribute("Entity", TempEntity),
                    new XAttribute("EntityName", table),
                    new XAttribute("Value", $"[{step}_1]"),
                    new XElement(Xns.Mxswa + "SetEntityProperty.TargetType",
                        new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "s:Type"), TypeLiteral(TypeName(kind))))),
                new XElement(Mcwc + activity, new XAttribute("DisplayName", step), new XAttribute("Entity", TempEntity), new XAttribute("EntityName", table)),
                new XElement(Xns.A + "Assign", new XAttribute(Xns.X + "TypeArguments", "mxs:Entity"), new XAttribute("To", PrimaryEntity), new XAttribute("Value", TempEntity)));
        }

        private XAttribute[] Control(string column) =>
        [
            new("ControlId", column),
            new("ControlType", "standard"),
            new("Entity", PrimaryEntity),
            new("EntityName", table),
        ];

        private XElement NewTemp() =>
            new(Xns.A + "Assign", new XAttribute(Xns.X + "TypeArguments", "mxs:Entity"), new XAttribute("To", TempEntity), new XAttribute("Value", $"[New Entity(\"{table}\")]"));

        private static XElement TempId() =>
            new(Xns.A + "Assign", new XAttribute(Xns.X + "TypeArguments", "s:Guid"), new XAttribute("To", "[CreatedEntities(\"primaryEntity#Temp\").Id]"), new XAttribute("Value", "[InputEntities(\"primaryEntity\").Id]"));

        private XElement StepLabel(string text, Guid label) =>
            new(Mcwo + "StepLabel", new XAttribute("Description", text), new XAttribute("LabelId", label.ToString("D")), new XAttribute("LanguageCode", language.ToString(CultureInfo.InvariantCulture)));

        private static XElement Sequence(string displayName, params object[] content) =>
            new(Xns.A + "Sequence", new XAttribute("DisplayName", displayName), content);
    }

    /// <summary>The label ids of a message step: the error or title, and a recommendation's details.</summary>
    private static (Guid Message, Guid Details) Labels(Guid rule, int step) => (StepId(rule, step, "message"), StepId(rule, step, "details"));

    private static XElement CreateCrmType(RuleValue value, string result) => value.Kind switch
    {
        RuleKind.Text => CreateCrmType("String", $"{VbText.Quote(value.Literal)}, \"String\"", "x:String", result),
        RuleKind.Choice => CreateCrmType("OptionSetValue", $"\"{value.Literal}\", \"Picklist\"", "mxs:OptionSetValue", result),
        RuleKind.Bool => CreateCrmType("Boolean", $"\"{value.Literal}\"", "x:Boolean", result),
        RuleKind.Integer => CreateCrmType("Integer", $"\"{value.Literal}\"", "x:Int32", result),
        _ => throw new ArgumentOutOfRangeException(nameof(value)),
    };

    private static XElement CreateCrmType(string type, string parameters, string? targetType, string result) =>
        Reference("EvaluateExpression", "EvaluateExpression",
            [
                In("x:String", "ExpressionOperator", "CreateCrmType"),
                In("s:Object[]", "Parameters", $"[New Object() {{ Microsoft.Xrm.Sdk.Workflow.WorkflowPropertyType.{type}, {parameters} }}]"),
                new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "s:Type"), new XAttribute(Xns.X + "Key", "TargetType"), TypeLiteral(targetType)),
                new XElement(Xns.A + "OutArgument", new XAttribute(Xns.X + "TypeArguments", "x:Object"), new XAttribute(Xns.X + "Key", "Result"), $"[{result}]"),
            ], null);

    private static XElement Evaluate(BusinessRuleOperator op, string operand, string? parameter, string result) =>
        Reference("EvaluateCondition", "EvaluateCondition",
            [
                In("mxsq:ConditionOperator", "ConditionOperator", op switch
                {
                    BusinessRuleOperator.Equals => "Equal",
                    BusinessRuleOperator.NotEquals => "NotEqual",
                    BusinessRuleOperator.HasValue => "NotNull",
                    BusinessRuleOperator.NoValue => "Null",
                    BusinessRuleOperator.GreaterThan => "GreaterThan",
                    BusinessRuleOperator.GreaterOrEqual => "GreaterEqual",
                    BusinessRuleOperator.LessThan => "LessThan",
                    _ => "LessEqual",
                }),
                parameter is null
                    ? new XElement(Xns.X + "Null", new XAttribute(Xns.X + "Key", "Parameters"))
                    : In("s:Object[]", "Parameters", $"[New Object() {{ {parameter} }}]"),
                In("x:Object", "Operand", $"[{operand}]"),
                new XElement(Xns.A + "OutArgument", new XAttribute(Xns.X + "TypeArguments", "x:Boolean"), new XAttribute(Xns.X + "Key", "Result"), $"[{result}]"),
            ], null);

    private static XElement Logical(string op, string left, string right, string result) =>
        Reference("EvaluateLogicalCondition", "EvaluateLogicalCondition",
            [
                In("mxsq:LogicalOperator", "LogicalOperator", op),
                In("x:Boolean", "LeftOperand", $"[{left}]"),
                In("x:Boolean", "RightOperand", $"[{right}]"),
                new XElement(Xns.A + "OutArgument", new XAttribute(Xns.X + "TypeArguments", "x:Boolean"), new XAttribute(Xns.X + "Key", "Result"), $"[{result}]"),
            ], null);

    private static XElement GetProperty(string column, string table, string result, string? type) =>
        new(Xns.Mxswa + "GetEntityProperty",
            new XAttribute("Attribute", column),
            new XAttribute("Entity", PrimaryEntity),
            new XAttribute("EntityName", table),
            new XAttribute("Value", $"[{result}]"),
            new XElement(Xns.Mxswa + "GetEntityProperty.TargetType",
                new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "s:Type"), TypeLiteral(type))));

    private static XElement Reference(string activity, string displayName, XElement[]? arguments, XElement[]? properties, string? key = null)
    {
        var element = new XElement(Xns.Mxswa + "ActivityReference");
        if (key is not null) element.Add(new XAttribute(Xns.X + "Key", key));
        element.Add(new XAttribute("AssemblyQualifiedName", Xns.Crm(activity)), new XAttribute("DisplayName", displayName));
        if (arguments is not null) element.Add(new XElement(Xns.Mxswa + "ActivityReference.Arguments", arguments));
        if (properties is not null) element.Add(new XElement(Xns.Mxswa + "ActivityReference.Properties", properties));
        return element;
    }

    private static XElement Collection(string type, string key, IEnumerable<XElement>? items = null) =>
        new(Xns.Sco + "Collection", new XAttribute(Xns.X + "TypeArguments", type), new XAttribute(Xns.X + "Key", key), items);

    private static XElement Variable(string type, string name, string? defaultValue = null)
    {
        var element = new XElement(Xns.A + "Variable", new XAttribute(Xns.X + "TypeArguments", type));
        if (defaultValue is not null) element.Add(new XAttribute("Default", defaultValue));
        element.Add(new XAttribute("Name", name));
        return element;
    }

    private static XElement In(string type, string key, string value) =>
        new(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", type), new XAttribute(Xns.X + "Key", key), value);

    private static XElement TypeLiteral(string? type) =>
        type is null
            ? new XElement(Xns.Mxswa + "ReferenceLiteral", new XAttribute(Xns.X + "TypeArguments", "s:Type"), new XElement(Xns.X + "Null"))
            : new XElement(Xns.Mxswa + "ReferenceLiteral", new XAttribute(Xns.X + "TypeArguments", "s:Type"), new XAttribute("Value", type));

    private static XElement Property(string name) =>
        new(Xns.X + "Property", new XAttribute("Name", name), new XAttribute("Type", "InArgument(scg:IDictionary(x:String, mxs:Entity))"));

    private static XElement ThisArgument(string className, string name) =>
        new(Xns.This + $"{className}.{name}", new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "scg:IDictionary(x:String, mxs:Entity)")));

    private static IEnumerable<XAttribute> Declarations(bool messages)
    {
        yield return new("xmlns", Xns.A.NamespaceName);
        yield return new(XNamespace.Xmlns + "mcwc", Mcwc.NamespaceName);
        if (messages) yield return new(XNamespace.Xmlns + "mcwo", Mcwo.NamespaceName);
        yield return new(XNamespace.Xmlns + "mva", Xns.Mva.NamespaceName);
        yield return new(XNamespace.Xmlns + "mxs", Xns.Mxs.NamespaceName);
        yield return new(XNamespace.Xmlns + "mxsq", Xns.Mxsq.NamespaceName);
        yield return new(XNamespace.Xmlns + "mxswa", Xns.Mxswa.NamespaceName);
        yield return new(XNamespace.Xmlns + "s", Xns.S.NamespaceName);
        yield return new(XNamespace.Xmlns + "scg", Xns.Scg.NamespaceName);
        yield return new(XNamespace.Xmlns + "sco", Xns.Sco.NamespaceName);
        yield return new(XNamespace.Xmlns + "srs", Xns.Srs.NamespaceName);
        yield return new(XNamespace.Xmlns + "this", Xns.This.NamespaceName);
        yield return new(XNamespace.Xmlns + "x", Xns.X.NamespaceName);
    }

    // ── The form script ──────────────────────────────────────────────────────

    /// <summary>
    /// The client data: the labels of the rule's messages and the script forms run, as the designer writes them.
    /// Variables are numbered in the order the designer numbers them: the columns, then what each branch needs in
    /// turn. Like the designer's, the script does nothing when a column it uses is not on the form.
    /// <paramref name="isDate"/> says which columns are dates, which the script reads as UTC.
    /// </summary>
    public static string ClientData(Guid id, IReadOnlyList<RuleBranch> branches, Func<string, bool>? isDate = null, int language = 1033)
    {
        isDate ??= _ => false;
        var numbers = Numbers(branches);
        var columns = new List<string>();
        void Use(string column)
        {
            if (!columns.Contains(column)) columns.Add(column);
        }

        void UseAction(RuleAction action)
        {
            Use(action.Column);
            if (action.FromColumn is { } from) Use(from);
            foreach (var apply in action.Apply ?? []) UseAction(apply);
        }

        foreach (var branch in branches)
        {
            foreach (var when in branch.When) Use(when.Column);
            foreach (var action in branch.Then) UseAction(action);
        }

        var attribute = columns.Select((c, i) => (c, i)).ToDictionary(x => x.c, x => $"v{x.i + 1}");
        var counter = columns.Count + 1;
        string Next() => $"v{counter++}";
        var before = new List<(int Number, string Text)>();
        var after = new List<(int Number, string Text)>();
        int Number(string variable) => int.Parse(variable[1..], CultureInfo.InvariantCulture);
        var value = new Dictionary<string, string>();
        var lookups = new Dictionary<RuleCondition, string>(ReferenceEqualityComparer.Instance);
        var recommendations = new Dictionary<RuleAction, string>(ReferenceEqualityComparer.Instance);
        string? helper = null;
        string? shown = null;
        var labels = new StringBuilder();
        var cleared = new List<(string Column, string Id)>();

        foreach (var branch in branches)
        {
            foreach (var when in branch.When)
            {
                if (!value.ContainsKey(when.Column))
                {
                    var v = Next();
                    value[when.Column] = v;
                    var a = attribute[when.Column];
                    after.Add((Number(v), $"var {v}=({a}) ? {a}.{(isDate(when.Column) ? "getUtcValue" : "getValue")}() : null;"));
                }

                if (when.Value is { Kind: RuleKind.Lookup } row)
                {
                    var v = Next();
                    lookups[when] = v;
                    after.Add((Number(v), $"var {v}=[{{id:{JsString($"{{{row.Literal}}}")},entityType:{JsString(row.Table ?? "")},name:{JsString(row.Name ?? "")}}}];"));
                }

                if (helper is null && when.Value is { Kind: RuleKind.Text or RuleKind.Lookup })
                {
                    helper = Next();
                    before.Add((Number(helper), $"var {helper}=function(op1, op2, e){{return e(op1,op2);}};"));
                }
            }

            foreach (var action in branch.Then.Where(IsMessage))
            {
                var step = numbers[action];
                var (message, details) = Labels(id, step);
                labels.Append(StepLabels(message, action.Message ?? "", language));
                if (action.Kind == BusinessRuleActionKind.Recommend)
                {
                    labels.Append(StepLabels(details, action.Details ?? "", language));
                    var r = Next();
                    recommendations[action] = r;
                    before.Add((Number(r), $"var {r}={{ message : Mscrm.BusinessRulesScript.GetResourceString('{details:D}',{JsString(action.Details ?? "")}), actions : null }};"));
                }

                if (shown is null)
                {
                    shown = Next();
                    before.Add((Number(shown), $"var {shown}='';"));
                }

                cleared.Add((action.Column, $"{id:D}SetMessageStep{step}"));
            }
        }

        var script = new StringBuilder();
        script.Append($"function pbl_{id:N}(eventContext){{try{{");
        script.Append("var v0=(!Mscrm.BusinessRules.Utility.isNull(eventContext) && typeof eventContext.getFormContext === \"function\") ? eventContext.getFormContext().data.entity : Xrm.Page.data.entity;");
        foreach (var column in columns) script.Append($"var {attribute[column]}=v0.attributes.get('{column}');");
        foreach (var (_, text) in before.OrderBy(b => b.Number)) script.Append(text);
        script.Append("if (").Append(string.Join(" || ", columns.Select(c => Empty(attribute[c])))).Append("){return;}");
        foreach (var (_, text) in after.OrderBy(a => a.Number)) script.Append(text);
        foreach (var (branch, index) in branches.Select((b, i) => (b, i)))
        {
            script.Append(index == 0 ? "if(" : "else if(");
            if (branch.Otherwise) script.Append("true");
            else if (branch.When.Count == 1) script.Append(Test(branch.When[0], value[branch.When[0].Column], lookups.GetValueOrDefault(branch.When[0]), helper));
            else script.Append(string.Join(branch.Any ? " || " : " && ", branch.When.Select(w => $"({Test(w, value[w.Column], lookups.GetValueOrDefault(w), helper)})")));
            script.Append("){");
            foreach (var action in branch.Then)
            {
                var v = attribute[action.Column];
                var sid = $"{id:D}SetMessageStep{numbers.GetValueOrDefault(action)}";
                switch (action.Kind)
                {
                    case BusinessRuleActionKind.ShowError:
                        script.Append($"{v}.controls.forEach(function(c,i){{c.setNotification(Mscrm.BusinessRulesScript.GetResourceString('{Labels(id, numbers[action]).Message:D}',{JsString(action.Message ?? "")}), '{sid}');}});");
                        script.Append($"{shown}={shown}+'{sid}\\x3b';");
                        break;
                    case BusinessRuleActionKind.Recommend:
                        var r = recommendations[action];
                        script.Append($"{r}.actions = [ function () {{{string.Concat((action.Apply ?? []).Select(a => Statement(a, attribute, isDate)))}}}];");
                        script.Append($"{v}.controls.forEach(function(c,i){{c.addNotification({{ messages : [Mscrm.BusinessRulesScript.GetResourceString('{Labels(id, numbers[action]).Message:D}',{JsString(action.Message ?? "")})], notificationLevel : Xrm.NotificationLevel.recommendation, uniqueId : '{sid}', actions : [{r}]}});}});");
                        script.Append($"{shown}={shown}+'{sid}\\x3b';");
                        break;
                    default:
                        script.Append(Statement(action, attribute, isDate));
                        break;
                }
            }

            script.Append('}');
        }

        if (cleared.Count > 0)
        {
            var list = Next();
            script.Append($"var {list}=[{string.Join(",", cleared.Select(c => $"{{'CId':'{c.Column}', 'SId':'{c.Id}'}}"))}];");
            script.Append($"for (var i=0;i<{list}.length;i++){{ var l1={list}[i];if({shown}.indexOf(l1.SId + '\\x3b') === -1){{var v0=(l1.RId) ? v0.relatedEntities.get(l1.RId) : v0;var attributeObject=(v0) ? v0.attributes.get(l1.CId) : null;(attributeObject) && attributeObject.controls.forEach(function(c,i){{c.clearNotification(l1.SId);}});}} }}");
        }

        script.Append("}catch (e){Mscrm.BusinessRules.ErrorHandlerFactory.getHandler(e, arguments.callee).handleError();}}");
        return $"<clientdata><labels>{labels}</labels><clientcode><![CDATA[{script}]]></clientcode></clientdata>";
    }

    private static string StepLabels(Guid id, string text, int language) =>
        $"<steplabels id='{id:D}'><label languagecode='{language.ToString(CultureInfo.InvariantCulture)}' description='{LabelText(text)}'/></steplabels>";

    /// <summary>A label's text in client data, with spaces written as character references as the designer does.</summary>
    private static string LabelText(string text)
    {
        var builder = new StringBuilder();
        foreach (var c in text)
        {
            builder.Append(c switch
            {
                ' ' => "&#32;",
                '&' => "&amp;",
                '<' => "&lt;",
                '>' => "&gt;",
                '\'' => "&#39;",
                '"' => "&quot;",
                _ => c.ToString(),
            });
        }

        return builder.ToString();
    }

    private static string Empty(string v) => $"(({v}) == undefined || ({v}) == null || ({v}) === \"\")";

    private const string OperandEmpty = "if((op1) == undefined || (op1) == null || (op1) === \"\")";

    private static string Test(RuleCondition when, string v, string? lookup, string? helper)
    {
        var equals = when.Operator == BusinessRuleOperator.Equals;
        return (when.Operator, when.Value?.Kind) switch
        {
            (BusinessRuleOperator.HasValue, _) => $"(({v})) != undefined && (({v})) != null && (({v})) !== \"\"",
            (BusinessRuleOperator.NoValue, _) => $"(({v})) == undefined || (({v})) == null || (({v})) === \"\"",
            (_, RuleKind.Text) =>
                $"{helper}(({v}),({JsString(when.Value!.Literal)}),function(op1,op2){{{OperandEmpty}{{return {(equals ? "false" : "true")};}}return op1.toUpperCase() {(equals ? "===" : "!==")} op2.toUpperCase();}})",
            (_, RuleKind.Lookup) =>
                $"{helper}(({v}),({lookup}),function(op1,op2){{{OperandEmpty}{{return {(equals ? "false" : "true")};}}return {(equals ? "" : "!(")}Mscrm.BusinessRules.Utility.sanitizeGuid(op1[0].id)==Mscrm.BusinessRules.Utility.sanitizeGuid(op2[0].id) && op1[0].entityType.toUpperCase()==op2[0].entityType.toUpperCase(){(equals ? "" : ")")};}})",
            (_, RuleKind.Bool) => equals ? BoolEquals(v, when.Value!.Literal) : $"!({BoolEquals(v, when.Value!.Literal)})",
            (BusinessRuleOperator.Equals, _) => $"({v}) === ({JsLiteral(when.Value)})",
            (BusinessRuleOperator.NotEquals, _) => $"({v}) != ({JsLiteral(when.Value)})",
            (BusinessRuleOperator.GreaterThan, _) => $"({v}) > ({JsLiteral(when.Value)})",
            (BusinessRuleOperator.GreaterOrEqual, _) => $"({v}) >= ({JsLiteral(when.Value)})",
            (BusinessRuleOperator.LessThan, _) => $"({v}) < ({JsLiteral(when.Value)})",
            _ => $"({v}) <= ({JsLiteral(when.Value)})",
        };
    }

    private static string BoolEquals(string v, string literal)
    {
        var b = Literals.Bool(literal) ? "true" : "false";
        return $"({v})==({b})||(({v})==true&&({b})=='1')||(({v})==false&&({b})=='0')||(({v})=='1'&&({b})==true)||(({v})=='0'&&({b})==false)";
    }

    private static string Statement(RuleAction action, Dictionary<string, string> attribute, Func<string, bool> isDate)
    {
        var v = attribute[action.Column];
        return action.Kind switch
        {
            BusinessRuleActionKind.Show => $"{v}.controls.forEach(function(c,i){{c.setVisible(true);}});",
            BusinessRuleActionKind.Hide => $"{v}.controls.forEach(function(c,i){{c.setVisible(false);}});",
            BusinessRuleActionKind.Lock => $"{v}.controls.forEach(function(c,i){{c.setDisabled(true);}});",
            BusinessRuleActionKind.Unlock => $"{v}.controls.forEach(function(c,i){{c.setDisabled(false);}});",
            BusinessRuleActionKind.Require => $"{v}.setRequiredLevel('required');",
            BusinessRuleActionKind.Optional => $"{v}.setRequiredLevel('none');",
            BusinessRuleActionKind.SetDefault =>
                $"(Xrm.Page.ui.getFormType()==1 && ({v} != null && (typeof {v}.getValue() === 'boolean' || ({v}.getValue() === null || (typeof {v}.getValue() === 'string' && {v}.getValue().trim.length === 0)))) ? {v}.setValue({JsLiteral(action.Value)}) : null);",
            _ when action.FromColumn is { } from => action.FromKind == RuleKind.Date || isDate(action.Column)
                ? $"{v}.setUtcValue(({attribute[from]}) ? {attribute[from]}.getUtcValue() : null);"
                : $"{v}.setValue(({attribute[from]}) ? {attribute[from]}.getValue() : null);",
            _ => $"{v}.setValue({JsLiteral(action.Value)});",
        };
    }

    private static string JsLiteral(RuleValue? value) => value?.Kind switch
    {
        RuleKind.Text => JsString(value.Literal),
        RuleKind.Bool => Literals.Bool(value.Literal) ? "true" : "false",
        _ => int.TryParse(value?.Literal, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n.ToString(CultureInfo.InvariantCulture) : "null",
    };

    /// <summary>
    /// A JavaScript string literal as the designer writes one: letters, digits, spaces and <c>, . - _</c> as they are,
    /// other ASCII as <c>\xHH</c> and everything else as <c>\uHHHH</c>.
    /// </summary>
    public static string JsString(string text)
    {
        var builder = new StringBuilder("'");
        foreach (var c in text)
        {
            if (char.IsAsciiLetterOrDigit(c) || c is ' ' or ',' or '.' or '-' or '_') builder.Append(c);
            else if (c < 0x80) builder.Append("\\x").Append(((int)c).ToString("x2", CultureInfo.InvariantCulture));
            else builder.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
        }

        return builder.Append('\'').ToString();
    }

    // ── From the spec ────────────────────────────────────────────────────────

    /// <summary>The branches a spec asks for, checked against the table's columns.</summary>
    public static List<RuleBranch> Branches(BusinessRuleDefinition rule, Func<string, RuleColumn> column)
    {
        var name = rule.Name.Trim();
        Exception Invalid(string message) => TableSpecRules.Invalid($"Business rule '{name}': {message}");
        RuleColumn Existing(string logical)
        {
            var found = column(logical);
            if (!found.Exists) throw Invalid($"the table has no column {logical}.");
            return found;
        }

        RuleValue Fit(JsonElement value, string logical, RuleColumn found, string what)
        {
            var (literal, problem) = Literal(value, found.Kind);
            if (problem is not null) throw Invalid($"{what} {logical} {problem}.");
            if (found.Kind == RuleKind.Choice && found.Options is { } options && !options.Contains(int.Parse(literal!.Literal, CultureInfo.InvariantCulture)))
                throw Invalid($"{logical} has no option with value {literal.Literal}.");
            if (found.Kind == RuleKind.Lookup && found.Targets is { Count: > 0 } targets && !targets.Contains(literal!.Table!, StringComparer.OrdinalIgnoreCase))
                throw Invalid($"{logical} points to {string.Join(" or ", targets)}, not {literal.Table}.");
            return literal!;
        }

        RuleAction ActionModel(BusinessRuleAction action)
        {
            var target = action.Column.Trim().ToLowerInvariant();
            var found = Existing(target);
            switch (action.Action)
            {
                case BusinessRuleActionKind.SetValue or BusinessRuleActionKind.SetDefault:
                    var verb = action.Action == BusinessRuleActionKind.SetValue ? "setValue" : "setDefault";
                    if (action.FromColumn is { } fromColumn)
                    {
                        var from = fromColumn.Trim().ToLowerInvariant();
                        var source = Existing(from);
                        if (found.Kind is RuleKind.Other)
                            throw Invalid($"setValue on {target} is not supported; table_apply copies text, choice, yes/no, whole number, lookup and date columns.");
                        if (source.Kind != found.Kind)
                            throw Invalid($"setValue copies {from} ({KindText(source.Kind)}) into {target} ({KindText(found.Kind)}); the columns need the same type.");
                        return new RuleAction(action.Action, target, FromColumn: from, FromKind: found.Kind);
                    }

                    if (found.Kind is not (RuleKind.Text or RuleKind.Choice or RuleKind.Bool or RuleKind.Integer))
                        throw Invalid($"{verb} on {target} is not supported; table_apply sets text, choice, yes/no and whole number columns to a value.");
                    return new RuleAction(action.Action, target, Fit(action.Value!.Value, target, found, $"{verb} on"));
                case BusinessRuleActionKind.ShowError:
                    return new RuleAction(action.Action, target, Message: action.Message!.Trim());
                case BusinessRuleActionKind.Recommend:
                    return new RuleAction(action.Action, target, Message: action.Message!.Trim(), Details: action.Details!.Trim(), Apply: [.. action.Apply!.Select(ActionModel)]);
                default:
                    return new RuleAction(action.Action, target);
            }
        }

        RuleCondition ConditionModel(BusinessRuleCondition when)
        {
            var target = when.Column.Trim().ToLowerInvariant();
            var found = Existing(target);
            if (!Valued(when.Operator)) return new RuleCondition(target, when.Operator);
            var compares = when.Operator is BusinessRuleOperator.Equals or BusinessRuleOperator.NotEquals
                ? found.Kind is RuleKind.Text or RuleKind.Choice or RuleKind.Bool or RuleKind.Integer or RuleKind.Lookup
                : found.Kind == RuleKind.Integer;
            if (!compares)
            {
                throw Invalid(when.Operator is BusinessRuleOperator.Equals or BusinessRuleOperator.NotEquals
                    ? $"{target} is a {KindText(found.Kind)} column; equals and notEquals compare text, choice, yes/no, whole number and lookup columns."
                    : $"{target} is a {KindText(found.Kind)} column; greater and less compare whole number columns.");
            }

            return new RuleCondition(target, when.Operator, Fit(when.Value!.Value, target, found, "the condition on"));
        }

        var result = new List<RuleBranch>();
        foreach (var branch in rule.Branches)
            result.Add(new RuleBranch([.. branch.When.Select(ConditionModel)], branch.Match == BusinessRuleMatch.Any && branch.When.Count > 1, [.. branch.Then.Select(ActionModel)]));
        if (rule.Otherwise is { Count: > 0 } otherwise) result.Add(new RuleBranch([], false, [.. otherwise.Select(ActionModel)]));
        return result;
    }
}
