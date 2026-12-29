using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Dyno.Api.Tools.ClassicWorkflows;

/// <summary>Turns the activities of one definition into steps, in order. See <see cref="ClassicProcessReader"/>.</summary>
internal sealed partial class ClassicStepReader(IEnumerable<string> argumentNames)
{
    private const string TempSuffix = "#Temp";

    private readonly HashSet<string> arguments = new(argumentNames, StringComparer.OrdinalIgnoreCase);

    public List<ClassicStep> ReadRoot(IReadOnlyList<XElement> body) => body is [var workflow] && ClassicXaml.BuiltIn(workflow) == "Workflow"
        ? Scoped(workflow, () => Whole(Body(workflow)))
        : Whole(body);

    private List<ClassicStep> Whole(IEnumerable<XElement> body)
    {
        var steps = Steps(body);
        steps.AddRange(Unsaved(null, "The definition sets these columns, but no step saves them."));
        return steps;
    }

    private List<ClassicStep> Steps(IEnumerable<XElement> activities)
    {
        // Refuses what is left instead of ending the process, which a full stack would.
        RuntimeHelpers.EnsureSufficientExecutionStack();
        var steps = new List<ClassicStep>();
        foreach (var activity in activities)
        {
            try
            {
                var read = Read(activity).ToList();
                steps.AddRange(Owed());
                steps.AddRange(read);
            }
            catch (Exception e) when (e is InvalidOperationException or FormatException or ArgumentException or OverflowException or NullReferenceException)
            {
                // One activity Dyno trips over must not cost the reader the rest of the process.
                steps.AddRange(Unknown(activity, "This step has a shape Dyno does not know."));
            }
        }

        return steps;
    }

    private List<ClassicStep> Owed()
    {
        var steps = owed.ToList();
        owed.Clear();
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
                return RetrieveRecord(e);
            case "EvaluateExpression":
                Evaluate(e);
                return [];
            case "ConvertCrmXrmTypes":
                Write(Argument(e, "Result"), Value(Argument(e, "Value")), name);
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
                return [Condition(e)];
            case "UpdateEntity":
                return [Update(e)];
            case "CreateEntity":
                return [Create(e)];
            case "SendEmail" or "SendEmailFromTemplate":
                return [Email(e)];
            case "AssignEntity":
                return [OnRecord(e, new ClassicStep { Type = "assign", Owner = Required(e, "Owner") })];
            case "SetState":
                return [OnRecord(e, new ClassicStep { Type = "setState", State = Required(e, "State"), Status = Required(e, "Status") })];
            case "StartChildWorkflow":
                return [ChildWorkflow(e)];
            case "TerminateWorkflow":
                return [Stop(e)];
            case "InvokeSdkMessageActivity":
                return [Action(e)];
            case "Postpone":
                return [new ClassicStep { Type = "wait", Branches = [new ClassicBranch { Kind = "wait", Condition = Until(Value(Property(e, "PostponeUntil"))) }] }.At(e)];
            case null when ClassicXaml.IsActivityReference(e) && IsCustom(ClassicXaml.TypeName(e)):
                return Custom(e);
            default:
                return Unknown(e, null);
        }
    }

    private static bool IsCustom(string type) =>
        type.Contains('.') && !type.StartsWith("System.", StringComparison.Ordinal);

    // ── Containers ───────────────────────────────────────────────────────

    /// <summary>
    /// A sequence or composite. The designer wraps each step in one, with the step's id and description on the
    /// wrapper, so a wrapper around one step is that step.
    /// </summary>
    private List<ClassicStep> Container(XElement e) => Scoped(e, () =>
    {
        var (id, label) = ClassicXaml.Names(e);
        var start = id is null ? null : state.Copy();
        var inner = Steps(Body(e));
        // Without a step of its own, what is set here can still be saved by a step after it.
        if (id is not null) inner.AddRange(Unsaved(start, "This step sets these columns, but does not save them."));

        if (IsStage(e, id)) return [new ClassicStep { Type = "stage", Children = inner }.At(e)];
        if (inner.Count == 1 && (id is null || inner[0].DesignerId is null || id == inner[0].DesignerId)
            // Two different names, and none of them is the step's id: the outer one names a group.
            && !(id is null && label is not null && inner[0].Label is not null && inner[0].Label != label))
        {
            var step = inner[0];
            step.DesignerId ??= id;
            // The description on the step itself is the author's.
            step.Label ??= label;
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
    });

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

    /// <summary>
    /// An activity Dyno cannot read, with every step below it. How it runs them is not known, so each starts from what is
    /// certain whatever the others do.
    /// </summary>
    private List<ClassicStep> Unknown(XElement e, string? reason)
    {
        Distrust(e);
        var earlier = Owed();
        var step = new ClassicStep { Type = "unknown", TypeName = ClassicXaml.TypeName(e), Reason = reason }.At(e);
        step.Children = Inside(e);
        return [.. earlier, step];
    }

    private List<ClassicStep> Inside(XElement e) => Scoped(e, () => Body(e).SelectMany(a => Fork(() => Steps([a]))).ToList());

    // ── Conditions and waits ─────────────────────────────────────────────

    /// <summary>A condition or a wait: a sequence of tests and branches, or one branch on its own.</summary>
    private ClassicStep Condition(XElement e) => Scoped(e, () =>
    {
        var alone = ClassicXaml.BuiltIn(e) == "ConditionBranch";
        var argument = alone ? null : Argument(e, "Wait");
        var given = argument is null || ClassicXaml.IsNull(argument) ? null : Value(argument);
        var wait = given is { Kind: "literal" } && string.Equals(given.Text, "true", StringComparison.OrdinalIgnoreCase);
        var known = given is null || wait || (given.Kind == "literal" && string.Equals(given.Text, "false", StringComparison.OrdinalIgnoreCase));
        var other = new List<ClassicStep>();
        var branches = Branches(alone ? [e] : Body(e), wait, other);
        return new ClassicStep
        {
            Type = wait ? "wait" : "condition",
            Branches = branches,
            Children = other.Count == 0 ? null : other,
            Unread = known ? null : [new ClassicUnread("wait", argument!.Value.Trim())],
        }.At(e);
    });

    /// <summary>
    /// Reads branches and the tests between them. Only one branch runs, so each starts from what was known before the
    /// first one; anything else found between them goes to <paramref name="other"/>.
    /// </summary>
    private List<ClassicBranch> Branches(IEnumerable<XElement> activities, bool wait, List<ClassicStep> other)
    {
        var branches = new List<ClassicBranch>();
        var exits = new List<State>();
        var oneRuns = false;
        foreach (var activity in activities)
        {
            if (ClassicXaml.BuiltIn(activity) != "ConditionBranch")
            {
                other.AddRange(Steps([activity]));
                continue;
            }

            Scoped(activity, () =>
            {
                var properties = ClassicXaml.Property(activity, "Properties");
                var condition = ConditionOf(Argument(activity, "Condition"));
                oneRuns |= condition.Kind == "always";
                branches.Add(new ClassicBranch
                {
                    Kind = wait ? "wait" : condition.Kind == "always" && branches.Count > 0 ? "else" : branches.Count == 0 ? "if" : "elseIf",
                    Label = BranchLabel(activity, properties),
                    Condition = condition,
                    Steps = Fork(() => BranchSteps(activity, ClassicXaml.Keyed(properties, "Then")), exits),
                });

                if (ClassicXaml.Keyed(properties, "Else") is { } otherwise && !ClassicXaml.IsNull(otherwise) && !RepeatsTimeout(otherwise, condition))
                {
                    oneRuns = true;
                    branches.Add(new ClassicBranch
                    {
                        Kind = "else",
                        Condition = ClassicCondition.Always,
                        Steps = Fork(() => BranchSteps(activity, otherwise), exits),
                    });
                }

                foreach (var extra in properties?.Elements().Where(p => ClassicXaml.Key(p) is not ("Then" or "Else")) ?? [])
                    other.AddRange(Steps(ClassicXaml.IsActivity(extra) ? [extra] : ClassicXaml.ActivitiesBelow(extra)));
                return true;
            });
        }

        if (!oneRuns) exits.Add(state);
        if (exits.Count > 0) Join(exits);
        return branches;
    }

    /// <summary>
    /// Whether a branch's Else only waits for the time its condition already names, as the designer writes a timeout.
    /// Any other Postpone says something the condition does not, so it is shown.
    /// </summary>
    private bool RepeatsTimeout(XElement otherwise, ClassicCondition condition)
    {
        if (ClassicXaml.BuiltIn(otherwise) != "Postpone") return false;
        if (Given(otherwise, "PostponeUntil") is not { } time) return true;
        var until = Until(Value(time));
        return until.Kind != "unknown" && until.Kind == condition.Kind && Same(until.Values![0], condition.Values![0]);
    }

    /// <summary>The branch's own composite is not a step; any other activity in its place is.</summary>
    private List<ClassicStep> BranchSteps(XElement branch, XElement? body)
    {
        if (body is null || ClassicXaml.IsNull(body)) return [];
        var (id, _) = ClassicXaml.Names(body);
        var own = ClassicXaml.BuiltIn(body) is "Composite" or "Sequence" && (id is null || id == ClassicXaml.Names(branch).Id);
        return own ? Scoped(body, () => Steps(Body(body))) : Steps(ClassicXaml.IsActivity(body) ? [body] : ClassicXaml.ActivitiesBelow(body));
    }

    private static string? BranchLabel(XElement branch, XElement? properties)
    {
        var description = ClassicXaml.Keyed(properties, "Description");
        if (description is not null && !ClassicXaml.IsNull(description) && description.Value.Trim() is { Length: > 0 } text) return text;
        return ClassicXaml.Names(branch).Label;
    }

    private List<ClassicStep> If(XElement e)
    {
        // The designer writes an If to load the record a custom step returned. It holds no step.
        if (LoadsReturned(e) is { } retrieve) return RetrieveRecord(retrieve);
        var condition = ConditionOf(Property(e, "Condition"));
        var exits = new List<State>();
        var then = Fork(() => Steps(ClassicXaml.Property(e, "Then") is { } first ? ClassicXaml.ActivitiesBelow(first) : []), exits);
        var otherwise = Fork(() => Steps(ClassicXaml.Property(e, "Else") is { } second ? ClassicXaml.ActivitiesBelow(second) : []), exits);
        Join(exits);
        // Without a step in it, all it can do is change a value, and that value is unknown from here on.
        if (then.Count == 0 && otherwise.Count == 0) return [];
        var step = new ClassicStep { Type = "condition", Branches = [new ClassicBranch { Kind = "if", Condition = condition, Steps = then }] };
        if (otherwise.Count > 0) step.Branches.Add(new ClassicBranch { Kind = "else", Condition = ClassicCondition.Always, Steps = otherwise });
        return [step.At(e)];
    }

    /// <summary>
    /// The RetrieveEntity in <c>If IsNothing(x) Then record = New Entity() Else retrieve record x</c>, or null for any
    /// other If. Without x the record is empty, and so are its columns, which is what they read as.
    /// </summary>
    private XElement? LoadsReturned(XElement e)
    {
        if (ClassicExpression.Inside(e.Attribute("Condition")?.Value) is not { } test || !ClassicExpression.TryCall(test, out var name, out var tested, out var rest)
            || rest.Length > 0 || name.Split('.')[^1] != "IsNothing" || !ClassicExpression.IsIdentifier(tested)) return null;
        if (ClassicXaml.Property(e, "Then")?.Elements().ToList() is not [var made] || ClassicXaml.BuiltIn(made) != "Assign") return null;
        if (ClassicXaml.Property(e, "Else")?.Elements().ToList() is not [var retrieve] || ClassicXaml.BuiltIn(retrieve) != "RetrieveEntity") return null;
        return ClassicExpression.TryRecord(ExpressionOf(Property(made, "To")), out var to, out var isId) && !isId
            && NewRecord(ExpressionOf(Property(made, "Value")), made) is not null
            && RecordName(Property(retrieve, "Entity")) == to
            && Computed(tested) is { Kind: not "unknown" } id && Same(id, Value(Property(retrieve, "EntityId")))
            ? retrieve
            : null;
    }

    // ── Steps ────────────────────────────────────────────────────────────

    private ClassicStep OnRecord(XElement e, ClassicStep step)
    {
        step.Record = RecordOf(e);
        step.Table = Text(e, "EntityName") ?? step.Record.Table;
        return step.At(e);
    }

    /// <summary>The record a step works on. Entity and EntityId can both name it, and then have to agree.</summary>
    private ClassicRecord RecordOf(XElement e)
    {
        var record = Given(e, "Entity") is { } entity ? Record(entity) : null;
        var id = Given(e, "EntityId") is { } from ? IdentityOf(from) : null;
        if (record is null || id is null) return record ?? id ?? ClassicRecord.Unknown(null);
        return Same(record, id) ? record : ClassicRecord.Unknown($"{ExpressionOf(Given(e, "Entity"))} or {ExpressionOf(Given(e, "EntityId"))}");
    }

    /// <summary>A step that saves everything set on its record so far.</summary>
    private ClassicStep Save(XElement e, string type)
    {
        var step = new ClassicStep { Type = type }.At(e);
        var name = RecordName(Given(e, "Entity"));
        var held = name is null ? null : Look(name);
        step.Record = held is null ? ClassicRecord.Unknown(null) : held.Identity;
        step.Table = Text(e, "EntityName") ?? held?.Table;
        step.Columns = held?.Columns.ToList() ?? [];
        // A record that came from elsewhere holds columns the definition does not show. An email like that is sent as it is.
        if (held is null || held.Unread is not null || (held.Loaded && step.Columns.Count == 0 && type != "sendEmail"))
            step.Unread = [new ClassicUnread("columns", held?.Unread ?? name)];
        if (name is not null) Change(name, h => h with { Unsaved = [] });
        return step;
    }

    private ClassicStep Update(XElement e)
    {
        var step = Save(e, "update");
        step.Record ??= ClassicRecord.Unknown("The definition does not say which record this is.");
        return step;
    }

    private ClassicStep Create(XElement e)
    {
        var step = Save(e, "create");
        step.Record = null;
        MadeBy(step, e);
        return step;
    }

    private ClassicStep Email(XElement e)
    {
        // An email without an id is made by this step. Any other exists already.
        var step = Save(e, "sendEmail");
        step.Table = "email";
        if (step.Record is null) MadeBy(step, e);
        else if (Given(e, "EntityId") is not null) step.Record = RecordOf(e);
        if (ClassicXaml.BuiltIn(e) != "SendEmailFromTemplate") return step;
        step.Template = Id(e, "TemplateId") is { } id ? new ClassicReference { Id = id } : null;
        if (step.Template is null) (step.Unread ??= []).Add(new ClassicUnread("template", ExpressionOf(Property(e, "TemplateId"))));
        step.Record = Given(e, "RegardingId") is { } regarding ? IdentityOf(regarding) : ClassicRecord.Unknown("RegardingId");
        return step;
    }

    /// <summary>From here on, the record is the one this step made.</summary>
    private void MadeBy(ClassicStep step, XElement e)
    {
        if (RecordName(Given(e, "Entity")) is { } name) Change(name, h => h with { Identity = new ClassicRecord { Kind = "step", Table = step.Table, Source = step } });
        Write(Given(e, "EntityId"), ClassicValue.Unknown("The id of the new record"), step.Type);
    }

    private ClassicStep ChildWorkflow(XElement e)
    {
        var step = OnRecord(e, new ClassicStep { Type = "childWorkflow" });
        step.ChildWorkflow = Id(e, "WorkflowId") is { } id ? new ClassicReference { Id = id } : null;
        // Most have none, which the designer writes as an empty dictionary.
        if (Given(e, "InputParameters") is { } parameters && Value(parameters) is { Kind: not "empty" } value)
            step.Inputs = [new ClassicStepArgument("InputParameters", null, value)];
        return step;
    }

    /// <summary>A property that holds a fixed id, or null when it holds anything else.</summary>
    private string? Id(XElement e, string name) => Text(e, name) is { } text && Guid.TryParse(text, out _) ? text : null;

    [GeneratedRegex(@"^New\s+(?:Microsoft\.Xrm\.Sdk\.)?InvalidPluginExecutionException\s*\(\s*(?:Microsoft\.Xrm\.Sdk\.)?OperationStatus\.(Succeeded|Canceled)\s*\)$")]
    private static partial Regex StopPattern();

    private ClassicStep Stop(XElement e) => new ClassicStep
    {
        Type = "stop",
        StopStatus = StopPattern().Match(ExpressionOf(Property(e, "Exception")) ?? "") is { Success: true } match ? match.Groups[1].Value.ToLowerInvariant() : null,
        Message = Given(e, "Reason") is { } reason ? Value(reason) : ClassicValue.Empty,
    }.At(e);

    private ClassicStep Action(XElement e)
    {
        var step = new ClassicStep { Type = "action", MessageName = Text(e, "SdkMessageName"), Table = Text(e, "SdkMessageEntityName") }.At(e);
        ReadStepArguments(ClassicXaml.Property(e, "Arguments"), step);
        return step;
    }

    private List<ClassicStep> Custom(XElement e)
    {
        var qualified = (e.Attribute("AssemblyQualifiedName")?.Value ?? "").Split(',', StringSplitOptions.TrimEntries);
        var step = new ClassicStep
        {
            Type = "custom",
            ActivityName = qualified[0],
            AssemblyName = qualified.ElementAtOrDefault(1),
            AssemblyVersion = qualified.FirstOrDefault(p => p.StartsWith("Version=", StringComparison.Ordinal))?["Version=".Length..],
        }.At(e);
        ReadStepArguments(ClassicXaml.Property(e, "Arguments"), step);
        if (ClassicXaml.Property(e, "Properties") is { } properties) Distrust(properties);
        var earlier = Owed();
        if (Inside(e) is { Count: > 0 } inner) step.Children = inner;
        return [.. earlier, step];
    }

    private void ReadStepArguments(XElement? arguments, ClassicStep step)
    {
        step.Inputs = [];
        step.Outputs = [];
        var by = step.ActivityName ?? step.MessageName ?? step.Type;
        var given = arguments?.Elements().ToList() ?? [];
        foreach (var argument in given.Where(a => a.Name.LocalName != "OutArgument"))
        {
            if (ClassicXaml.Key(argument) is { } name) step.Inputs.Add(new ClassicStepArgument(name, TypeOf(argument), Value(argument)));
            else (step.Unread ??= []).Add(new ClassicUnread("argument", Source(argument)));
            // Whoever gets a record itself, and not only its id, can change it.
            if (ExpressionOf(argument) is { } expression) Distrust(expression, writes: false, by);
        }

        foreach (var argument in given.Where(a => a.Name.LocalName is "OutArgument" or "InOutArgument"))
        {
            var name = ClassicXaml.Key(argument);
            if (name is not null) step.Outputs.Add(new ClassicStepArgument(name, TypeOf(argument), null));
            else if (argument.Name.LocalName == "OutArgument") (step.Unread ??= []).Add(new ClassicUnread("argument", Source(argument)));
            Write(argument, name is null ? ClassicValue.Unknown(Source(argument)) : new ClassicValue { Kind = "output", Name = name, Source = step }, by);
        }

        static string? TypeOf(XElement argument) => ClassicXaml.TypeArguments(argument) is { } type ? ClassicProcessReader.ArgumentType(type) : null;
    }

    /// <summary>
    /// Most assignments move a record or a value along. One that writes an argument of the action, or something Dyno
    /// does not recognize, is a step.
    /// </summary>
    private List<ClassicStep> Assign(XElement e)
    {
        var target = Property(e, "To");
        var to = ExpressionOf(target) ?? "";
        var source = Property(e, "Value");
        if (ClassicExpression.TryRecord(to, out var name, out var isId))
        {
            if (isId)
            {
                Change(name, h => h with { Identity = source is null ? ClassicRecord.Unknown(name) : IdentityOf(source) });
                return [];
            }

            if (NewRecord(ExpressionOf(source), e) is { } made) return Bind(name, made);
            if (ClassicExpression.TryRecord(ExpressionOf(source), out var other, out var otherId) && !otherId)
            {
                // Both names now stand for the same object.
                var id = RecordId(other);
                var lost = state.Names.GetValueOrDefault(name) == id ? [] : Replaced(name, ReplacedReason);
                state.Names[name] = id;
                return lost;
            }

            Forget(name, "an assignment");
            return [];
        }

        if (arguments.Contains(to) && !state.Variables.ContainsKey(to))
            return [new ClassicStep { Type = "setArgument", ArgumentName = to, Value = Value(source) }.At(e)];
        if (!ClassicExpression.IsIdentifier(to) || !state.Variables.ContainsKey(to))
            return Unknown(e, "Dyno does not know what this step writes to.");

        state.Variables[to] = WaitTest(ExpressionOf(source)) is { } timeout ? timeout : Value(source);
        return [];
    }

    /// <summary>The record <c>New Entity("table")</c> or <c>New Entity()</c> makes, or null for any other expression.</summary>
    private static Held? NewRecord(string? expression, XElement e)
    {
        if (expression is null || !expression.StartsWith("New ", StringComparison.Ordinal)
            || !ClassicExpression.TryCall(expression[4..].Trim(), out var name, out var argument, out var rest) || rest.Length > 0
            || name is not ("Entity" or "Microsoft.Xrm.Sdk.Entity")) return null;
        if (argument.Length == 0) return new Held { SetAt = e };
        return ClassicExpression.TryString(argument, out var table) ? new Held { SetAt = e, Table = table } : null;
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
