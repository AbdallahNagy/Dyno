using System.Globalization;
using System.Text.RegularExpressions;
using System.Xml.Linq;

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

    // An empty variable of one of these holds nothing. One of any other type holds something: a number is 0.
    private static readonly HashSet<string> EmptyTypes = new(StringComparer.Ordinal)
    {
        "Object", "String", "EntityReference", "Entity", "EntityCollection", "EntityReferenceCollection", "OptionSetValue", "OptionSetValueCollection", "Money",
    };

    /// <summary>
    /// The first value of a variable. The designer declares one and never writes it when a column or input is left empty.
    /// </summary>
    private ClassicValue Default(XElement variable, string name)
    {
        if (variable.Elements().FirstOrDefault(c => c.Name.LocalName == "Variable.Default") is { } content) return Value(content);
        var type = ClassicXaml.TypeArguments(variable);
        return variable.Attribute("Default")?.Value switch
        {
            null when type is not null && EmptyTypes.Contains(type[(type.IndexOf(':') + 1)..]) => ClassicValue.Empty,
            null => ClassicValue.Unset(name),
            "[System.DateTime.MinValue]" => ClassicValue.Empty,
            var text => Value(FromAttribute(text, type)),
        };
    }

    private void GetColumn(XElement e)
    {
        var column = Text(e, "Attribute");
        var record = Record(Property(e, "Entity"));
        var table = Text(e, "EntityName") ?? record.Table;
        Write(Property(e, "Value"), column is null || record.Kind == "unknown"
            ? ClassicValue.Unknown($"{column} of {record.Text}")
            : new ClassicValue { Kind = column == RecordUrlColumn ? "recordUrl" : "column", Table = table, Column = column == RecordUrlColumn ? null : column, Record = record },
            "GetEntityProperty");
    }

    private void SetColumn(XElement e)
    {
        var value = Value(Property(e, "Value"));
        var column = Text(e, "Attribute");
        var set = new ClassicColumnValue(column ?? ExpressionOf(Property(e, "Attribute")) ?? "?", value);
        var name = RecordName(Property(e, "Entity")) ?? "";
        Change(name, h => h with
        {
            Table = h.Table ?? Text(e, "EntityName"),
            // The last value a column gets is the one that is saved.
            Columns = h.Columns.RemoveAll(Same).Add(set),
            Unsaved = h.Unsaved.RemoveAll(Same).Add(set),
            SetAt = h.Unsaved.Count == 0 ? e : h.SetAt,
            Unread = h.Unread ?? (column is null ? $"SetEntityProperty {set.Column}" : null),
        });
        // Dyno cannot tell which record an expression stands for, so it can be any of them.
        if (!IsNamed(name))
            foreach (var (id, held) in state.Records.ToList())
                state.Records[id] = held with { Unread = held.Unread ?? $"SetEntityProperty sets {set.Column} on {name}" };

        bool Same(ClassicColumnValue c) => string.Equals(c.Column, set.Column, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Loads a record that an argument, a lookup or an earlier step points to, under a name of its own.</summary>
    private List<ClassicStep> RetrieveRecord(XElement e)
    {
        var entity = Property(e, "Entity");
        if (RecordName(entity) is not { } name || !IsNamed(name))
        {
            Write(entity, ClassicValue.Unknown("RetrieveEntity"), "RetrieveEntity");
            return [];
        }

        var identity = Given(e, "EntityId") is { } id ? IdentityOf(id) : ClassicRecord.Unknown(name);
        var table = Text(e, "EntityName");
        return Bind(name, new Held { Identity = WithTable(identity, table), Table = table, Loaded = true });
    }

    private void Evaluate(XElement e)
    {
        var op = Argument(e, "ExpressionOperator")?.Value.Trim() ?? "";
        var source = Argument(e, "Parameters")?.Value;
        var items = ClassicExpression.Items(source);
        var target = TypeReference(Argument(e, "TargetType"));
        Write(Argument(e, "Result"), items is null
            ? op is "RetrieveCurrentTime" or "RetrieveLastExecutionTime" ? ClassicValue.Now : ClassicValue.Unknown($"{op}({source})")
            : Expression(op, items, target), "EvaluateExpression");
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
        // The type name that follows a value says nothing new. Anything else there would.
        if (type is not ("PartyList" or "EntityReference") && (items.Count > 3 || (items.Count == 3 && !ClassicExpression.TryString(items[2], out _))))
            return ClassicValue.Unknown(source);
        if (type == "PartyList") return ClassicValue.Of("list", items.Skip(1).Select(i => Computed(i)).ToList());
        if (type == "EntityReference")
        {
            // { "table", "name", id, "Lookup" } is a record. { value, "Owner" } hands on another value.
            if (items.Count is 4 or 5 && (items.Count == 4 || ClassicExpression.TryString(items[4], out _)) && ClassicExpression.TryString(items[1], out var table) && ClassicExpression.TryString(items[2], out var name)
                && Computed(items[3]) is { Kind: "literal", Text: { } id })
                return new ClassicValue { Kind = "lookup", Table = table, Id = id.Trim('{', '}').ToLowerInvariant(), Name = name.Length == 0 ? null : name };
            return items.Count is 2 or 3 && (items.Count == 2 || ClassicExpression.TryString(items[2], out _)) && !ClassicExpression.TryString(items[1], out _) ? Computed(items[1]) : ClassicValue.Unknown(source);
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
        // Text or a date of "" clears the column.
        if (text.Length == 0) return literal is "text" or "date" ? ClassicValue.Empty : ClassicValue.Unknown(source);
        return literal == "boolean" ? Boolean(text) : ClassicValue.Literal(literal, text);
    }

    // ── Conditions ───────────────────────────────────────────────────────

    // Operators that say nothing without a value to compare with, and how many they need at least.
    [GeneratedRegex("^(?:(?:Not)?(?:Equal|Like|In|On|Between|Under)|Greater(?:Than|Equal)|Less(?:Than|Equal)|OnOr(?:Before|After)|UnderOrEqual|Above(?:OrEqual)?|(?:DoesNot)?Contain(?:s|Values)?|(?:Begins|Ends)With|DoesNot(?:Begin|End)With|(?:Last|Next|OlderThan)X.+)$")]
    private static partial Regex ComparingPattern();

    private void Test(XElement e)
    {
        var op = Argument(e, "ConditionOperator")?.Value.Trim() ?? "";
        var parameters = Argument(e, "Parameters");
        List<ClassicValue> values;
        if (parameters is null || ClassicXaml.IsNull(parameters)) values = [];
        else if (ClassicExpression.Items(ExpressionOf(parameters)) is { } items) values = items.Select(i => Computed(i)).ToList();
        else values = [Value(parameters)];
        var needed = op.EndsWith("Between", StringComparison.Ordinal) ? 2 : ComparingPattern().IsMatch(op) ? 1 : 0;
        while (values.Count < needed) values.Add(ClassicValue.Unknown("Parameters"));
        Write(Argument(e, "Result"), ClassicExpression.IsIdentifier(op) ? ClassicCondition.Test(Value(Argument(e, "Operand")), op, values) : ClassicCondition.Unknown($"EvaluateCondition {op}"), "EvaluateCondition");
    }

    private void Combine(XElement e)
    {
        var kind = Argument(e, "LogicalOperator")?.Value.Trim().ToLowerInvariant();
        var parts = new List<ClassicCondition>();
        foreach (var side in new[] { "LeftOperand", "RightOperand" })
        {
            var part = ConditionOf(Argument(e, side));
            // The designer pairs tests two by two; (a and b) and c reads as one list.
            if (part.Kind == kind) parts.AddRange(part.Items!);
            else parts.Add(part);
        }

        Write(Argument(e, "Result"), kind is "and" or "or"
            ? ClassicCondition.Group(kind, parts)
            : ClassicCondition.Unknown($"{kind}({string.Join(", ", parts.Select(p => p.Text ?? p.Kind))})"), "EvaluateLogicalCondition");
    }

    private ClassicCondition ConditionOf(XElement? e)
    {
        if (e is null || ClassicXaml.IsNull(e)) return ClassicCondition.Unknown(null);
        if ((ExpressionOf(e) ?? (e.HasElements ? null : e.Value.Trim())) is not { } text) return ClassicCondition.Unknown(Source(e));
        if (string.Equals(text, "True", StringComparison.OrdinalIgnoreCase)) return ClassicCondition.Always;
        if (WaitTest(text) is { } timeout) return timeout;
        return state.Variables.GetValueOrDefault(text) switch
        {
            ClassicCondition condition => condition,
            ClassicValue { Kind: "column" or "argument" or "output" } value => ClassicCondition.Test(value, "Equal", [ClassicValue.Literal("boolean", "true")]),
            ClassicValue { Kind: "unknown", Text: { } known } => ClassicCondition.Unknown(known),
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

    /// <summary>
    /// The value an element holds. Only the shapes named here are read. Everything else is unknown, with its source:
    /// a value Dyno does not recognize must not look like an empty one.
    /// </summary>
    private ClassicValue Value(XElement? e)
    {
        if (e is null) return ClassicValue.Unknown("No value is given");
        if (ClassicXaml.IsNull(e)) return ClassicValue.Empty;
        var name = e.Name.LocalName;
        var type = ClassicXaml.TypeArguments(e);
        if (name is "InArgument" or "InOutArgument" or "OutArgument" or "Literal" or "ReferenceLiteral" || ClassicXaml.IsPropertyElement(e))
        {
            var content = e.Elements().Take(2).ToList();
            if (content.Count == 0) return e.Attribute("Value")?.Value is { } value ? Value(FromAttribute(value, type)) : Value(e.Value, type);
            return content.Count == 1 && !e.Nodes().OfType<XText>().Any(t => !string.IsNullOrWhiteSpace(t.Value)) ? Value(content[0]) : ClassicValue.Unknown(Source(e));
        }

        if (e.HasElements) return ClassicValue.Unknown(Source(e));
        switch (name)
        {
            case "VisualBasicValue" or "VisualBasicReference" when e.Attribute("ExpressionText")?.Value is { } expression:
                return Computed(expression);
            case "OptionSetValue" when e.Attribute("Value")?.Value is { } option && ClassicExpression.TryNumber(option, out _):
                return ClassicValue.Literal("choice", option);
            case "Money" when e.Attribute("Value")?.Value is { } amount && ClassicExpression.TryNumber(amount, out _):
                return ClassicValue.Literal("money", amount);
            case "XrmTimeSpan":
                return Duration(e);
            // <x:Int32>5</x:Int32>. Brackets have no meaning here.
            case "String" or "Boolean" or "Int32" or "Int64" or "Decimal" or "Double" or "Single" or "DateTime" or "Guid" when !e.Attributes().Any(a => a.Name.NamespaceName.Length == 0 && !a.IsNamespaceDeclaration):
                return Literal(e.Value, name);
            default:
                return ClassicValue.Unknown(Source(e));
        }
    }

    private static ClassicValue Duration(XElement e)
    {
        var parts = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var part in new[] { "Years", "Months", "Days", "Hours", "Minutes" })
        {
            var text = e.Attribute(part)?.Value ?? "0";
            if (!int.TryParse(text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var number)) return ClassicValue.Unknown(Source(e));
            parts[part] = number;
        }

        return new ClassicValue { Kind = "duration", Duration = new ClassicDuration(parts["Years"], parts["Months"], parts["Days"], parts["Hours"], parts["Minutes"]) };
    }

    /// <summary>The value of an argument's text: an expression in brackets, or a literal of the argument's type.</summary>
    private ClassicValue Value(string text, string? type) =>
        ClassicExpression.Inside(text) is { } expression ? Computed(expression)
        : text == "{x:Null}" ? ClassicValue.Empty
        : Literal(text, type);

    private static ClassicValue Literal(string text, string? type)
    {
        var kind = type is null ? "text" : ClassicProcessReader.ArgumentType(type);
        if (type?[(type.IndexOf(':') + 1)..] == "Object") kind = "text";
        return kind switch
        {
            "text" => text.Length == 0 ? ClassicValue.Empty : ClassicValue.Literal(kind, text),
            "boolean" => Boolean(text.Trim()),
            "integer" or "decimal" or "float" when double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out _) => ClassicValue.Literal(kind, text.Trim()),
            "date" when DateTime.TryParse(text, CultureInfo.InvariantCulture, out _) => ClassicValue.Literal(kind, text.Trim()),
            "guid" when Guid.TryParse(text, out _) => ClassicValue.Literal(kind, text.Trim()),
            _ => ClassicValue.Unknown(text),
        };
    }

    private static ClassicValue Boolean(string text) => text.ToLowerInvariant() switch
    {
        "1" or "true" => ClassicValue.Literal("boolean", "true"),
        "0" or "false" => ClassicValue.Literal("boolean", "false"),
        _ => ClassicValue.Unknown(text),
    };

    /// <summary>The value of an expression. A form Dyno does not know is unknown, with its text.</summary>
    private ClassicValue Computed(string expression, int depth = 0)
    {
        var text = expression.Trim();
        if (depth > 20) return ClassicValue.Unknown(text);
        if (ClassicExpression.TryString(text, out var quoted)) return quoted.Length == 0 ? ClassicValue.Empty : ClassicValue.Literal("text", quoted);
        if (state.Variables.TryGetValue(text, out var known))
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
        if (text.EndsWith(".Id", StringComparison.Ordinal) && (state.Variables.ContainsKey(text[..^3]) || arguments.Contains(text[..^3])))
            return Computed(text[..^3], depth + 1);
        if (DictionaryPattern().IsMatch(text)) return ClassicValue.Empty;
        if (text.StartsWith("New ", StringComparison.Ordinal) && ClassicExpression.TryCall(text[4..].Trim(), out var type, out var content, out var after) && after.Length == 0)
            return Made(type.Split('.')[^1], content) ?? ClassicValue.Unknown(text);
        // Text that turns another value into text, or a time into UTC, does not change what it means.
        foreach (var suffix in new[] { ".ToString()", ".ToUniversalTime()", ".Value" })
            if (text.EndsWith(suffix, StringComparison.Ordinal))
                return Computed(text[..^suffix.Length], depth + 1);
        // duration.Add(date), as the designer writes a date moved by a duration.
        var add = text.IndexOf(".Add(", StringComparison.Ordinal);
        if (add > 0 && text.EndsWith(')') && state.Variables.GetValueOrDefault(text[..add]) is ClassicValue { Kind: "duration" } duration)
        {
            var from = Computed(text[(add + 5)..^1], depth + 1);
            return from.Kind == "unknown" ? from : ClassicValue.Of("operation", [from, duration], "Add");
        }

        if (!ClassicExpression.TryCall(text, out var name, out var given, out var rest) || rest.Length > 0) return ClassicValue.Unknown(text);
        var parts = ClassicExpression.Split(given);
        switch (name.Split('.')[^1])
        {
            case "DirectCast" or "CType" or "TryCast" when parts.Count == 2:
                return Converted(Computed(parts[0], depth + 1), parts[1], text);
            case "CBool" or "CStr" or "CInt" or "CLng" or "CDbl" or "CDec" or "CDate" or "CObj" when parts.Count == 1:
                return Converted(Computed(parts[0], depth + 1), name.Split('.')[^1], text);
            // IIf(IsNothing(date), DateTime.MaxValue, date): wait for ever when there is no date.
            case "IIf" when parts.Count == 3 && parts[1] is "DateTime.MaxValue" or "System.DateTime.MaxValue"
                && ClassicExpression.TryCall(parts[0], out var test, out var tested, out var more) && more.Length == 0 && test.Split('.')[^1] == "IsNothing":
            {
                var date = Computed(parts[2], depth + 1);
                return date.Kind == "unknown" || Same(date, Computed(tested, depth + 1)) ? date : ClassicValue.Unknown(text);
            }

            default:
                return ClassicValue.Unknown(text);
        }
    }

    /// <summary>
    /// A value under another type. That does not change a value known only at run time, but it can change a fixed one:
    /// CInt("1.6") is 2.
    /// </summary>
    private static ClassicValue Converted(ClassicValue value, string type, string source)
    {
        if (value.Kind != "literal") return value;
        var same = type.Split('.')[^1] switch
        {
            "CStr" or "String" or "CObj" or "Object" => true,
            "CBool" or "Boolean" => value.Type == "boolean",
            "CInt" or "CLng" or "Integer" or "Long" or "Int32" or "Int64" => value.Type == "integer",
            "CDbl" or "CDec" or "Double" or "Decimal" => value.Type is "integer" or "decimal" or "float",
            "CDate" or "Date" or "DateTime" => value.Type == "date",
            "OptionSetValue" => value.Type == "choice",
            "Money" => value.Type == "money",
            "Guid" => value.Type == "guid",
            _ => false,
        };
        return same ? value : ClassicValue.Unknown(source);
    }

    [GeneratedRegex(@"^New\s+(?:System\.Collections\.Generic\.)?Dictionary\(Of [\w., ]+\)(?:\s*\(\s*\))?$")]
    private static partial Regex DictionaryPattern();

    private static ClassicValue? Made(string type, string argument) => type switch
    {
        "OptionSetValue" when ClassicExpression.TryNumber(argument, out _) => ClassicValue.Literal("choice", argument),
        "Money" when ClassicExpression.TryNumber(argument.TrimEnd('D', 'd'), out _) => ClassicValue.Literal("money", argument.TrimEnd('D', 'd')),
        "Guid" when ClassicExpression.TryString(argument, out var id) => ClassicValue.Literal("guid", id),
        "EntityReference" when argument.Length == 0 => ClassicValue.Empty,
        _ => null,
    };

    /// <summary>
    /// The name of the record object an element stands for, such as <c>InputEntities:primaryEntity</c>. Any other
    /// expression is a name of its own, for a record Dyno cannot identify.
    /// </summary>
    private static string? RecordName(XElement? e) =>
        ExpressionOf(e) is not { } text ? null
        : ClassicExpression.TryRecord(text, out var name, out var isId) && !isId ? name
        : $"{Unnamed}{text}";

    private const string Unnamed = "?:";

    private static bool IsNamed(string name) => name.Contains(':') && !name.StartsWith(Unnamed, StringComparison.Ordinal);

    private ClassicRecord Record(XElement? e) =>
        RecordName(e) is { } name ? Look(name).Identity ?? ClassicRecord.Unknown($"{name} (a new record)") : ClassicRecord.Unknown(null);

    /// <summary>The record an id belongs to.</summary>
    private ClassicRecord IdentityOf(XElement e)
    {
        if (ClassicExpression.TryRecord(ExpressionOf(e), out var name, out _)) return Look(name).Identity ?? ClassicRecord.Unknown($"{name} (a new record)");
        return Value(e) switch
        {
            { Kind: "argument" } argument => new ClassicRecord { Kind = "argument", Name = argument.Name },
            { Kind: "output" } output => new ClassicRecord { Kind = "step", Name = output.Name, Source = output.Source },
            { Kind: "column", Record.Kind: "primary" } column => new ClassicRecord { Kind = "related", Via = column.Column },
            var other => ClassicRecord.Unknown(other.Text ?? ExpressionOf(e)),
        };
    }

    private static ClassicRecord WithTable(ClassicRecord record, string? table) => record.Table is not null || table is null
        ? record
        : new ClassicRecord { Kind = record.Kind, Name = record.Name, Via = record.Via, Text = record.Text, Source = record.Source, Table = table };

    /// <summary>The record a name stands for before the definition gives it another.</summary>
    private ClassicRecord NamedByPlatform(string name)
    {
        if (!name.StartsWith($"{InputRecords}:", StringComparison.Ordinal)) return ClassicRecord.Unknown(name.StartsWith(Unnamed, StringComparison.Ordinal) ? name[Unnamed.Length..] : name);
        var key = name[(InputRecords.Length + 1)..];
        if (key == "primaryEntity") return new ClassicRecord { Kind = "primary" };
        if (RelatedKeyPattern().Match(key) is { Success: true } related)
            return new ClassicRecord { Kind = "related", Via = related.Groups[1].Value, Table = related.Groups[2].Value };
        // A record passed to an action is kept as argument#table.
        return key.Split('#') is [var argument, var table] && arguments.Contains(argument)
            ? new ClassicRecord { Kind = "argument", Name = argument, Table = table }
            : ClassicRecord.Unknown(key);
    }

    // ── XAML access ──────────────────────────────────────────────────────

    /// <summary>
    /// A property of an activity, written as an attribute or as a child element. Null when it is not given at all; one
    /// that is set to nothing is an x:Null element.
    /// </summary>
    private static XElement? Property(XElement e, string name)
    {
        if (e.Attribute(name)?.Value is { } text) return FromAttribute(text, null);
        if (ClassicXaml.Property(e, name) is not { } property) return null;
        return property.Elements().Take(2).ToList() switch
        {
            [] => string.IsNullOrWhiteSpace(property.Value) ? null : property,
            [var content] => content,
            _ => property,
        };
    }

    /// <summary>A property that is given and not set to nothing.</summary>
    private static XElement? Given(XElement e, string name) => Property(e, name) is { } property && !ClassicXaml.IsNull(property) ? property : null;

    /// <summary>What an attribute's text means in XAML: {x:Null} is nothing, and any other {...} is an extension Dyno does not read.</summary>
    private static XElement FromAttribute(string text, string? type)
    {
        if (text.Trim() == "{x:Null}") return new XElement(XName.Get("Null", ClassicXaml.Xaml));
        if (text.StartsWith("{}", StringComparison.Ordinal)) text = text[2..];
        else if (text.StartsWith('{')) return new XElement("MarkupExtension", text);
        return new XElement("InArgument", type is null ? null : new XAttribute(XName.Get("TypeArguments", ClassicXaml.Xaml), type), text);
    }

    /// <summary>The Visual Basic expression an argument holds, in brackets or in an element of its own. Null for anything else.</summary>
    private static string? ExpressionOf(XElement? e)
    {
        if (e is null) return null;
        if (e.Name.LocalName is "VisualBasicValue" or "VisualBasicReference") return e.Attribute("ExpressionText")?.Value.Trim();
        return e.Elements().Take(2).ToList() switch
        {
            [] => ClassicExpression.Inside(e.Value),
            [{ Name.LocalName: "InArgument" or "OutArgument" or "InOutArgument" or "VisualBasicValue" or "VisualBasicReference" } content] => ExpressionOf(content),
            _ => null,
        };
    }

    /// <summary>The text of something Dyno cannot read, for the person who wants to see it.</summary>
    private static string Source(XElement e) => e.HasElements || e.HasAttributes || e.Value.Length == 0
        ? e.DescendantsAndSelf().Skip(50).Any() ? ClassicXaml.TypeName(e) : e.ToString(SaveOptions.DisableFormatting)
        : e.Value;

    private ClassicValue Required(XElement e, string name) => Given(e, name) is { } property ? Value(property) : ClassicValue.Unknown(name);

    /// <summary>A property that is plain text, or null when it is missing or computed.</summary>
    private string? Text(XElement e, string name)
    {
        if (Given(e, name) is not { } property) return null;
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
