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
}

[JsonConverter(typeof(JsonStringEnumConverter<BusinessRuleActionKind>))]
public enum BusinessRuleActionKind
{
    [JsonStringEnumMemberName("show")] Show,
    [JsonStringEnumMemberName("hide")] Hide,
    [JsonStringEnumMemberName("setValue")] SetValue,
}

[Description("A business rule on this table; name finds it. The first branch whose condition holds acts, else otherwise. Its logic replaces the rule's logic.")]
public sealed class BusinessRuleDefinition
{
    public required string Name { get; init; }

    public string? Description { get; init; }

    [Description("allForms (default): every form. entity: also on the server at every save.")]
    public BusinessRuleScope? Scope { get; init; }

    [Description("Default true.")]
    public bool? Active { get; init; }

    public required List<BusinessRuleBranch> Branches { get; init; }

    [Description("Actions when no branch's condition holds.")]
    public List<BusinessRuleAction>? Otherwise { get; init; }
}

public sealed class BusinessRuleBranch
{
    public required BusinessRuleCondition When { get; init; }

    public required List<BusinessRuleAction> Then { get; init; }
}

public sealed class BusinessRuleCondition
{
    [Description("Logical name of a text, choice or yes/no column of this table.")]
    public required string Column { get; init; }

    public required BusinessRuleOperator Operator { get; init; }

    [Description("equals and notEquals: text, a choice value, or true/false.")]
    public JsonElement? Value { get; init; }
}

public sealed class BusinessRuleAction
{
    public required BusinessRuleActionKind Action { get; init; }

    [Description("Logical name of a column of this table. setValue: a text, choice or yes/no column.")]
    public required string Column { get; init; }

    [Description("setValue only: text, a choice value, or true/false.")]
    public JsonElement? Value { get; init; }
}

/// <summary>A condition as written: <see cref="Literal"/> is the text, the choice value, or 1/0.</summary>
public sealed record RuleCondition(string Column, BusinessRuleOperator Operator, ValueKind? Kind, string? Literal);

public sealed record RuleAction(BusinessRuleActionKind Kind, string Column, ValueKind? ValueKind, string? Literal);

/// <summary>One branch; <see cref="When"/> is null for otherwise, which is always last.</summary>
public sealed record RuleBranch(RuleCondition? When, IReadOnlyList<RuleAction> Then);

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
}

/// <summary>
/// Business rules for table_apply: a workflow row of category 2 whose XAML runs on the server (entity scope) and whose
/// client data holds the script forms run. Both are written in the layout the designer saves (read from Microsoft's
/// own rules on PL400): one ConditionSequence of ConditionBranches, the first that holds acts, and an otherwise
/// branch on True. Conditions compare one text, choice or yes/no column; actions show, hide or set a column. Rules
/// that use more (and/or groups, lock, required level, error messages, recommendations, other column types) are read
/// as problems, so table_apply leaves them to the designer.
/// </summary>
public static class BusinessRules
{
    public const int Category = 2;
    public const int FormScope = 1;
    public const int EntityScope = 2;

    private const string Version = "Version=9.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35";
    private static readonly XNamespace Mcwc = $"clr-namespace:Microsoft.Crm.Workflow.ClientActivities;assembly=Microsoft.Crm.Workflow, {Version}";
    private const string PrimaryEntity = "[InputEntities(\"primaryEntity\")]";
    private const string TempEntity = "[CreatedEntities(\"primaryEntity#Temp\")]";

    // ── Rows ─────────────────────────────────────────────────────────────────

    public static async Task<List<BusinessRuleRow>> ReadAsync(IAgentClient client, string table, CancellationToken ct)
    {
        var query = new QueryExpression("workflow")
        {
            NoLock = true,
            ColumnSet = new ColumnSet("name", "description", "statecode", "processtriggerscope", "processtriggerformid", "xaml", "ismanaged"),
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
            Branches = [.. reading.Branches.Where(b => b.When is not null).Select(b => new BusinessRuleBranch
            {
                When = new BusinessRuleCondition { Column = b.When!.Column, Operator = b.When.Operator, Value = Json(b.When.Kind, b.When.Literal) },
                Then = [.. b.Then.Select(ActionOf)],
            })],
            Otherwise = reading.Branches.FirstOrDefault(b => b.When is null) is { } otherwise ? [.. otherwise.Then.Select(ActionOf)] : null,
        }, null);
    }

    private static BusinessRuleAction ActionOf(RuleAction action) =>
        new() { Action = action.Kind, Column = action.Column, Value = Json(action.ValueKind, action.Literal) };

    private static JsonElement? Json(ValueKind? kind, string? literal) => kind switch
    {
        ValueKind.Text => JsonSerializer.SerializeToElement(literal ?? ""),
        ValueKind.Choice => int.TryParse(literal, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n)
            ? JsonSerializer.SerializeToElement(n)
            : JsonSerializer.SerializeToElement(literal),
        ValueKind.Bool => JsonSerializer.SerializeToElement(Literals.Bool(literal ?? "")),
        _ => null,
    };

    /// <summary>The kind a condition or setValue column is written as, or null when business rules here cannot use it.</summary>
    public static ValueKind? KindOf(AttributeMetadata column) => column.AttributeType switch
    {
        AttributeTypeCode.String or AttributeTypeCode.Memo => ValueKind.Text,
        AttributeTypeCode.Picklist => ValueKind.Choice,
        AttributeTypeCode.Boolean => ValueKind.Bool,
        _ => null,
    };

    public static ValueKind? KindOf(ColumnType type) => type switch
    {
        ColumnType.Text or ColumnType.Memo => ValueKind.Text,
        ColumnType.Choice => ValueKind.Choice,
        ColumnType.Boolean => ValueKind.Bool,
        _ => null,
    };

    /// <summary>The literal of a spec value for a column of this kind, or the reason it does not fit.</summary>
    public static (string? Literal, string? Problem) Literal(JsonElement value, ValueKind kind) => kind switch
    {
        ValueKind.Text when value.ValueKind == JsonValueKind.String => (value.GetString(), null),
        ValueKind.Text => (null, "needs text"),
        ValueKind.Choice when value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var n) => (n.ToString(CultureInfo.InvariantCulture), null),
        ValueKind.Choice => (null, "needs a choice value (a whole number)"),
        ValueKind.Bool when value.ValueKind is JsonValueKind.True or JsonValueKind.False => (value.GetBoolean() ? "1" : "0", null),
        ValueKind.Bool => (null, "needs true or false"),
        _ => (null, "is not a column business rules can compare"),
    };

    public static Guid NewId(string table, string name) => new(MD5.HashData(Encoding.UTF8.GetBytes($"businessrule|{table}|{name.ToLowerInvariant()}")));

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
            var head = branch.When is null ? "otherwise" : $"{(i == 0 ? "if" : "else if")} {ConditionText(branch.When)}";
            parts.Add($"{head}: {string.Join(", ", branch.Then.Select(ActionText))}");
        }

        return string.Join("; ", parts);
    }

    private static string ConditionText(RuleCondition c) => c.Operator switch
    {
        BusinessRuleOperator.Equals => $"{c.Column} = {LiteralText(c.Kind, c.Literal)}",
        BusinessRuleOperator.NotEquals => $"{c.Column} ≠ {LiteralText(c.Kind, c.Literal)}",
        BusinessRuleOperator.HasValue => $"{c.Column} has a value",
        _ => $"{c.Column} is empty",
    };

    private static string ActionText(RuleAction a) => a.Kind switch
    {
        BusinessRuleActionKind.Show => $"show {a.Column}",
        BusinessRuleActionKind.Hide => $"hide {a.Column}",
        _ => $"set {a.Column} to {LiteralText(a.ValueKind, a.Literal)}",
    };

    private static string LiteralText(ValueKind? kind, string? literal) => kind switch
    {
        ValueKind.Text => $"'{literal}'",
        ValueKind.Bool => Literals.Bool(literal ?? "") ? "true" : "false",
        _ => literal ?? "",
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
        var columns = new Dictionary<string, string>();
        var values = new Dictionary<string, (ValueKind? Kind, string? Literal, string? Problem)>();
        var conditions = new Dictionary<string, (string Operator, string Operand, string? Parameter)>();
        foreach (var element in Activities(sequence))
        {
            switch (element.Name.LocalName, Activity(element))
            {
                case ("GetEntityProperty", _):
                    columns[VbText.Brackets(element.Attribute("Value")?.Value)] = element.Attribute("Attribute")?.Value ?? "";
                    break;
                case ("ActivityReference", "EvaluateExpression"):
                    if (Argument(element, "ExpressionOperator") != "CreateCrmType")
                    {
                        reading.Problems.Add($"It uses a {Argument(element, "ExpressionOperator")} expression.");
                        break;
                    }

                    values[VbText.Brackets(Argument(element, "Result"))] = Value(Argument(element, "Parameters") ?? "");
                    break;
                case ("ActivityReference", "EvaluateCondition"):
                    var parameters = VbText.Items(Argument(element, "Parameters") ?? "");
                    conditions[VbText.Brackets(Argument(element, "Result"))] = (
                        Argument(element, "ConditionOperator") ?? "",
                        VbText.Brackets(Argument(element, "Operand")),
                        parameters.Count == 1 ? parameters[0] : null);
                    if (parameters.Count > 1) reading.Problems.Add("A condition compares with more than one value.");
                    break;
                case ("ActivityReference", "ConditionBranch"):
                    Branch(element, columns, values, conditions, reading);
                    break;
                default:
                    reading.Problems.Add($"It has a {Activity(element) ?? element.Name.LocalName} step.");
                    break;
            }
        }

        var otherwise = reading.Branches.FindIndex(b => b.When is null);
        if (otherwise >= 0 && otherwise != reading.Branches.Count - 1) reading.Problems.Add("A branch follows the otherwise branch.");
        if (reading.Branches.Count == 0) reading.Problems.Add("It has no conditions.");
        return reading;
    }

    private static void Branch(
        XElement element,
        Dictionary<string, string> columns,
        Dictionary<string, (ValueKind? Kind, string? Literal, string? Problem)> values,
        Dictionary<string, (string Operator, string Operand, string? Parameter)> conditions,
        RuleReading reading)
    {
        var properties = Properties(element).ToList();
        if (properties.FirstOrDefault(p => Key(p) == "Else") is { } other && other.Name.LocalName != "Null")
            reading.Problems.Add("A condition has an else branch of its own.");
        var condition = VbText.Brackets(Argument(element, "Condition"));
        RuleCondition? when = null;
        if (condition != "True")
        {
            if (!conditions.TryGetValue(condition, out var found))
            {
                reading.Problems.Add("A condition combines several checks with and/or.");
                return;
            }

            var op = found.Operator switch
            {
                "Equal" => BusinessRuleOperator.Equals,
                "NotEqual" => BusinessRuleOperator.NotEquals,
                "NotNull" => BusinessRuleOperator.HasValue,
                "Null" => (BusinessRuleOperator?)BusinessRuleOperator.NoValue,
                _ => null,
            };
            if (op is null)
            {
                reading.Problems.Add($"A condition uses the {found.Operator} operator.");
                return;
            }

            if (!columns.TryGetValue(found.Operand, out var column))
            {
                reading.Problems.Add("A condition compares something other than a column of the table.");
                return;
            }

            ValueKind? kind = null;
            string? literal = null;
            if (op is BusinessRuleOperator.Equals or BusinessRuleOperator.NotEquals)
            {
                if (found.Parameter is null || !values.TryGetValue(found.Parameter, out var value))
                {
                    reading.Problems.Add($"The condition on {column} compares with another column or a formula.");
                    return;
                }

                if (value.Problem is { } problem)
                {
                    reading.Problems.Add($"The condition on {column} {problem}");
                    return;
                }

                (kind, literal) = (value.Kind, value.Literal);
            }

            when = new RuleCondition(column, op.Value, kind, literal);
        }

        var then = properties.FirstOrDefault(p => Key(p) == "Then");
        var actions = new List<RuleAction>();
        foreach (var step in then is null ? [] : Activities(then))
        {
            if (step.Name.LocalName != "Sequence")
            {
                reading.Problems.Add($"An action is a {Activity(step) ?? step.Name.LocalName}.");
                continue;
            }

            var inner = step.Elements().Where(e => e.Name.LocalName != "Sequence.Variables").ToList();
            if (inner.Count == 1 && inner[0].Name.LocalName == "SetVisibility")
            {
                var visible = string.Equals(inner[0].Attribute("IsVisible")?.Value, "True", StringComparison.OrdinalIgnoreCase);
                actions.Add(new RuleAction(visible ? BusinessRuleActionKind.Show : BusinessRuleActionKind.Hide, inner[0].Attribute("ControlId")?.Value ?? "", null, null));
                continue;
            }

            var set = inner.FirstOrDefault(e => e.Name.LocalName == "SetEntityProperty");
            var expression = inner.FirstOrDefault(e => Activity(e) == "EvaluateExpression");
            if (set is not null && expression is not null && inner.Any(e => e.Name.LocalName == "SetAttributeValue") && inner.Count == 6)
            {
                var value = Value(Argument(expression, "Parameters") ?? "");
                if (value.Problem is { } problem)
                {
                    reading.Problems.Add($"Setting {set.Attribute("Attribute")?.Value} {problem}");
                    continue;
                }

                actions.Add(new RuleAction(BusinessRuleActionKind.SetValue, set.Attribute("Attribute")?.Value ?? "", value.Kind, value.Literal));
                continue;
            }

            var kind = inner.Select(e => e.Name.LocalName).FirstOrDefault(n => n is not ("Assign" or "ActivityReference" or "SetEntityProperty")) ?? "step";
            reading.Problems.Add($"It has a {kind} action.");
        }

        reading.Branches.Add(new RuleBranch(when, actions));
    }

    /// <summary>The value of a CreateCrmType expression, from its parameter list.</summary>
    private static (ValueKind? Kind, string? Literal, string? Problem) Value(string expression)
    {
        var items = VbText.Items(expression);
        if (items.Count < 2) return (null, null, "uses a value table_apply cannot read.");
        var type = items[0][(items[0].LastIndexOf('.') + 1)..];
        var literal = VbText.Unquote(items[1]);
        return type switch
        {
            "String" => (ValueKind.Text, literal, null),
            "OptionSetValue" => (ValueKind.Choice, literal, null),
            "Boolean" => (ValueKind.Bool, Literals.Bool(literal) ? "1" : "0", null),
            _ => (null, null, $"uses a {type} value."),
        };
    }

    private static string? Activity(XElement element) =>
        element.Name.LocalName == "ActivityReference" ? Xns.CrmActivity(element.Attribute("AssemblyQualifiedName")?.Value) : null;

    private static string? Key(XElement element) => element.Attribute(Xns.X + "Key")?.Value;

    private static IEnumerable<XElement> Properties(XElement element) =>
        element.Elements().FirstOrDefault(e => e.Name.LocalName == "ActivityReference.Properties")?.Elements() ?? [];

    private static XElement? Keyed(XElement element, string key) => Properties(element).FirstOrDefault(p => Key(p) == key);

    private static IEnumerable<XElement> Activities(XElement element) => Keyed(element, "Activities")?.Elements() ?? [];

    private static string? Argument(XElement element, string key) =>
        element.Elements().FirstOrDefault(e => e.Name.LocalName == "ActivityReference.Arguments")?.Elements().FirstOrDefault(a => Key(a) == key)?.Value;

    // ── Writing ──────────────────────────────────────────────────────────────

    /// <summary>The XAML the designer saves for these branches.</summary>
    public static string Write(Guid id, string table, IReadOnlyList<RuleBranch> branches)
    {
        var className = $"XrmWorkflow{id:N}";
        var root = new XElement(Xns.A + "Activity", new XAttribute(Xns.X + "Class", className), Declarations(),
            new XElement(Xns.X + "Members",
                Property("InputEntities"),
                Property("CreatedEntities")),
            ThisArgument(className, "InputEntities"),
            ThisArgument(className, "CreatedEntities"),
            new XElement(Xns.Mva + "VisualBasic.Settings", "Assembly references and imported namespaces for internal implementation"));

        var variables = new List<XElement>();
        var activities = new List<XElement>();
        var action = 1;
        foreach (var (branch, index) in branches.Select((b, i) => (b, i)))
        {
            var step = $"ConditionBranchStep{index + 2}";
            string condition;
            if (branch.When is { } when)
            {
                condition = $"{step}_condition";
                variables.Add(Variable("x:Boolean", condition, "False"));
                variables.Add(Variable("x:Object", $"{step}_1"));
                activities.Add(GetProperty(when.Column, table, $"{step}_1"));
                var valued = when.Operator is BusinessRuleOperator.Equals or BusinessRuleOperator.NotEquals;
                if (valued)
                {
                    variables.Add(Variable("x:Object", $"{step}_2"));
                    activities.Add(CreateCrmType(when.Kind!.Value, when.Literal ?? "", $"{step}_2"));
                }

                activities.Add(Evaluate(when.Operator, $"{step}_1", valued ? $"{step}_2" : null, condition));
            }
            else
            {
                condition = "True";
                variables.Add(Variable("x:Boolean", "True", "False"));
                variables.Add(Variable("x:Object", $"{step}_1"));
                activities.Add(CreateCrmType(ValueKind.Bool, "True", $"{step}_1"));
            }

            var actions = branch.Then.Select(a => Action(a, table, action++)).ToList();
            activities.Add(Reference("ConditionBranch", step,
                [In("x:Boolean", "Condition", $"[{condition}]")],
                [
                    Reference("Composite", step, null, [Collection("Variable", "Variables"), Collection("Activity", "Activities", actions)], "Then"),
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

    private static XElement Action(RuleAction action, string table, int number)
    {
        if (action.Kind != BusinessRuleActionKind.SetValue)
        {
            var show = action.Kind == BusinessRuleActionKind.Show;
            return new XElement(Xns.A + "Sequence", new XAttribute("DisplayName", $"SetVisibilityStep{number}: {(show ? "Show" : "Hide")} {action.Column}"),
                new XElement(Mcwc + "SetVisibility",
                    new XAttribute("ControlId", action.Column),
                    new XAttribute("ControlType", "standard"),
                    new XAttribute("Entity", PrimaryEntity),
                    new XAttribute("EntityName", table),
                    new XAttribute("IsVisible", show ? "True" : "False")));
        }

        var step = $"SetAttributeValueStep{number}";
        var kind = action.ValueKind!.Value;
        return new XElement(Xns.A + "Sequence", new XAttribute("DisplayName", $"{step}: Set {action.Column}"),
            new XElement(Xns.A + "Sequence.Variables", Variable("x:Object", $"{step}_1")),
            new XElement(Xns.A + "Assign", new XAttribute(Xns.X + "TypeArguments", "mxs:Entity"), new XAttribute("To", TempEntity), new XAttribute("Value", $"[New Entity(\"{table}\")]")),
            new XElement(Xns.A + "Assign", new XAttribute(Xns.X + "TypeArguments", "s:Guid"), new XAttribute("To", "[CreatedEntities(\"primaryEntity#Temp\").Id]"), new XAttribute("Value", "[InputEntities(\"primaryEntity\").Id]")),
            CreateCrmType(kind, action.Literal ?? "", $"{step}_1"),
            new XElement(Xns.Mxswa + "SetEntityProperty",
                new XAttribute("Attribute", action.Column),
                new XAttribute("Entity", TempEntity),
                new XAttribute("EntityName", table),
                new XAttribute("Value", $"[{step}_1]"),
                new XElement(Xns.Mxswa + "SetEntityProperty.TargetType",
                    new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "s:Type"), TypeLiteral(ValueKinds.TypeName(kind))))),
            new XElement(Mcwc + "SetAttributeValue", new XAttribute("DisplayName", step), new XAttribute("Entity", TempEntity), new XAttribute("EntityName", table)),
            new XElement(Xns.A + "Assign", new XAttribute(Xns.X + "TypeArguments", "mxs:Entity"), new XAttribute("To", PrimaryEntity), new XAttribute("Value", TempEntity)));
    }

    private static XElement CreateCrmType(ValueKind kind, string literal, string result)
    {
        var parameters = kind switch
        {
            ValueKind.Text => $"Microsoft.Xrm.Sdk.Workflow.WorkflowPropertyType.String, {VbText.Quote(literal)}, \"String\"",
            ValueKind.Choice => $"Microsoft.Xrm.Sdk.Workflow.WorkflowPropertyType.OptionSetValue, \"{literal}\", \"Picklist\"",
            ValueKind.Bool => $"Microsoft.Xrm.Sdk.Workflow.WorkflowPropertyType.Boolean, \"{literal}\"",
            _ => throw new ArgumentOutOfRangeException(nameof(kind)),
        };
        return Reference("EvaluateExpression", "EvaluateExpression",
            [
                In("x:String", "ExpressionOperator", "CreateCrmType"),
                In("s:Object[]", "Parameters", $"[New Object() {{ {parameters} }}]"),
                new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "s:Type"), new XAttribute(Xns.X + "Key", "TargetType"), TypeLiteral(ValueKinds.TypeName(kind))),
                new XElement(Xns.A + "OutArgument", new XAttribute(Xns.X + "TypeArguments", "x:Object"), new XAttribute(Xns.X + "Key", "Result"), $"[{result}]"),
            ], null);
    }

    private static XElement Evaluate(BusinessRuleOperator op, string operand, string? parameter, string result) =>
        Reference("EvaluateCondition", "EvaluateCondition",
            [
                In("mxsq:ConditionOperator", "ConditionOperator", op switch
                {
                    BusinessRuleOperator.Equals => "Equal",
                    BusinessRuleOperator.NotEquals => "NotEqual",
                    BusinessRuleOperator.HasValue => "NotNull",
                    _ => "Null",
                }),
                parameter is null
                    ? new XElement(Xns.X + "Null", new XAttribute(Xns.X + "Key", "Parameters"))
                    : In("s:Object[]", "Parameters", $"[New Object() {{ {parameter} }}]"),
                In("x:Object", "Operand", $"[{operand}]"),
                new XElement(Xns.A + "OutArgument", new XAttribute(Xns.X + "TypeArguments", "x:Boolean"), new XAttribute(Xns.X + "Key", "Result"), $"[{result}]"),
            ], null);

    private static XElement GetProperty(string column, string table, string result) =>
        new(Xns.Mxswa + "GetEntityProperty",
            new XAttribute("Attribute", column),
            new XAttribute("Entity", PrimaryEntity),
            new XAttribute("EntityName", table),
            new XAttribute("Value", $"[{result}]"),
            new XElement(Xns.Mxswa + "GetEntityProperty.TargetType",
                new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "s:Type"), TypeLiteral(null))));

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

    private static IEnumerable<XAttribute> Declarations() =>
    [
        new("xmlns", Xns.A.NamespaceName),
        new(XNamespace.Xmlns + "mcwc", Mcwc.NamespaceName),
        new(XNamespace.Xmlns + "mva", Xns.Mva.NamespaceName),
        new(XNamespace.Xmlns + "mxs", Xns.Mxs.NamespaceName),
        new(XNamespace.Xmlns + "mxsq", Xns.Mxsq.NamespaceName),
        new(XNamespace.Xmlns + "mxswa", Xns.Mxswa.NamespaceName),
        new(XNamespace.Xmlns + "s", Xns.S.NamespaceName),
        new(XNamespace.Xmlns + "scg", Xns.Scg.NamespaceName),
        new(XNamespace.Xmlns + "sco", Xns.Sco.NamespaceName),
        new(XNamespace.Xmlns + "srs", Xns.Srs.NamespaceName),
        new(XNamespace.Xmlns + "this", Xns.This.NamespaceName),
        new(XNamespace.Xmlns + "x", Xns.X.NamespaceName),
    ];

    // ── The form script ──────────────────────────────────────────────────────

    /// <summary>
    /// The client data: the script forms run, as the designer writes it. Like the designer's, it does nothing when a
    /// column it uses is not on the form.
    /// </summary>
    public static string ClientData(Guid id, IReadOnlyList<RuleBranch> branches)
    {
        var columns = new List<string>();
        void Use(string column)
        {
            if (!columns.Contains(column)) columns.Add(column);
        }

        foreach (var branch in branches)
        {
            if (branch.When is { } when) Use(when.Column);
            foreach (var action in branch.Then) Use(action.Column);
        }

        var attribute = columns.Select((c, i) => (c, i)).ToDictionary(x => x.c, x => $"v{x.i + 1}");
        var compared = branches.Where(b => b.When is not null).Select(b => b.When!.Column).Distinct().ToList();
        var value = compared.Select((c, i) => (c, i)).ToDictionary(x => x.c, x => $"v{columns.Count + x.i + 1}");

        var script = new StringBuilder();
        script.Append($"function pbl_{id:N}(eventContext){{try{{");
        script.Append("var v0=(!Mscrm.BusinessRules.Utility.isNull(eventContext) && typeof eventContext.getFormContext === \"function\") ? eventContext.getFormContext().data.entity : Xrm.Page.data.entity;");
        foreach (var column in columns) script.Append($"var {attribute[column]}=v0.attributes.get('{column}');");
        script.Append("if (").Append(string.Join(" || ", columns.Select(c => Empty(attribute[c])))).Append("){return;}");
        foreach (var column in compared) script.Append($"var {value[column]}=({attribute[column]}) ? {attribute[column]}.getValue() : null;");
        foreach (var (branch, index) in branches.Select((b, i) => (b, i)))
        {
            script.Append(index == 0 ? "if(" : "else if(");
            script.Append(branch.When is { } when ? Test(when, value[when.Column]) : "true");
            script.Append("){");
            foreach (var action in branch.Then) script.Append(Statement(action, attribute[action.Column]));
            script.Append('}');
        }

        script.Append("}catch (e){Mscrm.BusinessRules.ErrorHandlerFactory.getHandler(e, arguments.callee).handleError();}}");
        return $"<clientdata><labels></labels><clientcode><![CDATA[{script}]]></clientcode></clientdata>";
    }

    private static string Empty(string v) => $"(({v}) == undefined || ({v}) == null || ({v}) === \"\")";

    private static string Test(RuleCondition when, string v) => (when.Operator, when.Kind) switch
    {
        (BusinessRuleOperator.HasValue, _) => $"(({v}) != undefined && ({v}) != null && ({v}) !== \"\")",
        (BusinessRuleOperator.NoValue, _) => Empty(v),
        (BusinessRuleOperator.Equals, ValueKind.Text) => $"(!{Empty(v)} && String({v}).toUpperCase() === {JsString(when.Literal ?? "")}.toUpperCase())",
        (BusinessRuleOperator.NotEquals, ValueKind.Text) => $"({Empty(v)} || String({v}).toUpperCase() !== {JsString(when.Literal ?? "")}.toUpperCase())",
        (BusinessRuleOperator.Equals, _) => $"({v}) === ({JsLiteral(when.Kind, when.Literal)})",
        _ => $"({v}) !== ({JsLiteral(when.Kind, when.Literal)})",
    };

    private static string Statement(RuleAction action, string v) => action.Kind switch
    {
        BusinessRuleActionKind.Show => $"{v}.controls.forEach(function(c,i){{c.setVisible(true);}});",
        BusinessRuleActionKind.Hide => $"{v}.controls.forEach(function(c,i){{c.setVisible(false);}});",
        _ => $"{v}.setValue({JsLiteral(action.ValueKind, action.Literal)});",
    };

    private static string JsLiteral(ValueKind? kind, string? literal) => kind switch
    {
        ValueKind.Text => JsString(literal ?? ""),
        ValueKind.Bool => Literals.Bool(literal ?? "") ? "true" : "false",
        _ => int.TryParse(literal, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n.ToString(CultureInfo.InvariantCulture) : "null",
    };

    /// <summary>A JavaScript string literal with everything but letters, digits and spaces escaped, as the designer does.</summary>
    public static string JsString(string text)
    {
        var builder = new StringBuilder("'");
        foreach (var c in text)
        {
            if (char.IsAsciiLetterOrDigit(c) || c == ' ') builder.Append(c);
            else if (c <= 0xFF) builder.Append("\\x").Append(((int)c).ToString("x2", CultureInfo.InvariantCulture));
            else builder.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
        }

        return builder.Append('\'').ToString();
    }

    /// <summary>The branches a spec asks for, checked against the table's columns.</summary>
    public static List<RuleBranch> Branches(BusinessRuleDefinition rule, Func<string, (bool Exists, ValueKind? Kind, IReadOnlyCollection<int>? Options)> column)
    {
        var name = rule.Name.Trim();
        var result = new List<RuleBranch>();
        RuleAction ActionModel(BusinessRuleAction action)
        {
            var target = action.Column.Trim().ToLowerInvariant();
            var (exists, kind, options) = column(target);
            if (!exists) throw TableSpecRules.Invalid($"Business rule '{name}': the table has no column {target}.");
            if (action.Action != BusinessRuleActionKind.SetValue) return new RuleAction(action.Action, target, null, null);
            if (kind is null) throw TableSpecRules.Invalid($"Business rule '{name}': setValue on {target} is not supported; table_apply sets text, choice and yes/no columns.");
            var (literal, problem) = Literal(action.Value!.Value, kind.Value);
            if (problem is not null) throw TableSpecRules.Invalid($"Business rule '{name}': setValue on {target} {problem}.");
            CheckOption(name, target, kind.Value, literal!, options);
            return new RuleAction(action.Action, target, kind, literal);
        }

        foreach (var branch in rule.Branches)
        {
            var target = branch.When.Column.Trim().ToLowerInvariant();
            var (exists, kind, options) = column(target);
            if (!exists) throw TableSpecRules.Invalid($"Business rule '{name}': the table has no column {target}.");
            if (kind is null) throw TableSpecRules.Invalid($"Business rule '{name}': conditions on {target} are not supported; table_apply compares text, choice and yes/no columns.");
            string? literal = null;
            if (branch.When.Operator is BusinessRuleOperator.Equals or BusinessRuleOperator.NotEquals)
            {
                (literal, var problem) = Literal(branch.When.Value!.Value, kind.Value);
                if (problem is not null) throw TableSpecRules.Invalid($"Business rule '{name}': the condition on {target} {problem}.");
                CheckOption(name, target, kind.Value, literal!, options);
            }

            result.Add(new RuleBranch(
                new RuleCondition(target, branch.When.Operator, literal is null ? null : kind, literal),
                [.. branch.Then.Select(ActionModel)]));
        }

        if (rule.Otherwise is { Count: > 0 } otherwise) result.Add(new RuleBranch(null, [.. otherwise.Select(ActionModel)]));
        return result;
    }

    private static void CheckOption(string rule, string column, ValueKind kind, string literal, IReadOnlyCollection<int>? options)
    {
        if (kind != ValueKind.Choice || options is null) return;
        if (!options.Contains(int.Parse(literal, CultureInfo.InvariantCulture)))
            throw TableSpecRules.Invalid($"Business rule '{rule}': {column} has no option with value {literal}.");
    }
}
