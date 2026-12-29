using System.Collections.Immutable;
using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace Dyno.Api.Tools.ClassicWorkflows;

/// <summary>
/// What the reader knows while it follows the activities: the value of each variable, and what each record object
/// holds. The rule for all of it: a branch works on a copy, and whatever is not certain afterwards becomes unknown.
/// </summary>
internal sealed partial class ClassicStepReader
{
    private const string InputRecords = "InputEntities";

    /// <summary>A record object: whose record it is, and the columns the definition put in it.</summary>
    private sealed record Held
    {
        /// <summary>Null for a new record that has no id yet.</summary>
        public ClassicRecord? Identity { get; init; }

        public string? Table { get; init; }

        /// <summary>Everything set so far. A save writes all of it, also what an earlier save already wrote.</summary>
        public ImmutableList<ClassicColumnValue> Columns { get; init; } = [];

        /// <summary>The columns no step has saved or shown yet.</summary>
        public ImmutableList<ClassicColumnValue> Unsaved { get; init; } = [];

        public XElement? SetAt { get; init; }

        /// <summary>Why it may hold columns Dyno does not know of, or null.</summary>
        public string? Unread { get; init; }

        /// <summary>Whether it came with columns of its own, unlike one the definition made with New Entity.</summary>
        public bool Loaded { get; init; }

        /// <summary>Whether the definition never gave it anything on this path.</summary>
        public bool Unseen { get; init; }
    }

    private sealed class State
    {
        /// <summary>A <see cref="ClassicValue"/> or a <see cref="ClassicCondition"/>. Visual Basic ignores case in names.</summary>
        public Dictionary<string, object> Variables { get; private init; } = new(StringComparer.OrdinalIgnoreCase);

        /// <summary>The object each name in InputEntities, CreatedEntities and UpdatedEntities stands for. Two names can share one.</summary>
        public Dictionary<string, int> Names { get; private init; } = new(StringComparer.Ordinal);

        public Dictionary<int, Held> Records { get; private init; } = [];

        /// <summary>Whether an activity Dyno cannot read was given all records at once.</summary>
        public bool RecordsLost { get; set; }

        public State Copy() => new()
        {
            Variables = new Dictionary<string, object>(Variables, StringComparer.OrdinalIgnoreCase),
            Names = new Dictionary<string, int>(Names, StringComparer.Ordinal),
            Records = new Dictionary<int, Held>(Records),
            RecordsLost = RecordsLost,
        };
    }

    private State state = new();

    /// <summary>The value each variable was declared with. A variable that still holds that very object was never written.</summary>
    private readonly Dictionary<string, ClassicValue> declared = new(StringComparer.OrdinalIgnoreCase);

    private int lastRecord;

    /// <summary>Steps for columns that an unread activity may change. They come before the step of that activity.</summary>
    private readonly List<ClassicStep> owed = [];

    private const string ReplacedReason = "These columns are set here, but the record is replaced before a step saves them.";

    // ── Scopes and branches ──────────────────────────────────────────────

    /// <summary>
    /// Reads something that declares variables. They end with it, so a variable of the same name outside keeps its value.
    /// </summary>
    private T Scoped<T>(XElement e, Func<T> read)
    {
        var outer = new Dictionary<string, (object? Value, ClassicValue? Declared)>(StringComparer.OrdinalIgnoreCase);
        foreach (var variable in ClassicXaml.Variables(e))
        {
            if (variable.Attribute("Name")?.Value is not { Length: > 0 } name) continue;
            outer.TryAdd(name, (state.Variables.GetValueOrDefault(name), declared.GetValueOrDefault(name)));
            state.Variables[name] = declared[name] = Default(variable, name);
        }

        var result = read();
        foreach (var (name, (value, first)) in outer)
        {
            if (value is null) state.Variables.Remove(name);
            else state.Variables[name] = value;
            if (first is null) declared.Remove(name);
            else declared[name] = first;
        }

        return result;
    }

    /// <summary>Reads one branch on a copy of the state, and adds what it leaves behind to <paramref name="exits"/>.</summary>
    private List<ClassicStep> Fork(Func<List<ClassicStep>> read, List<State>? exits = null)
    {
        var start = state;
        state = start.Copy();
        try
        {
            var steps = read();
            steps.AddRange(Unsaved(start, "These columns are set here, and no step in this branch saves them."));
            exits?.Add(state);
            return steps;
        }
        finally
        {
            state = start;
        }
    }

    /// <summary>Continues after branches of which one ran. Only what all of them agree on is still known.</summary>
    private void Join(List<State> exits)
    {
        var joined = exits[0].Copy();
        joined.RecordsLost = exits.Any(e => e.RecordsLost);
        foreach (var name in exits.SelectMany(e => e.Variables.Keys).Distinct(StringComparer.OrdinalIgnoreCase).ToList())
        {
            var values = exits.Select(e => e.Variables.GetValueOrDefault(name)).ToList();
            if (values.Skip(1).All(v => Same(values[0], v))) continue;
            // The output of a step names that step, whether or not it ran. Nothing else set in a branch is certain.
            // The designer declares some outputs with a first value, such as False. That is not a value a path gave it.
            var first = declared.GetValueOrDefault(name);
            var given = values.Where(v => v is not (null or ClassicValue { Kind: "empty" }) && !ReferenceEquals(v, first)).ToList();
            joined.Variables[name] = given is [ClassicValue { Kind: "output" }, ..] && given.All(v => Same(given[0], v))
                ? given[0]!
                : ClassicValue.Unknown($"{name} (set only in a branch)");
        }

        // Names that stood for one object on every path still do.
        var objects = new Dictionary<string, int>(StringComparer.Ordinal);
        joined.Names.Clear();
        joined.Records.Clear();
        foreach (var name in exits.SelectMany(e => e.Names.Keys).Distinct(StringComparer.Ordinal).ToList())
        {
            var ids = exits.Select(e => e.Names.GetValueOrDefault(name, 0)).ToList();
            var key = ids.Contains(0) ? name : string.Join(',', ids);
            if (!objects.TryGetValue(key, out var id))
            {
                objects[key] = id = ids.All(i => i == ids[0]) ? ids[0] : ++lastRecord;
                joined.Records[id] = Joined(name, exits.Select((e, i) => ids[i] == 0 ? Unseen(name, e.RecordsLost) : e.Records[ids[i]]).ToList());
            }

            joined.Names[name] = id;
        }

        state = joined;
    }

    private static Held Joined(string name, List<Held> paths)
    {
        if (paths.All(p => ReferenceEquals(p, paths[0]))) return paths[0];
        var seen = paths.Where(p => !p.Unseen).ToList();
        // As with outputs: a record a step made is named by that step.
        var identities = seen.Count > 0 && seen.All(p => p.Identity?.Kind == "step") ? seen : paths;
        return new Held
        {
            Identity = identities.All(p => Same(p.Identity, identities[0].Identity)) ? identities[0].Identity : ClassicRecord.Unknown($"{name} (set only in a branch)"),
            Table = paths.All(p => p.Table == paths[0].Table) ? paths[0].Table : null,
            Columns = paths.SelectMany(p => p.Columns).Select(c => c.Column).Distinct(StringComparer.OrdinalIgnoreCase).Select(column =>
            {
                var values = paths.Select(p => p.Columns.Find(c => string.Equals(c.Column, column, StringComparison.OrdinalIgnoreCase))?.Value).ToList();
                return new ClassicColumnValue(column, values.All(v => v is not null && Same(values[0], v)) ? values[0]! : ClassicValue.Unknown($"{column} (set only in a branch)"));
            }).ToImmutableList(),
            Unsaved = paths[0].Unsaved.RemoveAll(c => !paths.All(p => p.Unsaved.Contains(c))),
            SetAt = paths.Select(p => p.SetAt).FirstOrDefault(s => s is not null),
            Unread = paths.Select(p => p.Unread).FirstOrDefault(u => u is not null),
            Loaded = paths.Any(p => p.Loaded),
            Unseen = paths.All(p => p.Unseen),
        };
    }

    // ── What an activity Dyno cannot read may have changed ───────────────

    [GeneratedRegex("""\b(InputEntities|CreatedEntities|UpdatedEntities)\s*\(\s*"((?:[^"]|"")*)"\s*\)(\s*\.\s*Id\b)?""", RegexOptions.IgnoreCase)]
    private static partial Regex RecordPattern();

    [GeneratedRegex("\"(?:[^\"]|\"\")*\"")]
    private static partial Regex QuotedPattern();

    [GeneratedRegex(@"(?<![\p{L}\p{N}_.])[\p{L}_][\p{L}\p{N}_]*")]
    private static partial Regex NamePattern();

    /// <summary>
    /// The attributes through which an activity Dyno reads writes a variable or a record, and those through which it
    /// changes the columns of one. All its other attributes only read. Any attribute of any other activity may write.
    /// </summary>
    private static readonly Dictionary<string, (string[] Writes, string[] Changes)> Effects = new(StringComparer.Ordinal)
    {
        ["Assign"] = (["To"], []),
        ["GetEntityProperty"] = (["Value"], []),
        ["SetEntityProperty"] = ([], ["Entity"]),
        ["RetrieveEntity"] = (["Entity"], []),
        ["CreateEntity"] = (["Entity", "EntityId"], []),
        ["SendEmail"] = (["Entity", "EntityId"], []),
        ["SendEmailFromTemplate"] = (["Entity", "EntityId"], []),
        ["UpdateEntity"] = ([], []),
        ["AssignEntity"] = ([], []),
        ["SetState"] = ([], []),
        ["StartChildWorkflow"] = ([], []),
        ["TerminateWorkflow"] = ([], []),
        ["InvokeSdkMessageActivity"] = ([], []),
        ["Postpone"] = ([], []),
        ["Persist"] = ([], []),
        ["If"] = ([], []),
    };

    /// <summary>
    /// Everything an activity and all it holds may have written is no longer known. Called before the steps inside it
    /// are read, because they may run in any order, several times, or not at all.
    /// </summary>
    private void Distrust(XElement activity)
    {
        var by = ClassicXaml.TypeName(activity);
        foreach (var e in activity.DescendantsAndSelf())
            foreach (var (expression, writes) in Uses(e))
                Distrust(expression, writes, by);
    }

    private static IEnumerable<(string Expression, bool Writes)> Uses(XElement e)
    {
        switch (e.Name.LocalName)
        {
            case "Variable":
                yield break;
            // The variable of a loop hides one of the same name outside it.
            case "DelegateInArgument" or "DelegateOutArgument":
                if (e.Attribute("Name")?.Value is { } name) yield return (name, true);
                yield break;
            case "VisualBasicValue":
                if (e.Attribute("ExpressionText")?.Value is { } read) yield return (read, false);
                yield break;
            case "VisualBasicReference":
                if (e.Attribute("ExpressionText")?.Value is { } written) yield return (written, true);
                yield break;
        }

        if (!e.HasElements && ClassicExpression.Inside(e.Value) is { } text) yield return (text, e.Name.LocalName != "InArgument");
        (string[] Writes, string[] Changes)? effects = ClassicXaml.BuiltIn(e) is { } type && Effects.TryGetValue(type, out var known) ? known : null;
        foreach (var attribute in e.Attributes())
        {
            if (attribute.IsNamespaceDeclaration || attribute.Name.LocalName == "DisplayName" || ClassicExpression.Inside(attribute.Value) is not { } expression) continue;
            if (effects is not { } effect) yield return (expression, true);
            else if (effect.Changes.Contains(attribute.Name.LocalName)) yield return (expression, false);
            else if (effect.Writes.Contains(attribute.Name.LocalName)) yield return (expression, !PutsBack(e));
        }
    }

    /// <summary>
    /// Whether an assignment gives a name the copy of its own record, as the designer does after each update:
    /// <c>InputEntities("x") = CreatedEntities("x#Temp")</c>. It is the same record, with other columns.
    /// </summary>
    private static bool PutsBack(XElement e) =>
        ClassicXaml.BuiltIn(e) == "Assign"
        && ClassicExpression.TryRecord(e.Attribute("To")?.Value, out var to, out var toId) && !toId
        && ClassicExpression.TryRecord(e.Attribute("Value")?.Value, out var from, out var fromId) && !fromId
        && from[(from.IndexOf(':') + 1)..] == to[(to.IndexOf(':') + 1)..] + TempSuffix;

    private void Distrust(string expression, bool writes, string by)
    {
        foreach (Match match in RecordPattern().Matches(expression))
        {
            var name = ClassicExpression.RecordName(match.Groups[1].Value, match.Groups[2].Value);
            if (writes) Forget(name, by);
            // The id of a record is a copy, but whoever gets the record itself can change its columns.
            else if (!match.Groups[3].Success) Change(name, h => h with { Unread = h.Unread ?? $"{by} may set other columns" });
        }

        var rest = QuotedPattern().Replace(RecordPattern().Replace(expression, " "), " ");
        foreach (Match match in NamePattern().Matches(rest))
        {
            if (match.Value.EndsWith("Entities", StringComparison.OrdinalIgnoreCase) && ClassicExpression.IsRecordDictionary(match.Value) && (writes || rest.Trim() == match.Value))
            {
                foreach (var name in state.Names.Keys.ToList()) Forget(name, by);
                state.RecordsLost = true;
            }

            if (writes && state.Variables.ContainsKey(match.Value))
                state.Variables[match.Value] = ClassicValue.Unknown($"{match.Value} (may be changed by {by})");
        }
    }

    private void Forget(string name, string by)
    {
        // Other names of the same object still have its columns.
        Change(name, h => h with { Unread = h.Unread ?? $"{by} may set other columns" });
        owed.AddRange(Replaced(name, $"These columns are set here, but {by} may change them before they are saved."));
        Bind(name, new Held { Identity = ClassicRecord.Unknown($"{name} (may be changed by {by})"), Unread = $"{by} may set other columns", Loaded = true });
    }

    /// <summary>Gives a variable its value. Any other target Dyno cannot follow, so what it names is unknown from here on.</summary>
    private void Write(XElement? target, object value, string by)
    {
        if (target is null || ClassicXaml.IsNull(target)) return;
        if (ExpressionOf(target) is { } name && ClassicExpression.IsIdentifier(name)) state.Variables[name] = value;
        else if (ExpressionOf(target) is { } expression) Distrust(expression, writes: true, by);
        else Distrust(target);
    }

    // ── Record objects ───────────────────────────────────────────────────

    private Held Unseen(string name, bool lost)
    {
        var known = lost ? ClassicRecord.Unknown($"{name} (may be changed by an activity Dyno cannot read)") : NamedByPlatform(name);
        return new Held { Identity = known, Table = known.Table, Loaded = true, Unseen = true, Unread = lost || !IsNamed(name) ? $"{name} is a record Dyno cannot follow" : null };
    }

    private int RecordId(string name)
    {
        if (state.Names.TryGetValue(name, out var id)) return id;
        state.Names[name] = id = ++lastRecord;
        state.Records[id] = Unseen(name, state.RecordsLost);
        return id;
    }

    private Held Look(string name) => state.Names.TryGetValue(name, out var id) ? state.Records[id] : Unseen(name, state.RecordsLost);

    private void Change(string name, Func<Held, Held> change)
    {
        var id = RecordId(name);
        state.Records[id] = change(state.Records[id]) with { Unseen = false };
    }

    /// <summary>Lets a name stand for another object. Columns nobody saved, and nobody can save any more, become a step.</summary>
    private List<ClassicStep> Bind(string name, Held held)
    {
        var lost = Replaced(name, ReplacedReason);
        state.Names[name] = ++lastRecord;
        state.Records[lastRecord] = held;
        return lost;
    }

    private List<ClassicStep> Replaced(string name, string reason)
    {
        if (!state.Names.TryGetValue(name, out var id) || state.Records[id] is not { Unsaved.Count: > 0 } held || state.Names.Count(n => n.Value == id) > 1) return [];
        state.Records[id] = held with { Unsaved = [] };
        return [UnsavedStep(held, held.Unsaved, reason)];
    }

    /// <summary>Columns that were set since <paramref name="start"/> and that no step has saved. Each is reported once.</summary>
    private List<ClassicStep> Unsaved(State? start, string reason)
    {
        var steps = new List<ClassicStep>();
        foreach (var (id, held) in state.Records.Where(r => r.Value.Unsaved.Count > 0).OrderBy(r => r.Key).ToList())
        {
            var before = start?.Records.GetValueOrDefault(id)?.Unsaved ?? [];
            var since = held.Unsaved.RemoveAll(before.Contains);
            if (since.Count == 0) continue;
            steps.Add(UnsavedStep(held, since, reason));
            state.Records[id] = held with { Unsaved = held.Unsaved.RemoveAll(since.Contains) };
        }

        return steps;
    }

    private static ClassicStep UnsavedStep(Held held, IEnumerable<ClassicColumnValue> columns, string reason) => new ClassicStep
    {
        Type = "unknown",
        TypeName = "SetEntityProperty",
        Reason = reason,
        Table = held.Table,
        Record = held.Identity,
        Columns = columns.ToList(),
    }.At(held.SetAt!, names: false);

    // ── Comparing ────────────────────────────────────────────────────────

    private static bool Same(object? a, object? b) => ReferenceEquals(a, b) || (a, b) switch
    {
        (ClassicValue x, ClassicValue y) => SameValue(x, y),
        (ClassicRecord x, ClassicRecord y) => SameRecord(x, y),
        _ => false,
    };

    private static bool SameValue(ClassicValue a, ClassicValue b) =>
        a.Kind != "unknown" && a.Kind == b.Kind && a.Type == b.Type && a.Text == b.Text && a.Table == b.Table && a.Id == b.Id && a.Name == b.Name && a.Column == b.Column
        && a.Operator == b.Operator && a.Duration == b.Duration && ReferenceEquals(a.Source, b.Source) && Same(a.Record, b.Record)
        && (a.Items ?? []).Count == (b.Items ?? []).Count && (a.Items ?? []).Zip(b.Items ?? []).All(p => Same(p.First, p.Second));

    private static bool SameRecord(ClassicRecord a, ClassicRecord b) =>
        a.Kind == b.Kind && a.Table == b.Table && a.Via == b.Via && a.Name == b.Name && a.Text == b.Text && ReferenceEquals(a.Source, b.Source);
}
