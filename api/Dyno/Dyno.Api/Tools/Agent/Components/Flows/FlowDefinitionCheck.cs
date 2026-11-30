using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Dyno.Api.Tools.Agent.Components.Flows;

/// <summary>
/// Checks the shape of a cloud flow definition before it is saved: one trigger, unique action names, runAfter that
/// names sibling actions with valid statuses and has no cycles, and expressions that name actions, loops and
/// variables that exist. Each problem is one sentence that says what to change.
/// </summary>
public static partial class FlowDefinitionCheck
{
    private static readonly HashSet<string> RunAfterStatuses = new(StringComparer.Ordinal) { "Succeeded", "Failed", "Skipped", "TimedOut" };

    [GeneratedRegex(@"\b(actions|body|outputs|result|actionBody|actionOutputs)\(\s*'([^']+)'\s*\)")]
    private static partial Regex ActionReference();

    [GeneratedRegex(@"\b(items|iterationIndexes)\(\s*'([^']+)'\s*\)")]
    private static partial Regex LoopReference();

    [GeneratedRegex(@"\bvariables\(\s*'([^']+)'\s*\)")]
    private static partial Regex VariableReference();

    public static List<string> Check(JsonObject definition)
    {
        var problems = new List<string>();
        var triggers = definition["triggers"] as JsonObject ?? [];
        if (triggers.Count != 1) problems.Add($"A cloud flow has exactly one trigger; this definition has {triggers.Count}.");

        var actions = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        var loops = new HashSet<string>(StringComparer.Ordinal);
        var variables = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        Walk(definition["actions"] as JsonObject ?? [], "actions", actions, loops, variables, problems);

        foreach (var name in triggers.Select(t => t.Key))
        {
            if (actions.ContainsKey(name)) problems.Add($"\"{name}\" is the name of the trigger and of an action; give the action another name.");
        }

        var known = new HashSet<string>(actions.Keys, StringComparer.Ordinal);
        foreach (var t in triggers) known.Add(t.Key);
        foreach (var text in Strings(definition["triggers"]).Concat(Strings(definition["actions"])))
        {
            foreach (Match match in ActionReference().Matches(text))
            {
                var name = match.Groups[2].Value;
                if (!known.Contains(name)) problems.Add($"{match.Value} names no action. Action names are the keys under actions, with spaces as underscores.");
            }

            foreach (Match match in LoopReference().Matches(text))
            {
                if (!loops.Contains(match.Groups[2].Value)) problems.Add($"{match.Value} names no Foreach loop.");
            }

            foreach (Match match in VariableReference().Matches(text))
            {
                if (!variables.Contains(match.Groups[1].Value)) problems.Add($"{match.Value} uses a variable no InitializeVariable action declares.");
            }
        }

        return problems.Distinct(StringComparer.Ordinal).ToList();
    }

    /// <summary>Visits one scope's actions: their names, types and runAfter, then the scopes inside them.</summary>
    private static void Walk(JsonObject scope, string where, Dictionary<string, JsonObject> all, HashSet<string> loops, HashSet<string> variables, List<string> problems)
    {
        foreach (var (name, node) in scope)
        {
            if (node is not JsonObject action)
            {
                problems.Add($"Action \"{name}\" in {where} must be an object.");
                continue;
            }

            if (!all.TryAdd(name, action)) problems.Add($"Action name \"{name}\" is used twice; every action name in a flow must be unique.");
            var type = Text(action["type"]);
            if (string.IsNullOrWhiteSpace(type)) problems.Add($"Action \"{name}\" has no type.");
            if (string.Equals(type, "Foreach", StringComparison.OrdinalIgnoreCase)) loops.Add(name);
            if (string.Equals(type, "InitializeVariable", StringComparison.OrdinalIgnoreCase) && action["inputs"]?["variables"] is JsonArray declared)
            {
                foreach (var variable in declared)
                {
                    if (Text(variable?["name"]) is { } variableName) variables.Add(variableName);
                }
            }

            if (action["runAfter"] is JsonObject runAfter)
            {
                foreach (var (after, statuses) in runAfter)
                {
                    if (!scope.ContainsKey(after)) problems.Add($"\"{name}\" runs after \"{after}\", which is not an action in the same scope ({where}).");
                    foreach (var status in statuses as JsonArray ?? [])
                    {
                        var value = Text(status);
                        if (value is null || !RunAfterStatuses.Contains(value))
                            problems.Add($"\"{name}\" runs after \"{after}\" with status \"{value}\"; use Succeeded, Failed, Skipped or TimedOut.");
                    }
                }
            }

            foreach (var (childWhere, child) in Children(name, action)) Walk(child, childWhere, all, loops, variables, problems);
        }

        if (Cycle(scope) is { } cycle) problems.Add($"runAfter makes a cycle in {where}: {string.Join(" → ", cycle)}.");
    }

    /// <summary>The nested scopes of a Scope, Foreach, Until, If or Switch action.</summary>
    private static IEnumerable<(string Where, JsonObject Actions)> Children(string name, JsonObject action)
    {
        if (action["actions"] is JsonObject inner) yield return ($"{name}.actions", inner);
        if (action["else"]?["actions"] is JsonObject otherwise) yield return ($"{name}.else", otherwise);
        if (action["default"]?["actions"] is JsonObject fallback) yield return ($"{name}.default", fallback);
        if (action["cases"] is JsonObject cases)
        {
            foreach (var (caseName, body) in cases)
            {
                if (body?["actions"] is JsonObject caseActions) yield return ($"{name}.cases.{caseName}", caseActions);
            }
        }
    }

    private static List<string>? Cycle(JsonObject scope)
    {
        var state = new Dictionary<string, int>(StringComparer.Ordinal);
        var path = new List<string>();

        List<string>? Visit(string name)
        {
            state[name] = 1;
            path.Add(name);
            if (scope[name]?["runAfter"] is JsonObject runAfter)
            {
                foreach (var after in runAfter.Select(a => a.Key).Where(scope.ContainsKey))
                {
                    var seen = state.GetValueOrDefault(after);
                    if (seen == 1) return [.. path[path.IndexOf(after)..], after];
                    if (seen == 0 && Visit(after) is { } found) return found;
                }
            }

            path.RemoveAt(path.Count - 1);
            state[name] = 2;
            return null;
        }

        foreach (var name in scope.Select(a => a.Key))
        {
            if (state.GetValueOrDefault(name) == 0 && Visit(name) is { } cycle) return cycle;
        }

        return null;
    }

    private static string? Text(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static IEnumerable<string> Strings(JsonNode? node)
    {
        switch (node)
        {
            case JsonValue value when value.TryGetValue<string>(out var text):
                yield return text;
                break;
            case JsonObject obj:
                foreach (var (_, child) in obj)
                {
                    foreach (var inner in Strings(child)) yield return inner;
                }

                break;
            case JsonArray array:
                foreach (var child in array)
                {
                    foreach (var inner in Strings(child)) yield return inner;
                }

                break;
        }
    }
}
