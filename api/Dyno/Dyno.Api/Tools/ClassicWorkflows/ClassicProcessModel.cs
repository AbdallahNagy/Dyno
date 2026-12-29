using System.Text.Json.Serialization;

namespace Dyno.Api.Tools.ClassicWorkflows;

/// <summary>
/// A value in a step, typed so the renderer can add labels. A value Dyno cannot read is <c>unknown</c> with its source
/// text; it never hides the step it belongs to.
/// </summary>
public sealed class ClassicValue
{
    public required string Kind { get; init; }

    /// <summary>For a literal: text, boolean, choice, integer, decimal, float, money, date or guid.</summary>
    public string? Type { get; init; }

    /// <summary>A literal's text, or the source of an unknown value.</summary>
    public string? Text { get; init; }

    public string? Table { get; init; }

    public string? Id { get; init; }

    /// <summary>The stored name of a lookup, the name of an argument, or the name of a step's output.</summary>
    public string? Name { get; init; }

    public string? Column { get; init; }

    /// <summary>The record a column is read from.</summary>
    public ClassicRecord? Record { get; init; }

    /// <summary>For an operation: the operator as the definition names it, such as Add.</summary>
    public string? Operator { get; init; }

    public IReadOnlyList<ClassicValue>? Items { get; init; }

    public ClassicDuration? Duration { get; init; }

    /// <summary>The number of the step whose output this is.</summary>
    public int? Step => Source?.Number;

    [JsonIgnore]
    public ClassicStep? Source { get; init; }

    /// <summary>Whether this stands for a variable that was declared and not given a value.</summary>
    [JsonIgnore]
    public bool IsUnset { get; private init; }

    /// <summary>How many values this one holds, itself included. Shared parts count each time they are written out.</summary>
    [JsonIgnore]
    public long Size { get; private init; } = 1;

    [JsonIgnore]
    public int Depth { get; private init; } = 1;

    // A definition can reuse one variable many times over, so what it expands to is limited.
    private const int MaxSize = 5_000;
    private const int MaxDepth = 60;

    public static readonly ClassicValue Empty = new() { Kind = "empty" };
    public static readonly ClassicValue Now = new() { Kind = "now" };

    public static ClassicValue Literal(string type, string text) => new() { Kind = "literal", Type = type, Text = text };

    public static ClassicValue Argument(string name) => new() { Kind = "argument", Name = name };

    public static ClassicValue Unknown(string? source) => new() { Kind = "unknown", Text = Shorten(source) };

    /// <summary>The value of a declared variable nobody wrote, of a type that is not simply empty then: a number would be 0.</summary>
    public static ClassicValue Unset(string name) => new() { Kind = "unknown", Text = $"{name} (never given a value)", IsUnset = true };

    /// <summary>A value made of others: firstOf, join, list or operation.</summary>
    public static ClassicValue Of(string kind, IReadOnlyList<ClassicValue> items, string? op = null)
    {
        var size = 1 + items.Sum(i => i.Size);
        var depth = 1 + (items.Count == 0 ? 0 : items.Max(i => i.Depth));
        return size > MaxSize || depth > MaxDepth
            ? Unknown("This value has too many parts.")
            : new ClassicValue { Kind = kind, Operator = op, Items = items, Size = size, Depth = depth };
    }

    private static string? Shorten(string? source) =>
        source is { Length: > 500 } ? source[..500] + "…" : source;
}

public sealed record ClassicDuration(int Years, int Months, int Days, int Hours, int Minutes);

/// <summary>Which record a step or a value works on.</summary>
public sealed class ClassicRecord
{
    /// <summary>primary, related (through a lookup on the primary record), step, argument or unknown.</summary>
    public required string Kind { get; init; }

    public string? Table { get; init; }

    /// <summary>The lookup column a related record is reached through.</summary>
    public string? Via { get; init; }

    /// <summary>The output or argument that holds the record.</summary>
    public string? Name { get; init; }

    /// <summary>The source of a record Dyno cannot name.</summary>
    public string? Text { get; init; }

    public int? Step => Source?.Number;

    [JsonIgnore]
    public ClassicStep? Source { get; init; }

    public static ClassicRecord Unknown(string? source) => new() { Kind = "unknown", Text = source };
}

/// <summary>What a branch waits for or tests: test, and, or, always, after (a duration), until (a date) or unknown.</summary>
public sealed class ClassicCondition
{
    public required string Kind { get; init; }

    public ClassicValue? Left { get; init; }

    /// <summary>The operator as the definition names it, such as LessThan.</summary>
    public string? Operator { get; init; }

    /// <summary>What a test compares with, or the duration or date of a timeout.</summary>
    public IReadOnlyList<ClassicValue>? Values { get; init; }

    public IReadOnlyList<ClassicCondition>? Items { get; init; }

    public string? Text { get; init; }

    [JsonIgnore]
    public long Size { get; private init; } = 1;

    [JsonIgnore]
    public int Depth { get; private init; } = 1;

    public static readonly ClassicCondition Always = new() { Kind = "always" };

    public static ClassicCondition Unknown(string? source) => new() { Kind = "unknown", Text = source };

    public static ClassicCondition Test(ClassicValue left, string op, IReadOnlyList<ClassicValue> values) =>
        new() { Kind = "test", Left = left, Operator = op, Values = values, Size = 1 + left.Size + values.Sum(v => v.Size) };

    public static ClassicCondition Timeout(string kind, ClassicValue value) => new() { Kind = kind, Values = [value], Size = 1 + value.Size };

    public static ClassicCondition Group(string kind, IReadOnlyList<ClassicCondition> items)
    {
        var size = 1 + items.Sum(i => i.Size);
        var depth = 1 + items.Max(i => i.Depth);
        return size > 5_000 || depth > 60
            ? Unknown("This condition has too many parts.")
            : new ClassicCondition { Kind = kind, Items = items, Size = size, Depth = depth };
    }
}

public sealed class ClassicBranch
{
    /// <summary>if, elseIf, else or wait.</summary>
    public required string Kind { get; init; }

    public string? Label { get; init; }

    public ClassicCondition? Condition { get; init; }

    public List<ClassicStep> Steps { get; init; } = [];
}

public sealed record ClassicColumnValue(string Column, ClassicValue Value);

public sealed record ClassicStepArgument(string Name, string? Type, ClassicValue? Value);

/// <summary>
/// Something about a step Dyno could not read that has no value to mark: <c>columns</c> (it may set others too),
/// <c>template</c>, <c>argument</c> or <c>wait</c> (whether it waits or only checks).
/// </summary>
public sealed record ClassicUnread(string Part, string? Text);

/// <summary>A child workflow or an email template that a step names by id.</summary>
public sealed class ClassicReference
{
    public required string Id { get; set; }

    public string? Name { get; set; }

    /// <summary>False when the environment has no such row, null when it could not be checked.</summary>
    public bool? Found { get; set; }

    public bool? IsSelf { get; set; }
}

public sealed class ClassicStep
{
    /// <summary>Reading order through the whole process. A stage and a named group have none.</summary>
    public int? Number { get; set; }

    /// <summary>
    /// update, create, sendEmail, assign, setState, condition, wait, stage, group, childWorkflow, action, custom, stop,
    /// setArgument or unknown.
    /// </summary>
    public required string Type { get; init; }

    /// <summary>The id the designer gave the step, such as UpdateStep3.</summary>
    public string? DesignerId { get; set; }

    /// <summary>The description its author wrote.</summary>
    public string? Label { get; set; }

    public int? Line { get; set; }

    /// <summary>The position on that line, from 1. Dataverse returns most definitions as one line.</summary>
    public int? Position { get; set; }

    public string? Table { get; set; }

    public ClassicRecord? Record { get; set; }

    public List<ClassicColumnValue>? Columns { get; set; }

    public ClassicValue? Owner { get; set; }

    public ClassicValue? State { get; set; }

    public ClassicValue? Status { get; set; }

    public ClassicReference? Template { get; set; }

    public ClassicReference? ChildWorkflow { get; set; }

    public string? ActivityName { get; set; }

    public string? AssemblyName { get; set; }

    public string? AssemblyVersion { get; set; }

    public string? MessageName { get; set; }

    public List<ClassicStepArgument>? Inputs { get; set; }

    public List<ClassicStepArgument>? Outputs { get; set; }

    /// <summary>succeeded or canceled. Null when a stop step ends some other way.</summary>
    public string? StopStatus { get; set; }

    public ClassicValue? Message { get; set; }

    public string? ArgumentName { get; set; }

    public ClassicValue? Value { get; set; }

    public List<ClassicBranch>? Branches { get; set; }

    /// <summary>Steps inside a stage, a group, or a step Dyno cannot read.</summary>
    public List<ClassicStep>? Children { get; set; }

    public List<ClassicUnread>? Unread { get; set; }

    /// <summary>For an unknown step: the type name the definition gives it.</summary>
    public string? TypeName { get; set; }

    public string? Reason { get; set; }
}

/// <summary>An argument an action declares.</summary>
public sealed record ClassicArgument(
    string Name,
    string Direction,
    string Type,
    string? Table,
    bool Required,
    string? Description,
    bool IsTarget);

public sealed class ClassicProcessReading
{
    public List<ClassicStep> Steps { get; } = [];

    public List<ClassicArgument> Arguments { get; } = [];

    /// <summary>Why no step could be read at all, for example invalid XML.</summary>
    public string? Problem { get; set; }

    /// <summary>Every step in reading order, nested ones included.</summary>
    public IEnumerable<ClassicStep> AllSteps() => Walk(Steps);

    internal static IEnumerable<ClassicStep> Walk(IEnumerable<ClassicStep> steps)
    {
        // Not recursive, so that a deeply nested definition cannot use up the stack.
        var stack = new Stack<ClassicStep>(steps.Reverse());
        while (stack.TryPop(out var step))
        {
            yield return step;
            var inner = (step.Branches ?? []).SelectMany(b => b.Steps).Concat(step.Children ?? []);
            foreach (var child in inner.Reverse()) stack.Push(child);
        }
    }
}
