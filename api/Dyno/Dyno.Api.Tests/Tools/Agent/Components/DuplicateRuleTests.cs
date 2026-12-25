using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;
using Dyno.Api.Tools.Agent;
using Dyno.Api.Tools.Agent.Components.Inspect;
using Dyno.Api.Tools.Agent.Components.Tables;
using Dyno.Api.Tools.Agent.Kernel;
using Xunit;

namespace Dyno.Api.Tests.Tools.Agent.Components;

public sealed class DuplicateRuleTests
{
    private readonly RowWorld world = new();
    private readonly EntityMetadata project;
    private readonly ApplyFamily<TableApplySpec> family = new(TablePlanner.Family, SchemaWorld.Planner());

    public DuplicateRuleTests()
    {
        project = world.Schema.AddTable("new_Project");
        world.Schema.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Email", MaxLength = 100 });
        world.Schema.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Code", MaxLength = 20 });
        world.Schema.AddTable("contact", "Contact", "Contacts", primary: "fullname");
        world.Schema.AddColumn("contact", new StringAttributeMetadata { SchemaName = "emailaddress1", MaxLength = 100 });
        world.OnExecute = request =>
        {
            switch (request)
            {
                case PublishDuplicateRuleRequest publish:
                {
                    var rule = world.Row("duplicaterule", publish.DuplicateRuleId);
                    rule["statecode"] = new OptionSetValue(1);
                    rule["statuscode"] = new OptionSetValue(DuplicateRules.PublishedStatus);
                    var job = world.Add(new Entity("asyncoperation") { ["statecode"] = new OptionSetValue(3), ["statuscode"] = new OptionSetValue(30) });
                    return new PublishDuplicateRuleResponse { Results = new ParameterCollection { ["JobId"] = job.Id } };
                }
                case UnpublishDuplicateRuleRequest unpublish:
                {
                    var rule = world.Row("duplicaterule", unpublish.DuplicateRuleId);
                    rule["statecode"] = new OptionSetValue(0);
                    rule["statuscode"] = new OptionSetValue(0);
                    return new UnpublishDuplicateRuleResponse();
                }
                default:
                    return null;
            }
        };
    }

    private static TableApplySpec Spec(params DuplicateRuleDefinition[] rules) => new()
    {
        Solution = "Core",
        Table = new TableDefinition { SchemaName = "new_Project" },
        DuplicateRules = [.. rules],
    };

    private static DuplicateRuleDefinition SameEmail(bool? published = null) => new()
    {
        Name = "Projects with the same email",
        Conditions =
        [
            new() { Column = "new_email" },
            new() { Column = "new_code", Match = DuplicateMatch.FirstCharacters, Characters = 4, IgnoreBlank = true },
        ],
        Published = published,
    };

    private Task<Plan> PlanAsync(TableApplySpec spec) => SchemaWorld.Planner().PlanAsync(spec, world.Context(), CancellationToken.None);

    [Fact]
    public async Task Creates_and_publishes_a_rule_and_then_plans_nothing()
    {
        var spec = Spec(SameEmail());
        world.Add(new Entity("solutioncomponentdefinition") { ["primaryentityname"] = "duplicaterule", ["solutioncomponenttype"] = 10161 });

        var step = Assert.Single((await PlanAsync(spec)).Steps);
        Assert.Equal(("createDuplicateRule", "Projects with the same email"), (step.Op, step.Target));
        Assert.Equal("new_project ↔ new_project: new_email exact; new_code first characters 4, blanks never match; published", step.Detail);

        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(family, spec)).Outcome);
        var rule = Assert.Single(world.Table("duplicaterule"));
        Assert.Equal(DuplicateRules.PublishedStatus, rule.GetAttributeValue<OptionSetValue>("statuscode").Value);
        Assert.Equal(2, world.Table("duplicaterulecondition").Count);
        Assert.Contains(world.Writes.OfType<AddSolutionComponentRequest>(), a => a.ComponentId == rule.Id && a.ComponentType == 10161);
        Assert.Empty((await PlanAsync(spec)).Steps);

        var described = await new SchemaInspector(world).DescribeTableAsync("new_project", SchemaWorld.English, CancellationToken.None);
        var read = Assert.Single(described.DuplicateRules!);
        Assert.Equal(4, read.Conditions.Single(c => c.Column == "new_code").Characters);
        Assert.Empty((await PlanAsync(Spec(read))).Steps);
    }

    [Fact]
    public async Task Changing_a_published_rule_unpublishes_it_first_and_publishes_it_after()
    {
        await world.ApplyAsync(family, Spec(SameEmail()));
        var changed = Spec(new DuplicateRuleDefinition
        {
            Name = "Projects with the same email",
            MatchingTable = "contact",
            CaseSensitive = true,
            Conditions = [new() { Column = "new_email", MatchingColumn = "emailaddress1" }],
        });

        var step = Assert.Single((await PlanAsync(changed)).Steps);
        Assert.Equal("matching table new_project → contact; case sensitive off → on; conditions new_email = emailaddress1 exact", step.Detail);
        var before = world.Writes.Count;
        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(family, changed)).Outcome);

        var writes = world.Writes.Skip(before).Select(w => w.RequestName).ToList();
        Assert.True(writes.IndexOf("UnpublishDuplicateRule") < writes.IndexOf("Update"));
        Assert.Equal("PublishDuplicateRule", writes.Last(w => w.Contains("DuplicateRule")));
        var condition = Assert.Single(world.Table("duplicaterulecondition"));
        Assert.Equal("emailaddress1", condition.GetAttributeValue<string>("matchingattributename"));
        Assert.Empty((await PlanAsync(changed)).Steps);

        var off = Assert.Single((await PlanAsync(Spec(SameEmail(published: false)))).Steps);
        Assert.EndsWith("unpublish", off.Detail);
    }

    [Theory]
    [InlineData("new_missing", null, null, "new_project has no column new_missing")]
    [InlineData("new_email", "fullname2", "contact", "contact has no column fullname2")]
    [InlineData("new_email", null, "new_nothing", "table new_nothing does not exist")]
    public async Task Refuses_columns_and_tables_that_do_not_exist(string column, string? matchingColumn, string? matchingTable, string message)
    {
        var spec = Spec(new DuplicateRuleDefinition
        {
            Name = "Rule",
            MatchingTable = matchingTable,
            Conditions = [new() { Column = column, MatchingColumn = matchingColumn }],
        });

        var error = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(spec));

        Assert.Contains(message, error.Message);
    }

    [Theory]
    [InlineData(DuplicateMatch.ChoiceValue, "same choice value")]
    [InlineData(DuplicateMatch.ChoiceLabel, "same choice label")]
    public async Task Refuses_choice_operators_Dataverse_rejects_before_writing(DuplicateMatch match, string name)
    {
        var spec = Spec(new DuplicateRuleDefinition { Name = "Rule", Conditions = [new() { Column = "new_code", Match = match }] });

        var error = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(spec));

        Assert.Contains($"match {name} is not accepted", error.Message);
        Assert.Contains("Use exact", error.Message);
        Assert.Empty(world.Writes);
    }

    [Fact]
    public async Task Blocks_a_sixth_published_rule()
    {
        var rules = Enumerable.Range(1, 6)
            .Select(n => new DuplicateRuleDefinition { Name = $"Rule {n}", Conditions = [new() { Column = "new_email" }] })
            .ToArray();

        var plan = await PlanAsync(Spec(rules));

        Assert.Equal(5, plan.Steps.Count(s => s.Kind == PlanStepKind.Run));
        Assert.Contains("more than 5 published duplicate rules", Assert.Single(plan.Steps, s => s.Kind == PlanStepKind.Blocked).Reason);
    }

    [Fact]
    public async Task A_rule_on_a_table_with_duplicate_detection_off_is_blocked_unless_the_spec_turns_it_on()
    {
        project.IsDuplicateDetectionEnabled = new BooleanManagedProperty(false);

        var blocked = Assert.Single((await PlanAsync(Spec(SameEmail()))).Steps);
        Assert.Equal(PlanStepKind.Blocked, blocked.Kind);
        Assert.Contains("Set duplicateDetection to true", blocked.Reason);

        var on = await PlanAsync(new TableApplySpec
        {
            Solution = "Core",
            Table = new TableDefinition { SchemaName = "new_Project", DuplicateDetection = true },
            DuplicateRules = [SameEmail()],
        });
        Assert.Equal(["updateTable", "createDuplicateRule"], on.Steps.Select(s => s.Op));
    }

    [Fact]
    public async Task A_new_table_with_duplicate_rules_gets_duplicate_detection()
    {
        var plan = await PlanAsync(new TableApplySpec
        {
            Solution = "Core",
            Table = new TableDefinition { SchemaName = "new_Site", DisplayName = "Site", PluralName = "Sites" },
            DuplicateRules = [new() { Name = "Same name", Conditions = [new() { Column = "new_name" }] }],
        });

        Assert.Contains("duplicate detection on", plan.Steps[0].Detail);
    }
}
