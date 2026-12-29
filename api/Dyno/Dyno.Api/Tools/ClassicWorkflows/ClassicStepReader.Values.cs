using System.Globalization;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Dyno.Api.Tools.Agent.Components.Processes;

namespace Dyno.Api.Tools.ClassicWorkflows;

internal sealed partial class ClassicStepReader
{
    private const string PropertyType = "Microsoft.Xrm.Sdk.Workflow.WorkflowPropertyType.";
    private const string RecordUrlColumn = "!Process_Custom_Attribute_URL_";

    [GeneratedRegex(@"^related_(.+?)#([^#]+)$")]
    private static partial Regex RelatedKeyPattern();

    [GeneratedRegex(@"^(?:System\.)?DateTime\.(?:UtcNow|Now)\s*>=\s*(.+)$", RegexOptions.Singleline)]
    private static partial Regex TimeoutPattern();

    // ── Activities that compute a value ──────────────────────────────────

    /// <summary>
    /// Gives each variable an activity declares its first value, so a name used again in a later step starts fresh.
    /// The designer declares a variable and never writes it when a column or input is left empty.
    /// </summary>
    private void Declare(XElement e)
    {
        foreach (var variable in ClassicXaml.Variables(e))
            if (variable.Attribute("Name")?.Value is { Length: > 0 } name)
                variables[name] = Default(variable);
    }

    private ClassicValue Default(XElement variable)
    {
        var content = variable.Elements().FirstOrDefault(c => c.Name.LocalName == "Variable.Default")?.Elements().FirstOrDefault();
        if (content?.DescendantsAndSelf().FirstOrDefault(d => d.Name.LocalName == "XrmTimeSpan") is { } span)
        {
            int Part(string name) => int.TryParse(span.Attribute(name)?.Value, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var n) ? n : 0;
            return new ClassicValue
            {
                Kind = "duration",
                Duration = new ClassicDuration(Part("Years"), Part("Months"), Part("Days"), Part("Hours"), Part("Minutes")),
            };
        }

        if (content is not null) return Value(content);
        var text = variable.Attribute("Default")?.Value;
        return text switch
        {
            null or "{x:Null}" or "[Nothing]" or "[New EntityReference()]" or "[System.DateTime.MinValue]" => ClassicValue.Empty,
            _ => Value(text, ClassicXaml.TypeArguments(variable)),
        };
    }

    private void Set(XElement? result, object value)
    {
        if (ClassicExpression.Inside(result?.Value) is { } name && ClassicExpression.IsIdentifier(name)) variables[name] = value;
    }

    /// <summary>What an activity Dyno does not know may have written is no longer known.</summary>
    private void Distrust(XElement e)
    {
        var type = ClassicXaml.TypeName(e);
        foreach (var output in (ClassicXaml.Property(e, "Arguments")?.Elements() ?? []).Where(a => a.Name.LocalName is "OutArgument" or "InOutArgument"))
            Set(output, ClassicValue.Unknown($"{ClassicXaml.Key(output)} of {type}"));
        // Written as attributes, inputs and outputs look the same. Only a variable without a value yet can be an output.
        foreach (var attribute in e.Attributes())
            if (ClassicExpression.Inside(attribute.Value) is { } name && variables.GetValueOrDefault(name) is ClassicValue { Kind: "empty" })
                variables[name] = ClassicValue.Unknown($"{attribute.Name.LocalName} of {type}");
    }

    private void GetColumn(XElement e)
    {
        var column = Text(e, "Attribute");
        var record = Record(Property(e, "Entity"));
        var table = Text(e, "EntityName") ?? record.Table;
        Set(Property(e, "Value"), column is null || record.Kind == "unknown"
            ? ClassicValue.Unknown($"{column} of {record.Text}")
            : new ClassicValue { Kind = column == RecordUrlColumn ? "recordUrl" : "column", Table = table, Column = column == RecordUrlColumn ? null : column, Record = record });
    }

    private void SetColumn(XElement e)
    {
        var key = EntityKey(Property(e, "Entity")) ?? Property(e, "Entity")?.Value ?? "";
        if (!pending.TryGetValue(key, out var record)) pending[key] = record = new PendingRecord(e, Text(e, "EntityName"), []);
        record.Columns.Add(new ClassicColumnValue(
            Text(e, "Attribute") ?? e.Attribute("Attribute")?.Value ?? "?",
            Property(e, "Value") is { } value ? Value(value) : ClassicValue.Empty));
    }

    /// <summary>Loads a record that an argument, a lookup or an earlier step points to, under a key of its own.</summary>
    private void RetrieveRecord(XElement e)
    {
        if (EntityKey(Property(e, "Entity")) is not { } key) return;
        var table = Text(e, "EntityName");
        var id = Property(e, "EntityId") is { } from ? Value(from) : null;
        var known = id switch
        {
            { Kind: "argument" } => new ClassicRecord { Kind = "argument", Name = id.Name, Table = table },
            { Kind: "output" } => new ClassicRecord { Kind = "step", Name = id.Name, Source = id.Source, Table = table },
            { Kind: "column", Record.Kind: "primary" } => new ClassicRecord { Kind = "related", Via = id.Column, Table = table },
            _ => null,
        };
        if (known is not null) records[Permanent(key)] = known;
    }

    private void Evaluate(XElement e)
    {
        var op = Argument(e, "ExpressionOperator")?.Value.Trim() ?? "";
        var source = Argument(e, "Parameters")?.Value;
        var items = ClassicExpression.Items(source);
        var target = TypeReference(Argument(e, "TargetType"));
        Set(Argument(e, "Result"), items is null
            ? op is "RetrieveCurrentTime" or "RetrieveLastExecutionTime" ? ClassicValue.Now : ClassicValue.Unknown($"{op}({source})")
            : Expression(op, items, target));
    }

    private ClassicValue Expression(string op, List<string> items, string? target)
    {
        switch (op)
        {
            // The second is when the wait began, which is when the process got there.
            case "RetrieveCurrentTime" or "RetrieveLastExecutionTime":
                return ClassicValue.Now;
            case "CreateCrmType":
                return Constant(items);
            case "CustomOperationArguments" when items.Count == 1:
                return ClassicValue.Argument(ClassicExpression.TryString(items[0], out var name) ? name : items[0]);
            case "SelectFirstNonNull" when items.Count > 0:
            {
                var values = items.Select(i => Computed(i)).ToList();
                var given = values.Where(v => v.Kind != "empty").ToList();
                return given.Count switch
                {
                    0 => ClassicValue.Empty,
                    1 => given[0],
                    _ => ClassicValue.Of("firstOf", given),
                };
            }

            case "Add" when items.Count == 1:
                return Computed(items[0]);
            case "Add" when target is "String" && items.Count > 0:
            {
                var parts = items.Select(i => Computed(i)).Where(v => v.Kind != "empty").ToList();
                return parts.Count switch
                {
                    0 => ClassicValue.Empty,
                    1 => parts[0],
                    _ => ClassicValue.Of("join", parts),
                };
            }

            case "Add" or "Subtract" or "Multiply" or "Divide" when items.Count > 1:
                return ClassicValue.Of("operation", items.Select(i => Computed(i)).ToList(), op);
            default:
                return ClassicValue.Unknown($"{op}({string.Join(", ", items)})");
        }
    }

    /// <summary>A CreateCrmType value: a property type, the parts of the value, and usually a target type to leave out.</summary>
    private ClassicValue Constant(List<string> items)
    {
        var source = $"CreateCrmType({string.Join(", ", items)})";
        if (items.Count < 2 || !items[0].StartsWith(PropertyType, StringComparison.Ordinal)) return ClassicValue.Unknown(source);
        var type = items[0][PropertyType.Length..];
        if (type == "PartyList") return ClassicValue.Of("list", items.Skip(1).Select(i => Computed(i)).ToList());
        if (type == "EntityReference")
        {
            // { "table", "name", id, "Lookup" } is a record. { value, "Owner" } hands on another value.
            if (items.Count >= 4 && ClassicExpression.TryString(items[1], out var table) && ClassicExpression.TryString(items[2], out var name)
                && Computed(items[3]) is { Kind: "literal", Text: { } id })
                return new ClassicValue { Kind = "lookup", Table = table, Id = id.Trim('{', '}').ToLowerInvariant(), Name = name.Length == 0 ? null : name };
            return items.Count is 2 or 3 && !ClassicExpression.TryString(items[1], out _) ? Computed(items[1]) : ClassicValue.Unknown(source);
        }

        var literal = type switch
        {
            "String" => "text",
            "OptionSetValue" => "choice",
            "Boolean" => "boolean",
            "Integer" or "Int" or "BigInt" => "integer",
            "Decimal" => "decimal",
            "Double" or "Float" => "float",
            "Money" => "money",
            "DateTime" => "date",
            "Guid" => "guid",
            _ => null,
        };
        if (literal is null) return ClassicValue.Unknown(source);
        if (!ClassicExpression.TryString(items[1], out var text)) return Computed(items[1]);
        if (literal == "boolean") text = Literals.Bool(text) ? "true" : "false";
        // Text or a date of "" clears the column.
        return text.Length == 0 ? ClassicValue.Empty : ClassicValue.Literal(literal, text);
    }

    // ── Conditions ───────────────────────────────────────────────────────

    private void Test(XElement e)
    {
        var op = Argument(e, "ConditionOperator")?.Value.Trim();
        var parameters = Argument(e, "Parameters");
        List<ClassicValue> values;
        if (parameters is null || ClassicXaml.IsNull(parameters)) values = [];
        else if (ClassicExpression.Items(parameters.Value) is { } items) values = items.Select(i => Computed(i)).ToList();
        else values = [Value(parameters)];
        var operand = Argument(e, "Operand") is { } left ? Value(left) : ClassicValue.Unknown(null);
        Set(Argument(e, "Result"), op is { Length: > 0 } ? ClassicCondition.Test(operand, op, values) : ClassicCondition.Unknown("EvaluateCondition"));
    }

    private void Combine(XElement e)
    {
        var kind = Argument(e, "LogicalOperator")?.Value.Trim().ToLowerInvariant();
        var parts = new List<ClassicCondition>();
        foreach (var side in new[] { "LeftOperand", "RightOperand" })
        {
            var part = ConditionOf(Argument(e, side)?.Value);
            // The designer pairs tests two by two; (a and b) and c reads as one list.
            if (part.Kind == kind) parts.AddRange(part.Items!);
            else parts.Add(part);
        }

        Set(Argument(e, "Result"), kind is "and" or "or"
            ? ClassicCondition.Group(kind, parts)
            : ClassicCondition.Unknown($"{kind}({string.Join(", ", parts.Select(p => p.Text ?? p.Kind))})"));
    }

    private ClassicCondition ConditionOf(string? expression)
    {
        var text = ClassicExpression.Inside(expression) ?? expression?.Trim();
        if (text is null) return ClassicCondition.Unknown(null);
        if (string.Equals(text, "True", StringComparison.OrdinalIgnoreCase)) return ClassicCondition.Always;
        if (WaitTest(text) is { } timeout) return timeout;
        return variables.GetValueOrDefault(text) switch
        {
            ClassicCondition condition => condition,
            ClassicValue { Kind: not ("empty" or "unknown" or "literal") } value => ClassicCondition.Test(value, "Equal", [ClassicValue.Literal("boolean", "true")]),
            _ => ClassicCondition.Unknown(text),
        };
    }

    /// <summary>The condition in <c>DateTime.UtcNow &gt;= time</c>, which is how a timeout tests whether its time has come.</summary>
    private ClassicCondition? WaitTest(string? expression) =>
        expression is not null && TimeoutPattern().Match(expression.Trim()) is { Success: true } match ? Until(Computed(match.Groups[1].Value.Trim())) : null;

    private static ClassicCondition Until(ClassicValue time) => time switch
    {
        { Kind: "unknown" or "empty" } => ClassicCondition.Unknown(time.Text),
        { Kind: "duration" } => ClassicCondition.Timeout("after", time),
        // A duration counted from the moment the wait begins is just that duration.
        { Kind: "operation", Operator: "Add", Items: [{ Kind: "now" }, { Kind: "duration" } duration] } => ClassicCondition.Timeout("after", duration),
        _ => ClassicCondition.Timeout("until", time),
    };

    // ── Values and records ───────────────────────────────────────────────

    /// <summary>The value an argument element holds.</summary>
    private ClassicValue Value(XElement? e)
    {
        if (e is null || ClassicXaml.IsNull(e)) return ClassicValue.Empty;
        if (e.Elements().FirstOrDefault() is { } content && e.Name.LocalName is not "Literal") return Value(content);
        switch (e.Name.LocalName)
        {
            case "OptionSetValue":
                return e.Attribute("Value")?.Value is { } option ? ClassicValue.Literal("choice", option) : ClassicValue.Empty;
            case "Money":
                return e.Attribute("Value")?.Value is { } amount ? ClassicValue.Literal("money", amount) : ClassicValue.Empty;
            case "VisualBasicValue" or "VisualBasicReference":
                return e.Attribute("ExpressionText")?.Value is { } expression ? Computed(expression) : ClassicValue.Empty;
            case "ReferenceLiteral" or "Literal":
                return Value(e.Attribute("Value")?.Value ?? e.Value, ClassicXaml.TypeArguments(e));
            default:
                return Value(e.Value, ClassicXaml.TypeArguments(e));
        }
    }

    /// <summary>The value of an argument's text: an expression in brackets, or a literal of the argument's type.</summary>
    private ClassicValue Value(string text, string? type)
    {
        if (ClassicExpression.Inside(text) is { } expression) return Computed(expression);
        if (text == "{x:Null}") return ClassicValue.Empty;
        var kind = type is null ? "text" : ClassicProcessReader.ArgumentType(type) switch
        {
            "integer" => "integer",
            "decimal" => "decimal",
            "float" => "float",
            "boolean" => "boolean",
            "date" => "date",
            "guid" => "guid",
            _ => "text",
        };
        return ClassicValue.Literal(kind, kind == "boolean" ? text.Trim().ToLowerInvariant() : text);
    }

    /// <summary>The value of an expression. A form Dyno does not know is unknown, with its text.</summary>
    private ClassicValue Computed(string expression, int depth = 0)
    {
        var text = expression.Trim();
        if (depth > 20) return ClassicValue.Unknown(text);
        if (ClassicExpression.TryString(text, out var quoted)) return quoted.Length == 0 ? ClassicValue.Empty : ClassicValue.Literal("text", quoted);
        if (variables.TryGetValue(text, out var known))
            return known as ClassicValue ?? ClassicValue.Unknown(text);
        if (arguments.Contains(text)) return ClassicValue.Argument(text);
        switch (text)
        {
            case "Nothing" or "":
                return ClassicValue.Empty;
            case "True" or "False":
                return ClassicValue.Literal("boolean", text.ToLowerInvariant());
            case "DateTime.UtcNow" or "DateTime.Now" or "System.DateTime.UtcNow" or "System.DateTime.Now":
                return ClassicValue.Now;
        }

        if (ClassicExpression.TryNumber(text, out var whole)) return ClassicValue.Literal(whole ? "integer" : "decimal", text);
        if (text.EndsWith(".Id", StringComparison.Ordinal) && (variables.ContainsKey(text[..^3]) || arguments.Contains(text[..^3])))
            return Computed(text[..^3], depth + 1);
        if (text.StartsWith("New ", StringComparison.Ordinal) && ClassicExpression.TryCall(text[4..].Trim(), out var type, out var content, out var after) && after.Length == 0)
            return Made(type.Split('.')[^1], content) ?? ClassicValue.Unknown(text);
        // Text that turns another value into text, or a time into UTC, does not change what it means.
        foreach (var suffix in new[] { ".ToString()", ".ToUniversalTime()", ".Value" })
            if (text.EndsWith(suffix, StringComparison.Ordinal))
                return Computed(text[..^suffix.Length], depth + 1);
        // duration.Add(date), as the designer writes a date moved by a duration.
        var add = text.IndexOf(".Add(", StringComparison.Ordinal);
        if (add > 0 && text.EndsWith(')') && variables.GetValueOrDefault(text[..add]) is ClassicValue { Kind: "duration" } duration)
        {
            var from = Computed(text[(add + 5)..^1], depth + 1);
            return from.Kind == "unknown" ? from : ClassicValue.Of("operation", [from, duration], "Add");
        }

        if (!ClassicExpression.TryCall(text, out var name, out var given, out var rest) || rest.Length > 0) return ClassicValue.Unknown(text);
        var parts = ClassicExpression.Split(given);
        return name.Split('.')[^1] switch
        {
            "DirectCast" or "CType" or "TryCast" when parts.Count == 2 => Computed(parts[0], depth + 1),
            "CBool" or "CStr" or "CInt" or "CLng" or "CDbl" or "CDec" or "CDate" or "CObj" when parts.Count == 1 => Computed(parts[0], depth + 1),
            // IIf(IsNothing(date), DateTime.MaxValue, date): wait for ever when there is no date.
            "IIf" when parts.Count == 3 && parts[1].EndsWith("DateTime.MaxValue", StringComparison.Ordinal) => Computed(parts[2], depth + 1),
            _ => ClassicValue.Unknown(text),
        };
    }

    private static ClassicValue? Made(string type, string argument) => type switch
    {
        "OptionSetValue" when ClassicExpression.TryNumber(argument, out _) => ClassicValue.Literal("choice", argument),
        "Money" when ClassicExpression.TryNumber(argument.TrimEnd('D', 'd'), out _) => ClassicValue.Literal("money", argument.TrimEnd('D', 'd')),
        "Guid" when ClassicExpression.TryString(argument, out var id) => ClassicValue.Literal("guid", id),
        "EntityReference" when argument.Length == 0 => ClassicValue.Empty,
        _ => null,
    };

    private string? EntityKey(XElement? expression) => ClassicExpression.TryEntityKey(expression?.Value, out var key) ? key : null;

    private static string Permanent(string key) => key.EndsWith(TempSuffix, StringComparison.Ordinal) ? key[..^TempSuffix.Length] : key;

    private ClassicRecord Record(XElement? expression) =>
        EntityKey(expression) is { } key ? Record(key) : ClassicRecord.Unknown(expression?.Value);

    private ClassicRecord Record(string key)
    {
        var name = Permanent(key);
        if (name == "primaryEntity") return new ClassicRecord { Kind = "primary" };
        if (records.TryGetValue(name, out var known)) return known;
        if (RelatedKeyPattern().Match(name) is { Success: true } related)
            return new ClassicRecord { Kind = "related", Via = related.Groups[1].Value, Table = related.Groups[2].Value };
        // A record passed to an action is kept as argument#table.
        return name.Split('#') is [var argument, var table] && arguments.Contains(argument)
            ? new ClassicRecord { Kind = "argument", Name = argument, Table = table }
            : ClassicRecord.Unknown(name);
    }

    // ── XAML access ──────────────────────────────────────────────────────

    /// <summary>A property of an activity, written as an attribute or as a child element.</summary>
    private static XElement? Property(XElement e, string name)
    {
        if (e.Attribute(name)?.Value is { } text) return text == "{x:Null}" ? null : new XElement("InArgument", text);
        var property = ClassicXaml.Property(e, name);
        return property?.Elements().FirstOrDefault() is { } content && !ClassicXaml.IsNull(content) ? content : null;
    }

    private static ClassicValue Required(XElement e, string name, Func<XElement, ClassicValue> read) =>
        Property(e, name) is { } property ? read(property) : ClassicValue.Unknown(name);

    /// <summary>A property that is plain text, or null when it is missing or computed.</summary>
    private string? Text(XElement e, string name)
    {
        if (Property(e, name) is not { } property) return null;
        return Value(property) is { Kind: "literal", Text: { Length: > 0 } text } ? text : null;
    }

    /// <summary>An argument of an ActivityReference, by its key.</summary>
    private static XElement? Argument(XElement e, string key) => ClassicXaml.Keyed(ClassicXaml.Property(e, "Arguments"), key);

    /// <summary>The short type name in a TargetType argument, such as String.</summary>
    private static string? TypeReference(XElement? argument)
    {
        var name = argument?.Descendants().FirstOrDefault(d => d.Name.LocalName == "ReferenceLiteral")?.Attribute("Value")?.Value;
        return name?[(name.IndexOf(':') + 1)..];
    }
}
