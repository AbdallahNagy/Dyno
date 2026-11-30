using System.Text.Json;
using System.Text.RegularExpressions;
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
        world.Schema.AddColumn("new_project", new DateTimeAttributeMetadata { SchemaName = "new_Started" });
        world.Schema.AddColumn("new_project", new IntegerAttributeMetadata { SchemaName = "new_Score" });
        world.Schema.AddColumn("new_project", new LookupAttributeMetadata { SchemaName = "new_Contact", Targets = ["contact"] });
    }

    private static string Fixture(string name) => File.ReadAllText(Path.Combine(Folder, name + ".xaml"));

    private static JsonElement Value(object value) => JsonSerializer.SerializeToElement(value);

    private static BusinessRuleDefinition LargeProjects(bool? active = null) => new()
    {
        Name = "Budget for large projects",
        Active = active,
        Branches =
        [
            new() { When = [new() { Column = "new_size", Operator = BusinessRuleOperator.Equals, Value = Value(3) }], Then = [new() { Action = BusinessRuleActionKind.Show, Column = "new_budget" }, new() { Action = BusinessRuleActionKind.SetValue, Column = "new_funded", Value = Value(true) }] },
            new() { When = [new() { Column = "new_code", Operator = BusinessRuleOperator.HasValue }], Then = [new() { Action = BusinessRuleActionKind.Show, Column = "new_budget" }] },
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
        Assert.Equal([new RuleCondition("msdyn_analysiscomponenttype", BusinessRuleOperator.Equals, new RuleValue(RuleKind.Choice, "192350000"))], reading.Branches[0].When);
        Assert.Equal(
            [new RuleAction(BusinessRuleActionKind.Hide, "msdyn_componenttype"), new RuleAction(BusinessRuleActionKind.SetValue, "msdyn_componenttype", new RuleValue(RuleKind.Choice, "192350000"))],
            reading.Branches[0].Then);
        Assert.True(reading.Branches[1].Otherwise);
        Assert.Equal([new RuleAction(BusinessRuleActionKind.Show, "msdyn_componenttype")], reading.Branches[1].Then);
    }

    [Theory]
    [InlineData("has-value", "if createdonbehalfby has a value: show createdonbehalfby; otherwise: hide createdonbehalfby")]
    [InlineData("text-equals", "if msdyn_errorcode = '0': hide msdyn_errorcode")]
    [InlineData("not-equals", "if deploymenttype ≠ 0: show releasebranch; otherwise: hide releasebranch")]
    [InlineData("three-branches", "if isdelegateddeployment = false: hide delegateddeploymenttype, hide spnclientid, hide issharingenabled; else if delegateddeploymenttype = 2: show delegateddeploymenttype, show spnclientid, show issharingenabled; otherwise: show delegateddeploymenttype, hide spnclientid, hide issharingenabled")]
    [InlineData("lock", "if createdon has a value: lock msdyn_analysiscomponenttype")]
    [InlineData("set-default", "if msdyn_timeout is empty: default msdyn_timeout to 30")]
    [InlineData("require-and-set", "if mspp_type is empty: set mspp_type to 756150000, show mspp_rewriteurl, hide mspp_webtemplateid, hide mspp_usewebsiteheaderandfooter, require mspp_rewriteurl, make mspp_webtemplateid optional")]
    [InlineData("recommendation", "if predeploymentsteprequired = true: recommend 'Additional configuration required' on predeploymentsteprequired (set predeploymentsteprequired to true); otherwise: recommend 'Additional configuration required' on predeploymentsteprequired (set predeploymentsteprequired to true)")]
    [InlineData("and-or-all-actions", "if dyt_testnumber > 10 and createdon has a value: lock dyt_testnumber, require dyt_name, show error 'number should be less than 10' on dyt_testnumber, default dyt_testnumber to 1; else if ownerid has a value or ownerid = systemuser 'Test User': unlock ownerid, make ownerid optional; otherwise: recommend 'test Recommendation Title' on dyt_name (set dyt_name to 'test'), set createdon to modifiedon")]
    public void Reads_designer_rules(string fixture, string summary)
    {
        var reading = BusinessRules.Read(Fixture(fixture));

        Assert.Empty(reading.Problems);
        Assert.Equal(summary, BusinessRules.Summary(reading.Branches));
    }

    [Fact]
    public void Reads_and_or_conditions_a_lookup_and_every_action_of_the_designer_sample()
    {
        var reading = BusinessRules.Read(Fixture("and-or-all-actions"));

        Assert.False(reading.Branches[0].Any);
        Assert.True(reading.Branches[1].Any);
        Assert.Equal(
            new RuleCondition("ownerid", BusinessRuleOperator.Equals, new RuleValue(RuleKind.Lookup, "11111111-2222-3333-4444-555555555555", "systemuser", "Test User")),
            reading.Branches[1].When[1]);
        var recommend = reading.Branches[2].Then[0];
        Assert.Equal(("test Recommendation Title", "test Recommendation Details"), (recommend.Message, recommend.Details));
        Assert.Equal(new RuleAction(BusinessRuleActionKind.SetValue, "createdon", FromColumn: "modifiedon", FromKind: RuleKind.Date), reading.Branches[2].Then[1]);
    }

    [Fact]
    public void Reports_what_it_cannot_write_back()
    {
        Assert.Equal(["Its logic is not one list of conditions."], BusinessRules.Read(Unreadable).Problems);
        var mixed = Fixture("and-or-all-actions").Replace(">Or</InArgument>", ">And</InArgument>").Replace("ConditionBranchStep3_condition]</OutArgument>", "ConditionBranchStep3_x]</OutArgument>");
        Assert.Contains("A condition is built in a way table_apply cannot read.", BusinessRules.Read(mixed).Problems);
    }

    private const string Unreadable = "<Activity xmlns=\"http://schemas.microsoft.com/netfx/2009/xaml/activities\"><Workflow /></Activity>";

    // ── Writing the designer's layout ────────────────────────────────────────

    [Theory]
    [InlineData("hide-and-set", "msdyn_analysiscomponent")]
    [InlineData("has-value", "mspcat_catalogsubmissionfiles")]
    [InlineData("text-equals", "msdyn_solutionhistory")]
    [InlineData("not-equals", "deploymentpipeline")]
    [InlineData("three-branches", "deploymentstage")]
    [InlineData("lock", "msdyn_analysiscomponent")]
    [InlineData("set-default", "msdyn_odatav4ds")]
    [InlineData("require-and-set", "mspp_pagetemplate")]
    [InlineData("recommendation", "deploymentstage")]
    [InlineData("and-or-all-actions", "dyt_test")]
    public void Writes_the_xaml_the_designer_saves(string fixture, string table)
    {
        var designer = XElement.Parse(Fixture(fixture));
        var id = Guid.Parse(designer.Attribute(XName.Get("Class", "http://schemas.microsoft.com/winfx/2006/xaml"))!.Value["XrmWorkflow".Length..]);
        var reading = BusinessRules.Read(designer.ToString());

        var written = XElement.Parse(BusinessRules.Write(id, table, reading.Branches));

        Assert.Equal(Comparable(designer).ToString(), Comparable(written).ToString());
        Assert.True(BusinessRules.Same(reading.Branches, BusinessRules.Read(written.ToString()).Branches));
    }

    /// <summary>
    /// The XAML without what only labels it: step names and numbers, branch descriptions, and the ids the designer
    /// makes up for labels and recommendation steps.
    /// </summary>
    private static XElement Comparable(XElement xaml)
    {
        var copy = new XElement(xaml);
        foreach (var sequence in copy.Descendants(A + "Sequence")) sequence.Attribute("DisplayName")?.Remove();
        foreach (var label in copy.Descendants().Where(e => e.Name.LocalName == "StepLabel")) label.Attribute("LabelId")?.Remove();
        foreach (var keyed in copy.Descendants().Where(e => e.Attribute(X + "Key")?.Value is "Description" or "ProcessId" or "UniqueName")) keyed.Value = "";
        var text = copy.ToString(SaveOptions.DisableFormatting);
        text = Regex.Replace(text, @"ActionStep\d+: [^""]*", "ActionStep");
        text = Regex.Replace(text, @"(SetAttributeValueStep|SetDefaultValueStep|SetFieldRequiredLevelStep|ActionStep)(?:_SetMessageStep\d+_)?\d+", "$1");
        text = text.Replace("WorkflowPropertyType.Boolean, \"true\" }", "WorkflowPropertyType.Boolean, \"True\" }");
        return XElement.Parse(text);
    }

    /// <summary>The client data without the ids and step numbers the designer makes up.</summary>
    private static string ComparableScript(string clientData, IEnumerable<string> labels)
    {
        foreach (var (label, i) in labels.Select((l, i) => (l, i))) clientData = clientData.Replace(label, $"label{i}");
        return Regex.Replace(clientData, @"SetMessageStep\d+", "SetMessageStep");
    }

    [Fact]
    public void The_form_script_checks_each_branch_in_order()
    {
        var id = Guid.Parse("33e59192-a862-f011-877d-000d3a5b7dbc");
        var branches = BusinessRules.Read(Fixture("not-equals")).Branches;

        var clientData = BusinessRules.ClientData(id, branches);

        Assert.Equal(
            "<clientdata><labels></labels><clientcode><![CDATA[function pbl_33e59192a862f011877d000d3a5b7dbc(eventContext){try{var v0=(!Mscrm.BusinessRules.Utility.isNull(eventContext) && typeof eventContext.getFormContext === \"function\") ? eventContext.getFormContext().data.entity : Xrm.Page.data.entity;var v1=v0.attributes.get('deploymenttype');var v2=v0.attributes.get('releasebranch');if (((v1) == undefined || (v1) == null || (v1) === \"\") || ((v2) == undefined || (v2) == null || (v2) === \"\")){return;}var v3=(v1) ? v1.getValue() : null;if((v3) != (0)){v2.controls.forEach(function(c,i){c.setVisible(true);});}else if(true){v2.controls.forEach(function(c,i){c.setVisible(false);});}}catch (e){Mscrm.BusinessRules.ErrorHandlerFactory.getHandler(e, arguments.callee).handleError();}}]]></clientcode></clientdata>",
            clientData);
    }

    [Theory]
    [InlineData("and-or-all-actions", "createdon,modifiedon")]
    [InlineData("recommendation", "")]
    [InlineData("text-equals", "")]
    [InlineData("three-branches", "")]
    [InlineData("lock", "createdon")]
    [InlineData("set-default", "")]
    [InlineData("require-and-set", "")]
    public void Writes_the_form_script_the_designer_saves(string fixture, string dates)
    {
        var designer = File.ReadAllText(Path.Combine(Folder, fixture + ".js"));
        var rule = Guid.Parse(Regex.Match(designer, "pbl_([0-9a-f]{32})").Groups[1].Value);
        var branches = BusinessRules.Read(Fixture(fixture)).Branches;

        var written = BusinessRules.ClientData(rule, branches, dates.Split(',').Contains);

        var labels = (string script) => Regex.Matches(script, "steplabels id='([0-9a-f-]{36})'").Select(m => m.Groups[1].Value).ToList();
        Assert.Equal(ComparableScript(designer, labels(designer)), ComparableScript(written, labels(written)));
    }

    [Fact]
    public void Text_in_the_form_script_is_escaped()
    {
        Assert.Equal("'It\\x27s \\x3c\\x2fscript\\x3e \\u00e9t\\u00e9 \\u0628, e.g. a-b_c'", BusinessRules.JsString("It's </script> été ب, e.g. a-b_c"));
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
        Assert.Equal(BusinessRules.RealTimeMode, rule.GetAttributeValue<OptionSetValue>("mode").Value);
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
    public async Task A_rule_saved_as_background_is_made_real_time()
    {
        await world.ApplyAsync(family, Spec(LargeProjects()));
        var saved = Assert.Single(world.Table("workflow"));
        saved["mode"] = new OptionSetValue(0);

        var step = Assert.Single((await PlanAsync(Spec(LargeProjects()))).Steps);
        Assert.Equal("updateBusinessRule", step.Op);
        Assert.StartsWith("background → real-time", step.Detail);

        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(family, Spec(LargeProjects()))).Outcome);
        Assert.Equal(BusinessRules.RealTimeMode, Assert.Single(world.Table("workflow")).GetAttributeValue<OptionSetValue>("mode").Value);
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
            ["xaml"] = Unreadable,
        });

        var step = Assert.Single((await PlanAsync(Spec(LargeProjects()))).Steps);

        Assert.Equal(("updateBusinessRule", PlanEffect.Destructive), (step.Op, step.Effect));
        Assert.StartsWith("replaces logic table_apply cannot read (Its logic is not one list of conditions.", step.Detail);
    }

    private static BusinessRuleDefinition Everything() => new()
    {
        Name = "Check scores",
        Branches =
        [
            new()
            {
                When = [new() { Column = "new_score", Operator = BusinessRuleOperator.GreaterThan, Value = Value(10) }, new() { Column = "new_due", Operator = BusinessRuleOperator.HasValue }],
                Then =
                [
                    new() { Action = BusinessRuleActionKind.Lock, Column = "new_score" },
                    new() { Action = BusinessRuleActionKind.Require, Column = "new_code" },
                    new() { Action = BusinessRuleActionKind.ShowError, Column = "new_score", Message = "Score must be 10 or less" },
                    new() { Action = BusinessRuleActionKind.SetDefault, Column = "new_score", Value = Value(1) },
                ],
            },
            new()
            {
                Match = BusinessRuleMatch.Any,
                When =
                [
                    new() { Column = "new_contact", Operator = BusinessRuleOperator.NoValue },
                    new() { Column = "new_contact", Operator = BusinessRuleOperator.Equals, Value = Value(new { table = "contact", id = "11111111-2222-3333-4444-555555555555", name = "Test User" }) },
                    new() { Column = "new_score", Operator = BusinessRuleOperator.LessOrEqual, Value = Value(0) },
                ],
                Then = [new() { Action = BusinessRuleActionKind.Unlock, Column = "new_contact" }, new() { Action = BusinessRuleActionKind.Optional, Column = "new_contact" }],
            },
        ],
        Otherwise =
        [
            new()
            {
                Action = BusinessRuleActionKind.Recommend,
                Column = "new_code",
                Message = "Add a code",
                Details = "Projects with a code are easier to find.",
                Apply = [new() { Action = BusinessRuleActionKind.SetValue, Column = "new_code", Value = Value("P-1") }],
            },
            new() { Action = BusinessRuleActionKind.SetValue, Column = "new_due", FromColumn = "new_started" },
        ],
    };

    [Fact]
    public async Task Writes_and_or_conditions_lookups_and_every_action_and_then_plans_nothing()
    {
        var spec = Spec(Everything());

        var step = Assert.Single((await PlanAsync(spec)).Steps);
        Assert.Equal(
            "all forms; if new_score > 10 and new_due has a value: lock new_score, require new_code, show error 'Score must be 10 or less' on new_score, default new_score to 1; else if new_contact is empty or new_contact = contact 'Test User' or new_score ≤ 0: unlock new_contact, make new_contact optional; otherwise: recommend 'Add a code' on new_code (set new_code to 'P-1'), set new_due to new_started; activated",
            step.Detail);

        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(family, spec)).Outcome);
        var rule = Assert.Single(world.Table("workflow"));
        var reading = BusinessRules.Read(rule.GetAttributeValue<string>("xaml"));
        Assert.Empty(reading.Problems);
        Assert.Equal(3, reading.Branches[1].When.Count);
        var clientData = rule.GetAttributeValue<string>("clientdata");
        Assert.Contains("v2.setUtcValue((v5) ? v5.getUtcValue() : null);", clientData);
        Assert.Contains("description='Score&#32;must&#32;be&#32;10&#32;or&#32;less'", clientData);
        Assert.Contains("var v7=(v2) ? v2.getUtcValue() : null;", clientData);
        Assert.Contains("if(((v6) > (10)) && (((v7)) != undefined && ((v7)) != null && ((v7)) !== \"\"))", clientData);

        Assert.Empty((await PlanAsync(spec)).Steps);
    }

    [Fact]
    public async Task Refuses_actions_that_do_not_fit()
    {
        BusinessRuleDefinition With(BusinessRuleAction action) => new()
        {
            Name = "Rule",
            Branches = [new() { When = [new() { Column = "new_code", Operator = BusinessRuleOperator.HasValue }], Then = [action] }],
        };

        async Task<string> Problem(BusinessRuleAction action) =>
            (await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec(With(action))))).Problem.Message;

        Assert.Contains("setValue needs either value or fromColumn", await Problem(new() { Action = BusinessRuleActionKind.SetValue, Column = "new_code" }));
        Assert.Contains("copies new_score (whole number) into new_code (text)", await Problem(new() { Action = BusinessRuleActionKind.SetValue, Column = "new_code", FromColumn = "new_score" }));
        Assert.Contains("message is required for showError", await Problem(new() { Action = BusinessRuleActionKind.ShowError, Column = "new_code" }));
        Assert.Contains("details is required for recommend", await Problem(new() { Action = BusinessRuleActionKind.Recommend, Column = "new_code", Message = "x" }));
        Assert.Contains("only takes setValue actions", await Problem(new() { Action = BusinessRuleActionKind.Recommend, Column = "new_code", Message = "x", Details = "y", Apply = [new() { Action = BusinessRuleActionKind.Hide, Column = "new_code" }] }));
        Assert.Contains("setDefault on new_contact is not supported", await Problem(new() { Action = BusinessRuleActionKind.SetDefault, Column = "new_contact", Value = Value(1) }));
    }

    [Fact]
    public async Task Refuses_greater_than_on_text_and_a_lookup_row_of_another_table()
    {
        BusinessRuleDefinition With(BusinessRuleCondition when) => new()
        {
            Name = "Rule",
            Branches = [new() { When = [when], Then = [new() { Action = BusinessRuleActionKind.Show, Column = "new_code" }] }],
        };

        Assert.Contains("greater and less compare whole number columns", (await Assert.ThrowsAsync<AgentProblemException>(() =>
            PlanAsync(Spec(With(new() { Column = "new_code", Operator = BusinessRuleOperator.GreaterThan, Value = Value("a") }))))).Problem.Message);
        Assert.Contains("new_contact points to contact, not account", (await Assert.ThrowsAsync<AgentProblemException>(() =>
            PlanAsync(Spec(With(new() { Column = "new_contact", Operator = BusinessRuleOperator.Equals, Value = Value(new { table = "account", id = Guid.NewGuid() }) }))))).Problem.Message);
    }

    [Theory]
    [InlineData("new_missing", "equals", 1, "the table has no column new_missing")]
    [InlineData("new_due", "equals", 1, "new_due is a date column; equals and notEquals compare")]
    [InlineData("new_score", "equals", "ten", "the condition on new_score needs a whole number")]
    [InlineData("new_contact", "equals", "x", "the condition on new_contact needs {table, id, name}")]
    [InlineData("new_size", "equals", 2, "new_size has no option with value 2")]
    [InlineData("new_size", "equals", "Large", "the condition on new_size needs a choice value (a whole number)")]
    [InlineData("new_funded", "equals", "yes", "the condition on new_funded needs true or false")]
    public async Task Refuses_conditions_that_do_not_fit_the_column(string column, string op, object value, string message)
    {
        var rule = new BusinessRuleDefinition
        {
            Name = "Rule",
            Branches = [new() { When = [new() { Column = column, Operator = op == "equals" ? BusinessRuleOperator.Equals : BusinessRuleOperator.NotEquals, Value = Value(value) }], Then = [new() { Action = BusinessRuleActionKind.Show, Column = "new_budget" }] }],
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
            Branches = [new() { When = [new() { Column = "new_code", Operator = BusinessRuleOperator.HasValue, Value = Value("x") }], Then = [new() { Action = BusinessRuleActionKind.Show, Column = "new_budget" }] }],
        };
        var setMoney = new BusinessRuleDefinition
        {
            Name = "Rule",
            Branches = [new() { When = [new() { Column = "new_code", Operator = BusinessRuleOperator.HasValue }], Then = [new() { Action = BusinessRuleActionKind.SetValue, Column = "new_budget", Value = Value(5) }] }],
        };

        Assert.Contains("value is not used with hasValue", (await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec(withValue)))).Problem.Message);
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
            ["xaml"] = Unreadable,
        });

        var described = await new SchemaInspector(world).DescribeTableAsync("new_project", 1033, CancellationToken.None);

        var rule = Assert.Single(described.BusinessRules!);
        Assert.Equal("Budget for large projects", rule.Name);
        Assert.Equal(BusinessRuleScope.AllForms, rule.Scope);
        Assert.Equal(2, rule.Branches.Count);
        Assert.Equal(3, Assert.Single(rule.Branches[0].When).Value!.Value.GetInt32());
        Assert.Equal(BusinessRuleActionKind.Hide, Assert.Single(rule.Otherwise!).Action);
        Assert.StartsWith("Recommend setup: Its logic is not one list of conditions.", Assert.Single(described.OtherBusinessRules!));
    }
}
