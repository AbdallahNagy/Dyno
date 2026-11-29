using System.Text.Json;
using System.Xml.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;
using Dyno.Api.Tools.Agent;
using Dyno.Api.Tools.Agent.Components.Inspect;
using Dyno.Api.Tools.Agent.Components.Processes;
using Dyno.Api.Tools.Agent.Components.Tables;
using Dyno.Api.Tools.Agent.Kernel;
using Xunit;

namespace Dyno.Api.Tests.Tools.Agent.Components;

/// <summary>
/// Business rules in table_apply, against rules Microsoft's designer saved (TestFixtures/BusinessRules, read from a dev
/// environment) and a fake environment: reading them, writing the same layout, and planning and applying changes.
/// </summary>
public sealed class BusinessRuleTests
{
    private static readonly XNamespace A = "http://schemas.microsoft.com/netfx/2009/xaml/activities";
    private static readonly XNamespace X = "http://schemas.microsoft.com/winfx/2006/xaml";
    private static readonly string Folder = Path.Combine(AppContext.BaseDirectory, "Tools", "Agent", "TestFixtures", "BusinessRules");

    private readonly RowWorld world = new();
    private readonly ApplyFamily<TableApplySpec> family = new(TablePlanner.Family, SchemaWorld.Planner());

    public BusinessRuleTests()
    {
        world.Schema.AddTable("new_Project");
        world.Schema.AddColumn("new_project", new PicklistAttributeMetadata
        {
            SchemaName = "new_Size",
            OptionSet = new OptionSetMetadata { IsGlobal = false, OptionSetType = OptionSetType.Picklist, Options = { new OptionMetadata(new Label("Small", 1033), 1), new OptionMetadata(new Label("Large", 1033), 3) } },
        });
        world.Schema.AddColumn("new_project", new BooleanAttributeMetadata { SchemaName = "new_Funded" });
        world.Schema.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Code", MaxLength = 20 });
        world.Schema.AddColumn("new_project", new MoneyAttributeMetadata { SchemaName = "new_Budget" });
        world.Schema.AddColumn("new_project", new DateTimeAttributeMetadata { SchemaName = "new_Due" });
    }

    private static string Fixture(string name) => File.ReadAllText(Path.Combine(Folder, name + ".xaml"));

    private static JsonElement Value(object value) => JsonSerializer.SerializeToElement(value);

    private static BusinessRuleDefinition LargeProjects(bool? active = null) => new()
    {
        Name = "Budget for large projects",
        Active = active,
        Branches =
        [
            new() { When = new() { Column = "new_size", Operator = BusinessRuleOperator.Equals, Value = Value(3) }, Then = [new() { Action = BusinessRuleActionKind.Show, Column = "new_budget" }, new() { Action = BusinessRuleActionKind.SetValue, Column = "new_funded", Value = Value(true) }] },
            new() { When = new() { Column = "new_code", Operator = BusinessRuleOperator.HasValue }, Then = [new() { Action = BusinessRuleActionKind.Show, Column = "new_budget" }] },
        ],
        Otherwise = [new() { Action = BusinessRuleActionKind.Hide, Column = "new_budget" }],
    };

    private static TableApplySpec Spec(params BusinessRuleDefinition[] rules) => new()
    {
        Solution = "Core",
        Table = new TableDefinition { SchemaName = "new_Project" },
        BusinessRules = [.. rules],
    };

    private Task<Plan> PlanAsync(TableApplySpec spec) => SchemaWorld.Planner().PlanAsync(spec, world.Context(), CancellationToken.None);

    // ── Reading the designer's rules ─────────────────────────────────────────

    [Fact]
    public void Reads_a_choice_condition_that_hides_and_sets_a_value_with_an_otherwise_branch()
    {
        var reading = BusinessRules.Read(Fixture("hide-and-set"));

        Assert.Empty(reading.Problems);
        Assert.Equal(2, reading.Branches.Count);
        Assert.Equal(new RuleCondition("msdyn_analysiscomponenttype", BusinessRuleOperator.Equals, ValueKind.Choice, "192350000"), reading.Branches[0].When);
        Assert.Equal(
            [new RuleAction(BusinessRuleActionKind.Hide, "msdyn_componenttype", null, null), new RuleAction(BusinessRuleActionKind.SetValue, "msdyn_componenttype", ValueKind.Choice, "192350000")],
            reading.Branches[0].Then);
        Assert.Null(reading.Branches[1].When);
        Assert.Equal([new RuleAction(BusinessRuleActionKind.Show, "msdyn_componenttype", null, null)], reading.Branches[1].Then);
    }

    [Theory]
    [InlineData("has-value", "if createdonbehalfby has a value: show createdonbehalfby; otherwise: hide createdonbehalfby")]
    [InlineData("text-equals", "if msdyn_errorcode = '0': hide msdyn_errorcode")]
    [InlineData("not-equals", "if deploymenttype ≠ 0: show releasebranch; otherwise: hide releasebranch")]
    [InlineData("three-branches", "if isdelegateddeployment = false: hide delegateddeploymenttype, hide spnclientid, hide issharingenabled; else if delegateddeploymenttype = 2: show delegateddeploymenttype, show spnclientid, show issharingenabled; otherwise: show delegateddeploymenttype, hide spnclientid, hide issharingenabled")]
    public void Reads_designer_rules(string fixture, string summary)
    {
        var reading = BusinessRules.Read(Fixture(fixture));

        Assert.Empty(reading.Problems);
        Assert.Equal(summary, BusinessRules.Summary(reading.Branches));
    }

    [Fact]
    public void Reports_a_recommendation_as_a_problem()
    {
        var reading = BusinessRules.Read(Fixture("recommendation"));

        Assert.Contains("It has a SetMessage action.", reading.Problems);
    }

    // ── Writing the designer's layout ────────────────────────────────────────

    [Theory]
    [InlineData("hide-and-set", "msdyn_analysiscomponent")]
    [InlineData("has-value", "mspcat_catalogsubmissionfiles")]
    [InlineData("text-equals", "msdyn_solutionhistory")]
    [InlineData("not-equals", "deploymentpipeline")]
    [InlineData("three-branches", "deploymentstage")]
    public void Writes_the_xaml_the_designer_saves(string fixture, string table)
    {
        var designer = XElement.Parse(Fixture(fixture));
        var id = Guid.Parse(designer.Attribute(XName.Get("Class", "http://schemas.microsoft.com/winfx/2006/xaml"))!.Value["XrmWorkflow".Length..]);
        var reading = BusinessRules.Read(designer.ToString());

        var written = XElement.Parse(BusinessRules.Write(id, table, reading.Branches));

        Assert.Equal(Comparable(designer).ToString(), Comparable(written).ToString());
        Assert.True(BusinessRules.Same(reading.Branches, BusinessRules.Read(written.ToString()).Branches));
    }

    /// <summary>The XAML without what only labels it: step names, branch descriptions and action step numbers.</summary>
    private static XElement Comparable(XElement xaml)
    {
        var copy = new XElement(xaml);
        foreach (var sequence in copy.Descendants(A + "Sequence")) sequence.Attribute("DisplayName")?.Remove();
        foreach (var description in copy.Descendants(X + "String").Where(s => s.Attribute(X + "Key")?.Value == "Description")) description.Value = "";
        var text = System.Text.RegularExpressions.Regex.Replace(copy.ToString(SaveOptions.DisableFormatting), @"SetAttributeValueStep\d+", "SetAttributeValueStep");
        return XElement.Parse(text);
    }

    [Fact]
    public void The_form_script_checks_each_branch_in_order()
    {
        var id = Guid.Parse("33e59192-a862-f011-877d-000d3a5b7dbc");
        var branches = BusinessRules.Read(Fixture("not-equals")).Branches;

        var clientData = BusinessRules.ClientData(id, branches);

        Assert.Equal(
            "<clientdata><labels></labels><clientcode><![CDATA[function pbl_33e59192a862f011877d000d3a5b7dbc(eventContext){try{var v0=(!Mscrm.BusinessRules.Utility.isNull(eventContext) && typeof eventContext.getFormContext === \"function\") ? eventContext.getFormContext().data.entity : Xrm.Page.data.entity;var v1=v0.attributes.get('deploymenttype');var v2=v0.attributes.get('releasebranch');if (((v1) == undefined || (v1) == null || (v1) === \"\") || ((v2) == undefined || (v2) == null || (v2) === \"\")){return;}var v3=(v1) ? v1.getValue() : null;if((v3) !== (0)){v2.controls.forEach(function(c,i){c.setVisible(true);});}else if(true){v2.controls.forEach(function(c,i){c.setVisible(false);});}}catch (e){Mscrm.BusinessRules.ErrorHandlerFactory.getHandler(e, arguments.callee).handleError();}}]]></clientcode></clientdata>",
            clientData);
    }

    [Fact]
    public void Text_in_the_form_script_is_escaped()
    {
        Assert.Equal("'It\\x27s \\x3c\\x2fscript\\x3e \\xe9t\\xe9 \\u0628'", BusinessRules.JsString("It's </script> été ب"));
    }

    // ── Planning and applying ────────────────────────────────────────────────

    [Fact]
    public async Task Creates_and_activates_a_rule_and_then_plans_nothing()
    {
        var spec = Spec(LargeProjects());

        var step = Assert.Single((await PlanAsync(spec)).Steps);
        Assert.Equal(("createBusinessRule", "Budget for large projects"), (step.Op, step.Target));
        Assert.Equal("all forms; if new_size = 3: show new_budget, set new_funded to true; else if new_code has a value: show new_budget; otherwise: hide new_budget; activated", step.Detail);

        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(family, spec)).Outcome);
        var rule = Assert.Single(world.Table("workflow"));
        Assert.Equal(BusinessRules.Category, rule.GetAttributeValue<OptionSetValue>("category").Value);
        Assert.Equal("new_project", rule.GetAttributeValue<string>("primaryentity"));
        Assert.Equal(BusinessRules.FormScope, rule.GetAttributeValue<OptionSetValue>("processtriggerscope").Value);
        Assert.Equal(1, rule.GetAttributeValue<OptionSetValue>("statecode").Value);
        Assert.Contains("v3.setValue(true);", rule.GetAttributeValue<string>("clientdata"));
        Assert.Contains(world.Table("solutioncomponent"), c => c.GetAttributeValue<Guid>("objectid") == rule.Id);

        Assert.Empty((await PlanAsync(spec)).Steps);
    }

    [Fact]
    public async Task A_changed_rule_is_deactivated_saved_and_activated_again()
    {
        await world.ApplyAsync(family, Spec(LargeProjects()));
        var changed = LargeProjects();
        var spec = Spec(new BusinessRuleDefinition
        {
            Name = changed.Name,
            Scope = BusinessRuleScope.Entity,
            Branches = [changed.Branches[0]],
            Otherwise = changed.Otherwise,
        });

        var step = Assert.Single((await PlanAsync(spec)).Steps);
        Assert.Equal("updateBusinessRule", step.Op);
        Assert.Equal("logic: if new_size = 3: show new_budget, set new_funded to true; otherwise: hide new_budget; scope all forms → entity (forms and server); deactivated while it is saved; active after", step.Detail);

        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(family, spec)).Outcome);
        var rule = Assert.Single(world.Table("workflow"));
        Assert.Equal(BusinessRules.EntityScope, rule.GetAttributeValue<OptionSetValue>("processtriggerscope").Value);
        Assert.Equal(1, rule.GetAttributeValue<OptionSetValue>("statecode").Value);
        Assert.Equal(2, world.Executed.OfType<Microsoft.Crm.Sdk.Messages.SetStateRequest>().Count(s => s.State.Value == 1));
        Assert.Empty((await PlanAsync(spec)).Steps);
    }

    [Fact]
    public async Task Deactivating_only_changes_the_state()
    {
        await world.ApplyAsync(family, Spec(LargeProjects()));

        var step = Assert.Single((await PlanAsync(Spec(LargeProjects(active: false)))).Steps);

        Assert.Equal("deactivateBusinessRule", step.Op);
    }

    [Fact]
    public async Task Replacing_a_rule_it_cannot_read_is_destructive()
    {
        world.Add(new Entity("workflow")
        {
            ["name"] = "Budget for large projects",
            ["category"] = new OptionSetValue(BusinessRules.Category),
            ["type"] = new OptionSetValue(1),
            ["primaryentity"] = "new_project",
            ["statecode"] = new OptionSetValue(1),
            ["processtriggerscope"] = new OptionSetValue(1),
            ["xaml"] = Fixture("recommendation"),
        });

        var step = Assert.Single((await PlanAsync(Spec(LargeProjects()))).Steps);

        Assert.Equal(("updateBusinessRule", PlanEffect.Destructive), (step.Op, step.Effect));
        Assert.StartsWith("replaces logic table_apply cannot read (It has a SetMessage action.", step.Detail);
    }

    [Theory]
    [InlineData("new_missing", "equals", 1, "the table has no column new_missing")]
    [InlineData("new_due", "equals", 1, "conditions on new_due are not supported")]
    [InlineData("new_size", "equals", 2, "new_size has no option with value 2")]
    [InlineData("new_size", "equals", "Large", "the condition on new_size needs a choice value (a whole number)")]
    [InlineData("new_funded", "equals", "yes", "the condition on new_funded needs true or false")]
    public async Task Refuses_conditions_that_do_not_fit_the_column(string column, string op, object value, string message)
    {
        var rule = new BusinessRuleDefinition
        {
            Name = "Rule",
            Branches = [new() { When = new() { Column = column, Operator = op == "equals" ? BusinessRuleOperator.Equals : BusinessRuleOperator.NotEquals, Value = Value(value) }, Then = [new() { Action = BusinessRuleActionKind.Show, Column = "new_budget" }] }],
        };

        var problem = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec(rule)));

        Assert.Contains(message, problem.Problem.Message);
    }

    [Fact]
    public async Task Refuses_a_value_on_has_value_and_set_value_on_a_money_column()
    {
        var withValue = new BusinessRuleDefinition
        {
            Name = "Rule",
            Branches = [new() { When = new() { Column = "new_code", Operator = BusinessRuleOperator.HasValue, Value = Value("x") }, Then = [new() { Action = BusinessRuleActionKind.Show, Column = "new_budget" }] }],
        };
        var setMoney = new BusinessRuleDefinition
        {
            Name = "Rule",
            Branches = [new() { When = new() { Column = "new_code", Operator = BusinessRuleOperator.HasValue }, Then = [new() { Action = BusinessRuleActionKind.SetValue, Column = "new_budget", Value = Value(5) }] }],
        };

        Assert.Contains("value is only for equals and notEquals", (await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec(withValue)))).Problem.Message);
        Assert.Contains("setValue on new_budget is not supported", (await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec(setMoney)))).Problem.Message);
    }

    [Fact]
    public async Task Inspect_describes_the_rules_in_the_shape_table_apply_takes()
    {
        await world.ApplyAsync(family, Spec(LargeProjects()));
        world.Add(new Entity("workflow")
        {
            ["name"] = "Recommend setup",
            ["category"] = new OptionSetValue(BusinessRules.Category),
            ["type"] = new OptionSetValue(1),
            ["primaryentity"] = "new_project",
            ["xaml"] = Fixture("recommendation"),
        });

        var described = await new SchemaInspector(world).DescribeTableAsync("new_project", 1033, CancellationToken.None);

        var rule = Assert.Single(described.BusinessRules!);
        Assert.Equal("Budget for large projects", rule.Name);
        Assert.Equal(BusinessRuleScope.AllForms, rule.Scope);
        Assert.Equal(2, rule.Branches.Count);
        Assert.Equal(3, rule.Branches[0].When.Value!.Value.GetInt32());
        Assert.Equal(BusinessRuleActionKind.Hide, Assert.Single(rule.Otherwise!).Action);
        Assert.StartsWith("Recommend setup: It has a SetMessage action.", Assert.Single(described.OtherBusinessRules!));
    }
}
