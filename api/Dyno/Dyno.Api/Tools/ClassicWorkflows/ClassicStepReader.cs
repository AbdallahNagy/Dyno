using System.Xml;
using System.Xml.Linq;

namespace Dyno.Api.Tools.ClassicWorkflows;

/// <summary>Turns the activities of one definition into steps, in order. See <see cref="ClassicProcessReader"/>.</summary>
internal sealed partial class ClassicStepReader(IEnumerable<string> argumentNames)
{
    private const string TempSuffix = "#Temp";
    private const string OutputSuffix = "_localParameter";

    private readonly HashSet<string> arguments = new(argumentNames, StringComparer.Ordinal);

    /// <summary>What each variable holds now: a <see cref="ClassicValue"/> or a <see cref="ClassicCondition"/>.</summary>
    private Dictionary<string, object> variables = new(StringComparer.Ordinal);

    /// <summary>Columns set on a record that no step has saved yet, by record key.</summary>
    private readonly Dictionary<string, PendingRecord> pending = new(StringComparer.Ordinal);

    /// <summary>Records that earlier steps created or returned, by record key.</summary>
    private readonly Dictionary<string, ClassicRecord> records = new(StringComparer.Ordinal);

    private sealed record PendingRecord(XElement First, string? Table, List<ClassicColumnValue> Columns);

    public List<ClassicStep> ReadRoot(XElement workflow)
    {
        Declare(workflow);
        if (ClassicXaml.BuiltIn(workflow) != "Workflow") return Steps([workflow]);
        var steps = Steps(Body(workflow));
        steps.AddRange(Unsaved([]));
        return steps;
    }

    private List<ClassicStep> Steps(IEnumerable<XElement> activities)
    {
        var steps = new List<ClassicStep>();
        foreach (var activity in activities)
        {
            try
            {
                steps.AddRange(Read(activity));
            }
            catch (Exception e) when (e is InvalidOperationException or FormatException or ArgumentException or OverflowException or NullReferenceException)
            {
                // One activity Dyno trips over must not cost the reader the rest of the process.
                steps.Add(Unknown(activity, "This step has a shape Dyno does not know."));
            }
        }

        return steps;
    }

    private IEnumerable<ClassicStep> Read(XElement e)
    {
        var name = ClassicXaml.BuiltIn(e);
        switch (name)
        {
            case "Persist":
                return [];
            case "Sequence" or "Workflow":
                return Container(e);
            case not null when name.EndsWith("Composite", StringComparison.Ordinal) || name.StartsWith("Stage", StringComparison.Ordinal):
                return Container(e);
            case "Assign":
                return Assign(e);
            case "If":
                return If(e);
            case "GetEntityProperty":
                GetColumn(e);
                return [];
            case "SetEntityProperty":
                SetColumn(e);
                return [];
            case "RetrieveEntity":
                RetrieveRecord(e);
                return [];
            case "EvaluateExpression":
                Evaluate(e);
                return [];
            case "ConvertCrmXrmTypes":
                Set(Argument(e, "Result"), Value(Argument(e, "Value")));
                return [];
            case "EvaluateCondition":
                Test(e);
                return [];
            case "EvaluateLogicalCondition":
                Combine(e);
                return [];
            case "ConditionSequence":
                return [Condition(e)];
            case "ConditionBranch":
            {
                var other = new List<ClassicStep>();
                var branches = Branches([e], wait: false, other);
                return [new ClassicStep { Type = "condition", Branches = branches, Children = other.Count == 0 ? null : other }.At(e)];
            }
            case "UpdateEntity":
                return [Save(e, "update")];
            case "CreateEntity":
                return [Create(e)];
            case "SendEmail" or "SendEmailFromTemplate":
                return [Email(e)];
            case "AssignEntity":
                return [OnRecord(e, new ClassicStep { Type = "assign", Owner = Required(e, "Owner", Value) })];
            case "SetState":
                return [OnRecord(e, new ClassicStep { Type = "setState", State = Required(e, "State", Value), Status = Required(e, "Status", Value) })];
            case "StartChildWorkflow":
                return [ChildWorkflow(e)];
            case "TerminateWorkflow":
                return [Stop(e)];
            case "InvokeSdkMessageActivity":
                return [Action(e)];
            case "Postpone":
                return [new ClassicStep { Type = "wait", Branches = [new ClassicBranch { Kind = "wait", Condition = Until(Value(Property(e, "PostponeUntil"))) }] }.At(e)];
            case null when ClassicXaml.IsActivityReference(e) && IsCustom(ClassicXaml.TypeName(e)):
                return [Custom(e)];
            default:
                return [Unknown(e, null)];
        }
    }

    private static bool IsCustom(string type) =>
        type.Contains('.') && !type.StartsWith("System.", StringComparison.Ordinal);

    // ── Containers ───────────────────────────────────────────────────────

    /// <summary>
    /// A sequence or composite. The designer wraps each step in one, with the step's id and description on the
    /// wrapper, so a wrapper around one step is that step.
    /// </summary>
    private List<ClassicStep> Container(XElement e)
    {
        Declare(e);
        var before = pending.Keys.ToHashSet(StringComparer.Ordinal);
        var inner = Steps(Body(e));
        inner.AddRange(Unsaved(before));

        var (id, label) = ClassicXaml.Names(e);
        if (IsStage(e, id)) return [new ClassicStep { Type = "stage", Children = inner }.At(e)];
        if (inner.Count == 1 && (id is null || inner[0].DesignerId is null || id == inner[0].DesignerId))
        {
            var step = inner[0];
            step.DesignerId ??= id;
            step.Label = label ?? step.Label;
            if (id is not null) step.At(e, keepNames: true);
            return inner;
        }

        if (id is null)
            return inner.Count == 0 || label is null ? inner : [new ClassicStep { Type = "group", Children = inner }.At(e)];
        return
        [
            new ClassicStep
            {
                Type = "unknown",
                TypeName = id.TrimEnd('0', '1', '2', '3', '4', '5', '6', '7', '8', '9'),
                Reason = inner.Count == 0 ? "The definition gives this step no action." : "This step holds several actions.",
                Children = inner,
            }.At(e),
        ];
    }

    private static bool IsStage(XElement e, string? id) =>
        id?.StartsWith("Stage", StringComparison.Ordinal) == true
        || ClassicXaml.BuiltIn(e)?.StartsWith("Stage", StringComparison.Ordinal) == true;

    /// <summary>The activities directly inside a container, in order.</summary>
    private static IEnumerable<XElement> Body(XElement? e)
    {
        if (e is null || ClassicXaml.IsNull(e)) return [];
        return ClassicXaml.IsActivityReference(e)
            ? (ClassicXaml.Property(e, "Properties")?.Elements() ?? [])
                .SelectMany(p => ClassicXaml.IsActivity(p) ? [p] : ClassicXaml.ActivitiesBelow(p))
            : ClassicXaml.ActivitiesBelow(e);
    }

    private ClassicStep Unknown(XElement e, string? reason)
    {
        Declare(e);
        Distrust(e);
        return new ClassicStep
        {
            Type = "unknown",
            TypeName = ClassicXaml.TypeName(e),
            Reason = reason,
            Children = Steps(Body(e)),
        }.At(e);
    }

    /// <summary>Columns that were set since <paramref name="before"/> and that no step saves.</summary>
    private IEnumerable<ClassicStep> Unsaved(HashSet<string> before)
    {
        foreach (var key in pending.Keys.Where(k => !before.Contains(k)).ToList())
        {
            pending.Remove(key, out var record);
            if (record!.Columns.Count == 0) continue;
            yield return new ClassicStep
            {
                Type = "unknown",
                TypeName = "SetEntityProperty",
                Reason = "The definition sets these columns, but no step saves them.",
                Table = record.Table,
                Record = Record(key),
                Columns = record.Columns,
            }.At(record.First, names: false);
        }
    }

    // ── Conditions and waits ─────────────────────────────────────────────

    private ClassicStep Condition(XElement e)
    {
        Declare(e);
        var wait = Argument(e, "Wait") is { } argument && string.Equals(argument.Value.Trim().Trim('[', ']'), "True", StringComparison.OrdinalIgnoreCase);
        var other = new List<ClassicStep>();
        var branches = Branches(Body(e), wait, other);
        return new ClassicStep
        {
            Type = wait ? "wait" : "condition",
            Branches = branches,
            Children = other.Count == 0 ? null : other,
        }.At(e);
    }

    /// <summary>
    /// Reads branches and the tests between them. Only one branch runs, so each starts from what the variables held
    /// before the first one; anything else found between them goes to <paramref name="other"/>.
    /// </summary>
    private List<ClassicBranch> Branches(IEnumerable<XElement> activities, bool wait, List<ClassicStep> other)
    {
        var branches = new List<ClassicBranch>();
        var written = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (var activity in activities)
        {
            if (ClassicXaml.BuiltIn(activity) != "ConditionBranch")
            {
                other.AddRange(Steps([activity]));
                continue;
            }

            Declare(activity);
            var properties = ClassicXaml.Property(activity, "Properties");
            var otherwise = ClassicXaml.Keyed(properties, "Else");
            var postpone = otherwise is not null && ClassicXaml.BuiltIn(otherwise) == "Postpone" ? otherwise : null;
            var condition = BranchCondition(Argument(activity, "Condition"), postpone);
            branches.Add(new ClassicBranch
            {
                Kind = wait ? "wait" : condition.Kind == "always" && branches.Count > 0 ? "else" : branches.Count == 0 ? "if" : "elseIf",
                Label = BranchLabel(activity, properties),
                Condition = condition,
                Steps = Isolated(() => BranchSteps(activity, ClassicXaml.Keyed(properties, "Then")), written),
            });

            if (otherwise is not null && postpone is null && !ClassicXaml.IsNull(otherwise))
            {
                branches.Add(new ClassicBranch
                {
                    Kind = "else",
                    Condition = ClassicCondition.Always,
                    Steps = Isolated(() => BranchSteps(activity, otherwise), written),
                });
            }

            foreach (var extra in properties?.Elements().Where(p => ClassicXaml.Key(p) is not ("Then" or "Else")) ?? [])
                other.AddRange(Steps(ClassicXaml.IsActivity(extra) ? [extra] : ClassicXaml.ActivitiesBelow(extra)));
        }

        Merge(written);
        return branches;
    }

    /// <summary>The branch's own composite is not a step; any other activity in its place is.</summary>
    private List<ClassicStep> BranchSteps(XElement branch, XElement? body)
    {
        if (body is null || ClassicXaml.IsNull(body)) return [];
        var (id, _) = ClassicXaml.Names(body);
        var own = ClassicXaml.BuiltIn(body) is "Composite" or "Sequence" && (id is null || id == ClassicXaml.Names(branch).Id);
        if (!own) return Steps(ClassicXaml.IsActivity(body) ? [body] : ClassicXaml.ActivitiesBelow(body));
        Declare(body);
        var before = pending.Keys.ToHashSet(StringComparer.Ordinal);
        var steps = Steps(Body(body));
        steps.AddRange(Unsaved(before));
        return steps;
    }

    private ClassicCondition BranchCondition(XElement? argument, XElement? postpone)
    {
        var condition = argument is null ? ClassicCondition.Unknown(null) : ConditionOf(argument.Value);
        // A timeout states its time twice: in the test, and in the postpone that waits for it.
        return condition.Kind == "unknown" && postpone is not null ? Until(Value(Property(postpone, "PostponeUntil"))) : condition;
    }

    private static string? BranchLabel(XElement branch, XElement? properties)
    {
        var description = ClassicXaml.Keyed(properties, "Description");
        if (description is not null && !ClassicXaml.IsNull(description) && description.Value.Trim() is { Length: > 0 } text) return text;
        return ClassicXaml.Names(branch).Label;
    }

    private List<ClassicStep> Isolated(Func<List<ClassicStep>> read, Dictionary<string, object> written)
    {
        var before = variables;
        variables = new Dictionary<string, object>(before, StringComparer.Ordinal);
        var steps = read();
        foreach (var (name, value) in variables)
            if (before.TryGetValue(name, out var old) && !ReferenceEquals(old, value))
                written[name] = value;
        variables = before;
        return steps;
    }

    /// <summary>
    /// After the branches, a variable one of them wrote may or may not hold that value. The output of a step still
    /// names its step; anything else is no longer known.
    /// </summary>
    private void Merge(Dictionary<string, object> written)
    {
        foreach (var (name, value) in written)
            variables[name] = value is ClassicValue { Kind: "output" } ? value : ClassicValue.Unknown($"{name} (set inside a branch)");
    }

    private IEnumerable<ClassicStep> If(XElement e)
    {
        var condition = ConditionOf(e.Attribute("Condition")?.Value ?? Property(e, "Condition")?.Value);
        var written = new Dictionary<string, object>(StringComparer.Ordinal);
        var then = Isolated(() => Steps(ClassicXaml.ActivitiesBelow(ClassicXaml.Property(e, "Then") ?? new XElement("None"))), written);
        var otherwise = Isolated(() => Steps(ClassicXaml.ActivitiesBelow(ClassicXaml.Property(e, "Else") ?? new XElement("None"))), written);
        Merge(written);
        // The designer writes an If to load the record a custom step returned. It holds no step.
        if (then.Count == 0 && otherwise.Count == 0) return [];
        var step = new ClassicStep { Type = "condition", Branches = [new ClassicBranch { Kind = "if", Condition = condition, Steps = then }] };
        if (otherwise.Count > 0) step.Branches.Add(new ClassicBranch { Kind = "else", Condition = ClassicCondition.Always, Steps = otherwise });
        return [step.At(e)];
    }

    // ── Steps ────────────────────────────────────────────────────────────

    private ClassicStep OnRecord(XElement e, ClassicStep step)
    {
        var record = Record(Property(e, "Entity") ?? Property(e, "EntityId"));
        step.Record = record;
        step.Table = Text(e, "EntityName") ?? record.Table;
        return step.At(e);
    }

    /// <summary>A step that saves the columns set on its record just before it.</summary>
    private ClassicStep Save(XElement e, string type)
    {
        var step = OnRecord(e, new ClassicStep { Type = type });
        PendingRecord? saved = null;
        if (EntityKey(Property(e, "Entity")) is { } key) pending.Remove(key, out saved);
        step.Columns = saved?.Columns ?? [];
        step.Table ??= saved?.Table;
        return step;
    }

    private ClassicStep Create(XElement e)
    {
        var step = Save(e, "create");
        step.Record = null;
        if (EntityKey(Property(e, "Entity")) is { } key) records[Permanent(key)] = new ClassicRecord { Kind = "step", Table = step.Table, Source = step };
        return step;
    }

    private ClassicStep Email(XElement e)
    {
        var key = EntityKey(Property(e, "Entity"));
        var built = key is not null && pending.ContainsKey(key);
        var step = Save(e, "sendEmail");
        step.Table = "email";
        // An email that this step does not fill in is one that exists already.
        if (built || step.Columns!.Count > 0) step.Record = null;
        if (key is not null && built) records[Permanent(key)] = new ClassicRecord { Kind = "step", Table = "email", Source = step };
        if (ClassicXaml.BuiltIn(e) != "SendEmailFromTemplate") return step;
        step.Template = new ClassicReference { Id = Text(e, "TemplateId") ?? Property(e, "TemplateId")?.Value ?? "" };
        step.Record = Record(Property(e, "RegardingId"));
        return step;
    }

    private ClassicStep ChildWorkflow(XElement e)
    {
        var step = OnRecord(e, new ClassicStep { Type = "childWorkflow" });
        step.ChildWorkflow = new ClassicReference { Id = Text(e, "WorkflowId") ?? Property(e, "WorkflowId")?.Value ?? "" };
        if (Property(e, "InputParameters") is { } parameters && Value(parameters) is { Kind: not ("empty" or "unknown") } value)
            step.Inputs = [new ClassicStepArgument("InputParameters", null, value)];
        return step;
    }

    private ClassicStep Stop(XElement e)
    {
        var exception = Property(e, "Exception")?.Value ?? "";
        return new ClassicStep
        {
            Type = "stop",
            StopStatus = exception.Contains("OperationStatus.Succeeded", StringComparison.Ordinal) ? "succeeded"
                : exception.Contains("OperationStatus.Canceled", StringComparison.Ordinal) ? "canceled"
                : null,
            Message = Property(e, "Reason") is { } reason ? Value(reason) : ClassicValue.Empty,
        }.At(e);
    }

    private ClassicStep Action(XElement e)
    {
        var step = new ClassicStep { Type = "action", MessageName = Text(e, "SdkMessageName"), Table = Text(e, "SdkMessageEntityName") }.At(e);
        ReadStepArguments(ClassicXaml.Property(e, "Arguments"), step);
        return step;
    }

    private ClassicStep Custom(XElement e)
    {
        var qualified = (e.Attribute("AssemblyQualifiedName")?.Value ?? "").Split(',', StringSplitOptions.TrimEntries);
        var step = new ClassicStep
        {
            Type = "custom",
            ActivityName = qualified[0],
            AssemblyName = qualified.ElementAtOrDefault(1),
            AssemblyVersion = qualified.FirstOrDefault(p => p.StartsWith("Version=", StringComparison.Ordinal))?["Version=".Length..],
        }.At(e);
        Declare(e);
        ReadStepArguments(ClassicXaml.Property(e, "Arguments"), step);
        var inner = Steps(Body(e));
        if (inner.Count > 0) step.Children = inner;
        return step;
    }

    private void ReadStepArguments(XElement? arguments, ClassicStep step)
    {
        step.Inputs = [];
        step.Outputs = [];
        foreach (var argument in arguments?.Elements() ?? [])
        {
            if (ClassicXaml.Key(argument) is not { } name) continue;
            var type = ClassicXaml.TypeArguments(argument) is { } typeName ? ClassicProcessReader.ArgumentType(typeName) : null;
            var isOutput = argument.Name.LocalName is "OutArgument" or "InOutArgument";
            if (argument.Name.LocalName != "OutArgument") step.Inputs.Add(new ClassicStepArgument(name, type, Value(argument)));
            if (!isOutput) continue;
            step.Outputs.Add(new ClassicStepArgument(name, type, null));
            var variable = ClassicExpression.Inside(argument.Value);
            if (variable is null || !ClassicExpression.IsIdentifier(variable)) continue;
            variables[variable] = new ClassicValue { Kind = "output", Name = name, Source = step };
            // The designer loads a returned record under this key, so that later steps can read its columns.
            if (variable.EndsWith(OutputSuffix, StringComparison.Ordinal))
                records[$"{variable[..^OutputSuffix.Length]}_entity"] = new ClassicRecord { Kind = "step", Name = name, Source = step };
        }
    }

    /// <summary>
    /// Most assignments move a record or a value along. One that writes an argument of the action, or something Dyno
    /// does not recognize, is a step.
    /// </summary>
    private IEnumerable<ClassicStep> Assign(XElement e)
    {
        var to = ClassicExpression.Inside(Property(e, "To")?.Value) ?? "";
        var source = Property(e, "Value");
        if (ClassicExpression.TryEntityKey(to, out var key))
        {
            if (!to.EndsWith(".Id", StringComparison.Ordinal) && NewTable(source?.Value) is { } table)
            {
                // Columns set before the record is made anew belong to no step that saves them.
                var lost = pending.TryGetValue(key, out var old) && old.Columns.Count > 0 ? Unsaved(pending.Keys.Where(k => k != key).ToHashSet()).ToList() : [];
                pending[key] = new PendingRecord(e, table.Length == 0 ? null : table, []);
                return lost;
            }

            return [];
        }

        if (arguments.Contains(to))
            return [new ClassicStep { Type = "setArgument", ArgumentName = to, Value = Value(source) }.At(e)];
        if (!ClassicExpression.IsIdentifier(to) || !variables.ContainsKey(to))
            return [Unknown(e, "Dyno does not know what this step writes to.")];

        variables[to] = WaitTest(ClassicExpression.Inside(source?.Value)) is { } timeout ? timeout : Value(source);
        return [];
    }

    /// <summary>The table in <c>New Entity("table")</c>, empty when it names none, null for any other expression.</summary>
    private static string? NewTable(string? expression)
    {
        var text = ClassicExpression.Inside(expression);
        if (text is null || !text.StartsWith("New ", StringComparison.Ordinal)) return null;
        if (!ClassicExpression.TryCall(text[4..].Trim(), out var name, out var argument, out _) || name.Split('.')[^1] != "Entity") return null;
        return ClassicExpression.TryString(argument, out var table) ? table : "";
    }
}

internal static class ClassicStepNames
{
    /// <summary>Gives a step its place in the definition, and the id and description it has there.</summary>
    public static ClassicStep At(this ClassicStep step, XElement element, bool names = true, bool keepNames = false)
    {
        if (element is IXmlLineInfo info && info.HasLineInfo())
        {
            step.Line = info.LineNumber;
            step.Position = info.LinePosition;
        }

        if (!names || keepNames) return step;
        (step.DesignerId, step.Label) = ClassicXaml.Names(element);
        return step;
    }
}
