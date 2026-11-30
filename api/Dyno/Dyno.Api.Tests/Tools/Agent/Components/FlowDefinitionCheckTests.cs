using System.Text.Json.Nodes;
using Dyno.Api.Tools.Agent.Components.Flows;
using Xunit;

namespace Dyno.Api.Tests.Tools.Agent.Components;

/// <summary>flow_apply checks a definition's shape before saving it, and names each problem.</summary>
public sealed class FlowDefinitionCheckTests
{
    private static List<string> Check(string json) => FlowDefinitionCheck.Check(JsonNode.Parse(json)!.AsObject());

    private const string Trigger = """ "triggers": { "manual": { "type": "Request", "kind": "Button" } } """;

    [Fact]
    public void A_good_definition_with_nested_scopes_variables_and_loops_has_no_problems()
    {
        var problems = Check($$"""
        { {{Trigger}}, "actions": {
          "Init": { "type": "InitializeVariable", "inputs": { "variables": [ { "name": "count", "type": "integer", "value": 0 } ] } },
          "Each": { "type": "Foreach", "foreach": "@triggerBody()?['rows']", "runAfter": { "Init": ["Succeeded"] },
            "actions": { "Add": { "type": "IncrementVariable", "inputs": { "name": "count", "value": "@items('Each')?['n']" } } } },
          "Check": { "type": "If", "expression": "@greater(variables('count'), 1)", "runAfter": { "Each": ["Succeeded", "Failed"] },
            "actions": { "Yes": { "type": "Compose", "inputs": "@body('Init')" } },
            "else": { "actions": { "No": { "type": "Compose", "inputs": "@outputs('manual')" } } } }
        } }
        """);

        Assert.Empty(problems);
    }

    [Fact]
    public void Two_triggers_are_refused()
    {
        var problems = Check("""{ "triggers": { "a": { "type": "Request" }, "b": { "type": "Recurrence" } }, "actions": {} }""");

        Assert.Contains(problems, p => p.Contains("exactly one trigger"));
    }

    [Fact]
    public void RunAfter_must_name_a_sibling_with_a_valid_status()
    {
        var problems = Check($$"""
        { {{Trigger}}, "actions": {
          "A": { "type": "Compose", "inputs": 1 },
          "Scope": { "type": "Scope", "actions": { "Inner": { "type": "Compose", "inputs": 2, "runAfter": { "A": ["Succeeded"] } } } },
          "B": { "type": "Compose", "inputs": 3, "runAfter": { "A": ["Success"] } }
        } }
        """);

        Assert.Contains(problems, p => p.Contains("\"Inner\" runs after \"A\", which is not an action in the same scope (Scope.actions)"));
        Assert.Contains(problems, p => p.Contains("status \"Success\""));
    }

    [Fact]
    public void A_runAfter_cycle_is_named()
    {
        var problems = Check($$"""
        { {{Trigger}}, "actions": {
          "A": { "type": "Compose", "inputs": 1, "runAfter": { "B": ["Succeeded"] } },
          "B": { "type": "Compose", "inputs": 2, "runAfter": { "A": ["Succeeded"] } }
        } }
        """);

        Assert.Contains(problems, p => p.StartsWith("runAfter makes a cycle in actions: A → B → A"));
    }

    [Fact]
    public void Expressions_must_name_actions_loops_and_variables_that_exist()
    {
        var problems = Check($$"""
        { {{Trigger}}, "actions": {
          "A": { "type": "Compose", "inputs": "@{body('Get a row')} @{items('Loop')} @{variables('total')}" }
        } }
        """);

        Assert.Equal(3, problems.Count);
        Assert.Contains(problems, p => p.StartsWith("body('Get a row') names no action"));
        Assert.Contains(problems, p => p.StartsWith("items('Loop') names no Foreach loop"));
        Assert.Contains(problems, p => p.StartsWith("variables('total') uses a variable"));
    }

    [Fact]
    public void Action_names_are_unique_across_scopes_and_every_action_has_a_type()
    {
        var problems = Check($$"""
        { {{Trigger}}, "actions": {
          "A": { "type": "Compose", "inputs": 1 },
          "S": { "type": "Scope", "actions": { "A": { "inputs": 2 } } }
        } }
        """);

        Assert.Contains(problems, p => p.Contains("\"A\" is used twice"));
        Assert.Contains(problems, p => p.Contains("Action \"A\" has no type"));
    }
}
