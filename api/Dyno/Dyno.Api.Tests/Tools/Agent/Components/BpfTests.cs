using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;
using Dyno.Api.Tools.Agent;
using Dyno.Api.Tools.Agent.Components.BusinessProcessFlows;
using Dyno.Api.Tools.Agent.Components.Processes;
using Dyno.Api.Tools.Agent.Kernel;
using Xunit;

namespace Dyno.Api.Tests.Tools.Agent.Components;

/// <summary>
/// bpf_apply against designer-made flows (TestFixtures/BusinessProcessFlows) and a fake environment: reading the
/// designer's XAML, writing it back the same way, and the plan for creating, changing and activating a flow.
/// </summary>
public sealed class BpfTests
{
    private static readonly string Folder = Path.Combine(System.AppContext.BaseDirectory, "Tools", "Agent", "TestFixtures", "BusinessProcessFlows");
    private static readonly IApplyFamily Family = new ApplyFamily<BpfApplySpec>(BpfPlanner.Family, new BpfPlanner());
    private readonly RowWorld world = new();

    public BpfTests()
    {
        world.Schema.AddTable("new_Permit", "Permit", "Permits");
        world.Schema.AddColumn("new_permit", new PicklistAttributeMetadata { SchemaName = "new_Status", DisplayName = new Label("Status", 1033) });
        world.Schema.AddColumn("new_permit", new BooleanAttributeMetadata { SchemaName = "new_Urgent", DisplayName = new Label("Urgent", 1033) });
        world.Schema.AddColumn("new_permit", new DateTimeAttributeMetadata { SchemaName = "new_Due", DisplayName = new Label("Due", 1033) });
        world.Schema.AddColumn("new_permit", new LookupAttributeMetadata { SchemaName = "new_ApplicantId", Targets = ["contact"], DisplayName = new Label("Applicant", 1033) });
        world.Schema.AddColumn("new_permit", new ManagedPropertyAttributeMetadata { SchemaName = "new_Odd" });
        world.Schema.AddColumn("new_permit", new PicklistAttributeMetadata
        {
            SchemaName = "new_Kind",
            DisplayName = new Label("Kind", 1033),
            OptionSet = new OptionSetMetadata { Options = { new OptionMetadata(new Label("Building", 1033), 1), new OptionMetadata(new Label("Event", 1033), 2) } },
        });
        world.Schema.AddColumn("new_permit", new IntegerAttributeMetadata { SchemaName = "new_Days", DisplayName = new Label("Days", 1033) });
        world.Schema.AddColumn("new_permit", new DecimalAttributeMetadata { SchemaName = "new_Rate", DisplayName = new Label("Rate", 1033) });
        world.Schema.AddColumn("new_permit", new DoubleAttributeMetadata { SchemaName = "new_Score", DisplayName = new Label("Score", 1033) });
        world.Schema.AddColumn("new_permit", new MoneyAttributeMetadata { SchemaName = "new_Fee", DisplayName = new Label("Fee", 1033) });
        // Activating a flow makes Dataverse name it and create the table that holds each record's progress.
        world.OnExecute = request =>
        {
            if (request is SetStateRequest { State.Value: 1 } state && state.EntityMoniker.LogicalName == "workflow")
            {
                var row = world.Row("workflow", state.EntityMoniker.Id);
                var backing = $"new_bpf_{row.Id:N}";
                row["uniquename"] = backing;
                if (!world.Schema.Tables.ContainsKey(backing)) world.Schema.AddTable(backing, "Permit flow", "Permit flows").MetadataId = Guid.NewGuid();
            }

            return null;
        };
    }

    private static string Fixture(string prefix, string extension) =>
        File.ReadAllText(Directory.GetFiles(Folder, $"{prefix}*{extension}").Single());

    private static BpfApplySpec Spec(string stages = Stages, BpfState? state = null, string? description = null) => new()
    {
        Solution = "Core",
        Name = "Permit review",
        Table = "new_permit",
        Description = description,
        Stages = JsonSerializer.Deserialize<List<BpfStage>>(stages, JsonSerializerOptions.Web),
        State = state,
    };

    private const string Stages = """
        [
          { "name": "Apply", "steps": [ { "column": "new_applicantid", "required": true }, { "column": "new_name" } ] },
          { "name": "Review", "steps": [ { "column": "new_status", "label": "Decide" }, { "column": "new_urgent" } ] },
          { "name": "Close", "steps": [ { "column": "new_due" } ] }
        ]
        """;

    private Task<Plan> PlanAsync(BpfApplySpec spec) => new BpfPlanner().PlanAsync(spec, world.Context(), CancellationToken.None);

    private Entity Flow => world.Table("workflow").Single(w => w.GetAttributeValue<OptionSetValue>("category")?.Value == BpfPlanner.Category);

    [Fact]
    public void Reads_a_linear_designer_flow_saved_with_older_namespaces()
    {
        var reading = BpfXaml.Read(Fixture("Translation_Process", ".xaml"));

        Assert.Empty(reading.Problems);
        Assert.Equal("knowledgearticle", reading.Table);
        Assert.Equal(["Author", "Publish"], reading.Stages.Select(s => s.Name));
        var language = Assert.Single(reading.Stages[0].Steps);
        Assert.Equal(("languagelocaleid", "Set Language", true, "270BD3DB-D9AF-4782-9025-509E298DEC0A"), (language.Column, language.Label, language.Required, language.ClassId));
        Assert.Equal(Guid.Parse("70fd6400-6034-4005-983a-d9b2d47edc26"), language.Id);
        Assert.Equal(Guid.Parse("24c90895-7a93-4851-9856-2da2dd47bf32"), reading.Stages[0].Id);
        Assert.Null(reading.Stages[0].Category);
        Assert.Equal("-1", reading.Stages[1].Category);
        Assert.False(Assert.Single(reading.Stages[1].Steps).Required);
    }

    [Fact]
    public void Reads_the_branches_of_designer_flows()
    {
        var single = BpfXaml.Read(Fixture("New_Process", ".xaml"));
        var two = BpfXaml.Read(Fixture("Expired_Process", ".xaml"));

        Assert.Empty(single.Problems);
        Assert.Empty(two.Problems);
        var review = single.Stages[1];
        var branch = Assert.Single(review.Branches);
        Assert.Equal(("review", 1, "Update Content"), (branch.Column, branch.Value, single.Stages.Single(s => s.Id == branch.Stage).Name));
        Assert.Equal("Publish", single.Stages.Single(s => s.Id == review.Next).Name);
        Assert.Equal([0, 1], two.Stages[0].Branches.Select(b => b.Value));
        Assert.Null(two.Stages[0].Next);
        Assert.Null(two.Stages[2].Next);
    }

    [Theory]
    [InlineData("New_Process", "ab81c1af-1a45-48d9-8133-3edc033dbeef")]
    [InlineData("Expired_Process", "bcd43793-5686-4fd4-b3b4-c0c26d6f7e40")]
    public void Writing_a_branching_flow_back_matches_the_designer(string fixture, string flowId)
    {
        var reading = BpfXaml.Read(Fixture(fixture, ".xaml"));
        var id = Guid.Parse(flowId);

        var again = BpfXaml.Read(BpfXaml.Write(id, "knowledgearticle", reading.Stages, 1033));
        Assert.Empty(again.Problems);
        Assert.Equal(JsonSerializer.Serialize(reading.Stages), JsonSerializer.Serialize(again.Stages));

        var written = JsonNode.Parse(BpfXaml.ClientData(id, "Flow", "", "knowledgearticle", reading.Stages, 1033))!;
        var designer = JsonNode.Parse(Fixture(fixture, ".clientdata.json"))!;
        Assert.Equal(Keys(designer), Keys(written));
        Assert.Equal(Shape(designer), Shape(written));
        Assert.Equal(Scripts(designer), Scripts(written));
        Assert.Equal(Conditions(designer), Conditions(written));
    }

    private static List<string> Scripts(JsonNode root) =>
        Steps(root).Where(s => s["__class"]!.GetValue<string>().StartsWith("CustomJavascriptStep", StringComparison.Ordinal)).Select(s => s["javascript"]!.GetValue<string>()).ToList();

    private static List<string> Conditions(JsonNode root) =>
        Steps(root).Where(s => s["conditionExpression"] is not null).Select(s => s["conditionExpression"]!.ToJsonString()).ToList();

    [Fact]
    public void Writing_a_flow_back_reads_the_same_and_has_the_designer_client_data_shape()
    {
        var reading = BpfXaml.Read(Fixture("Translation_Process", ".xaml"));
        var id = Guid.Parse("bd57803e-0408-44d6-b21d-ae7158ec6555");

        var xaml = BpfXaml.Write(id, "knowledgearticle", reading.Stages, 1033);
        var again = BpfXaml.Read(xaml);

        Assert.Empty(again.Problems);
        Assert.Equal(JsonSerializer.Serialize(reading.Stages), JsonSerializer.Serialize(again.Stages));
        Assert.StartsWith($"<Activity x:Class=\"XrmWorkflow{id:N}\"", xaml);

        var written = JsonNode.Parse(BpfXaml.ClientData(id, "Translation Process", "Translations", "knowledgearticle", reading.Stages, 1033))!;
        var designer = JsonNode.Parse(Fixture("Translation_Process", ".clientdata.json"))!;
        Assert.Equal(Keys(designer), Keys(written));
        Assert.Equal(Shape(designer), Shape(written));
        Assert.Equal("bd57803e-0408-44d6-b21d-ae7158ec6555", written["workflowEntityId"]!.GetValue<string>());
    }

    /// <summary>The property names of the root and of every step, by step class.</summary>
    private static string Keys(JsonNode root)
    {
        var keys = new SortedDictionary<string, string>(StringComparer.Ordinal) { ["root"] = string.Join(",", root.AsObject().Select(p => p.Key).Order(StringComparer.Ordinal)) };
        foreach (var step in Steps(root)) keys[step["__class"]!.GetValue<string>()] = string.Join(",", step.AsObject().Select(p => p.Key).Order(StringComparer.Ordinal));
        return string.Join("\n", keys.Select(k => $"{k.Key}: {k.Value}"));
    }

    /// <summary>The step classes in tree order, with the ids and labels that the flow runs on.</summary>
    private static string Shape(JsonNode root) => string.Join("\n", Steps(root).Select(s =>
        $"{s["__class"]} {s["stageId"]} {s["nextStageId"]} {s["stepStepId"]} {s["dataFieldName"]} {s["isProcessRequired"]} {s["stepLabels"]?["list"]?.ToJsonString()}"));

    private static IEnumerable<JsonNode> Steps(JsonNode node)
    {
        foreach (var child in node["steps"]?["list"]?.AsArray() ?? [])
        {
            yield return child!;
            foreach (var inner in Steps(child!)) yield return inner;
        }
    }

    [Fact]
    public async Task Creates_an_active_flow_turns_flows_on_for_the_table_and_adds_the_progress_table_to_the_solution()
    {
        var plan = await PlanAsync(Spec());
        Assert.Equal(["enableBusinessProcessFlows", "createBpf", "activateBpf"], plan.Steps.Select(s => s.Op));
        Assert.Contains("Apply (new_applicantid*, new_name) → Review (new_status, new_urgent) → Close (new_due)", plan.Steps[1].Detail);

        var result = await world.ApplyAsync(Family, Spec());

        Assert.True(result.Outcome == ApplyOutcome.Applied, JsonSerializer.Serialize(result));
        Assert.True(world.Schema.Tables["new_permit"].IsBusinessProcessEnabled);
        Assert.Equal(4, Flow.GetAttributeValue<OptionSetValue>("category").Value);
        Assert.Equal(0, Flow.GetAttributeValue<OptionSetValue>("businessprocesstype").Value);
        Assert.Equal(1, Flow.GetAttributeValue<OptionSetValue>("statecode").Value);
        var create = world.Executed.OfType<Microsoft.Xrm.Sdk.Messages.CreateRequest>().Single();
        Assert.Equal("Core", create.Parameters["SolutionUniqueName"]);
        var backing = world.Schema.Tables[$"new_bpf_{Flow.Id:N}"];
        Assert.Contains(world.Table("solutioncomponent"), c => (Guid)c["objectid"] == backing.MetadataId && c.GetAttributeValue<OptionSetValue>("componenttype").Value == 1);
        Assert.DoesNotContain(world.Table("solutioncomponent"), c => (Guid)c["objectid"] == world.Schema.Tables["new_permit"].MetadataId);

        var reading = BpfXaml.Read(Flow.GetAttributeValue<string>("xaml"));
        Assert.Empty(reading.Problems);
        Assert.Equal(["Apply", "Review", "Close"], reading.Stages.Select(s => s.Name));
        Assert.Equal(["Applicant", "Name"], reading.Stages[0].Steps.Select(s => s.Label));
        Assert.Equal("Decide", reading.Stages[1].Steps[0].Label);
        Assert.Equal("67fac785-cd58-4f9f-abb3-4b7ddc6ed5ed", reading.Stages[1].Steps[1].ClassId);
        Assert.Equal("new_permit", JsonNode.Parse(Flow.GetAttributeValue<string>("clientdata"))!["primaryEntityName"]!.GetValue<string>());

        Assert.Empty((await PlanAsync(Spec())).Steps);
        Assert.Empty((await PlanAsync(new BpfApplySpec { Solution = "Core", Name = "Permit review", Table = "new_permit" })).Steps);
    }

    [Fact]
    public async Task Planning_a_new_flow_twice_gives_the_same_hash()
    {
        Assert.Equal((await PlanAsync(Spec())).Hash, (await PlanAsync(Spec())).Hash);
    }

    [Fact]
    public async Task Changing_an_active_flow_keeps_stage_and_step_ids_saves_it_in_draft_and_activates_it_again()
    {
        await world.ApplyAsync(Family, Spec());
        var before = BpfXaml.Read(Flow.GetAttributeValue<string>("xaml")).Stages;
        const string changed = """
            [
              { "name": "Apply", "steps": [ { "column": "new_applicantid" }, { "column": "new_name" }, { "column": "new_due", "required": true } ] },
              { "name": "Review", "steps": [ { "column": "new_status" }, { "column": "new_urgent" } ] },
              { "name": "Close", "steps": [ { "column": "new_due" } ] }
            ]
            """;

        var step = Assert.Single((await PlanAsync(Spec(changed))).Steps);
        Assert.Equal("updateBpf", step.Op);
        Assert.Equal(PlanEffect.Change, step.Effect);
        Assert.Contains("changes the steps or branches of Apply;", step.Detail);
        Assert.Contains("deactivated while it is saved", step.Detail);
        var result = await world.ApplyAsync(Family, Spec(changed));

        Assert.Equal(ApplyOutcome.Applied, result.Outcome);
        Assert.Equal(1, Flow.GetAttributeValue<OptionSetValue>("statecode").Value);
        var states = world.Executed.OfType<SetStateRequest>().Select(s => s.State.Value).ToList();
        Assert.Equal([1, 0, 1], states);
        var after = BpfXaml.Read(Flow.GetAttributeValue<string>("xaml")).Stages;
        Assert.Equal(before.Select(s => s.Id), after.Select(s => s.Id));
        Assert.Equal(before[0].Steps[0].Id, after[0].Steps[0].Id);
        Assert.True(after[0].Steps[0].Required, "a step left without required keeps its current setting");
        Assert.Equal("Decide", after[1].Steps[0].Label);
        Assert.Equal("new_due", after[0].Steps[2].ControlId);
        Assert.Equal("new_due1", after[2].Steps[0].ControlId);
        Assert.Equal(before[2].Steps[0].Id, after[2].Steps[0].Id);
        Assert.Empty((await PlanAsync(Spec(changed))).Steps);
    }

    [Fact]
    public async Task Removing_a_stage_is_destructive_and_says_records_there_lose_their_place()
    {
        await world.ApplyAsync(Family, Spec());
        const string shorter = """[ { "name": "Apply", "steps": [ { "column": "new_applicantid" } ] }, { "name": "Close", "steps": [ { "column": "new_due" } ] } ]""";

        var step = Assert.Single((await PlanAsync(Spec(shorter))).Steps);

        Assert.Equal(PlanEffect.Destructive, step.Effect);
        Assert.Contains("removes stage(s) Review", step.Detail);
    }

    [Fact]
    public async Task Draft_leaves_a_new_flow_inactive_and_a_later_state_change_is_its_own_step()
    {
        await world.ApplyAsync(Family, Spec(state: BpfState.Draft));
        Assert.Equal(0, Flow.GetAttributeValue<OptionSetValue>("statecode")?.Value ?? 0);
        Assert.DoesNotContain(world.Executed, r => r is SetStateRequest);

        var step = Assert.Single((await PlanAsync(Spec(state: BpfState.Active))).Steps);
        Assert.Equal("activateBpf", step.Op);
    }

    [Theory]
    [InlineData("""[ { "name": "A", "steps": [ { "column": "new_missing" } ] } ]""", "has no column new_missing")]
    [InlineData("""[ { "name": "A" }, { "name": "a" } ]""", "two stages are named a")]
    [InlineData("""[ { "name": "A", "steps": [ { "column": "new_name" }, { "column": "new_name" } ] } ]""", "appears twice")]
    [InlineData("""[ { "name": "A", "steps": [ { "column": "new_odd" } ] } ]""", "cannot show")]
    [InlineData("[]", "at least one stage")]
    [InlineData("""[ { "name": "A", "steps": [ { "column": "new_name" } ], "branches": [ { "column": "new_kind", "value": 1, "stage": "B" } ] }, { "name": "B" } ]""", "not a step of this stage")]
    [InlineData("""[ { "name": "A", "steps": [ { "column": "new_urgent" } ], "branches": [ { "column": "new_urgent", "value": 1, "stage": "B" } ] }, { "name": "B" } ]""", "new_urgent is a Boolean column; branches test choice, whole number, decimal, float and currency columns only")]
    [InlineData("""[ { "name": "A", "steps": [ { "column": "new_kind" } ], "branches": [ { "column": "new_kind", "value": 7, "stage": "B" } ] }, { "name": "B" } ]""", "7 is not an option of new_kind")]
    [InlineData("""[ { "name": "A", "steps": [ { "column": "new_kind" } ], "branches": [ { "column": "new_kind", "value": 1, "stage": "Z" } ] }, { "name": "B" } ]""", "names no stage Z")]
    [InlineData("""[ { "name": "A" }, { "name": "B", "next": "A" } ]""", "The stages loop: A → B → A")]
    [InlineData("""[ { "name": "A", "end": true }, { "name": "B" } ]""", "No path reaches stage(s) B")]
    [InlineData("""[ { "name": "A", "next": "B", "end": true }, { "name": "B" } ]""", "next or end, not both")]
    public async Task Rejects_specs_it_cannot_write(string stages, string message)
    {
        var problem = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec(stages)));
        Assert.Contains(message, problem.Problem.Message);
    }

    [Fact]
    public async Task Refuses_a_name_that_belongs_to_a_classic_workflow()
    {
        world.Add(new Entity("workflow") { ["name"] = "Permit review", ["type"] = new OptionSetValue(1), ["category"] = new OptionSetValue(0), ["primaryentity"] = "new_permit" });

        var problem = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec()));
        Assert.Contains("not a business process flow", problem.Problem.Message);
    }

    [Fact]
    public async Task Refuses_to_rewrite_a_flow_with_a_condition_it_cannot_write_but_can_still_change_its_state()
    {
        world.Schema.Tables["new_permit"].IsBusinessProcessEnabled = true;
        world.Add(new Entity("workflow")
        {
            ["name"] = "Permit review",
            ["type"] = new OptionSetValue(1),
            ["category"] = new OptionSetValue(4),
            ["businessprocesstype"] = new OptionSetValue(0),
            ["primaryentity"] = "new_permit",
            ["statecode"] = new OptionSetValue(0),
            ["xaml"] = Fixture("Expired_Process", ".xaml").Replace(">Equal<", ">NotEqual<", StringComparison.Ordinal),
        });

        var problem = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec()));
        Assert.Contains("a condition other than a choice column equal to one value or a number column compared with one", problem.Problem.Message);
        var step = Assert.Single((await PlanAsync(new BpfApplySpec { Solution = "Core", Name = "Permit review", Table = "new_permit", State = BpfState.Active })).Steps);
        Assert.Equal("activateBpf", step.Op);
    }

    [Fact]
    public async Task Describe_gives_back_a_spec_that_plans_nothing()
    {
        await world.ApplyAsync(Family, Spec(description: "Permit stages"));

        var described = BpfPlanner.Describe(Flow);
        Assert.Equal("active", described["state"]);
        Assert.Equal($"new_bpf_{Flow.Id:N}", described["progressTable"]);
        var json = JsonSerializer.Serialize(described);
        var spec = JsonSerializer.Deserialize<BpfApplySpec>(json.Replace("\"name\":\"Permit review\"", "\"solution\":\"Core\",\"name\":\"Permit review\""), JsonSerializerOptions.Web)!;

        Assert.Equal(3, spec.Stages!.Count);
        Assert.Empty((await PlanAsync(spec)).Steps);
    }

    private const string Branching = """
        [
          { "name": "Apply", "steps": [ { "column": "new_kind", "required": true } ],
            "branches": [ { "column": "new_kind", "value": 2, "stage": "Event check" } ] },
          { "name": "Site visit", "steps": [ { "column": "new_due" } ], "next": "Decide" },
          { "name": "Event check", "steps": [ { "column": "new_urgent" } ] },
          { "name": "Decide", "steps": [ { "column": "new_status" } ] }
        ]
        """;

    [Fact]
    public async Task Creates_a_branching_flow_that_reads_back_and_describes_to_a_spec_that_plans_nothing()
    {
        var plan = await PlanAsync(Spec(Branching));
        Assert.Contains("Apply (new_kind*) [new_kind = 2 → Event check, else → Site visit]; Site visit (new_due) [→ Decide]", plan.Steps.Single(s => s.Op == "createBpf").Detail);

        var result = await world.ApplyAsync(Family, Spec(Branching));

        Assert.True(result.Outcome == ApplyOutcome.Applied, JsonSerializer.Serialize(result));
        var reading = BpfXaml.Read(Flow.GetAttributeValue<string>("xaml"));
        Assert.Empty(reading.Problems);
        var stages = reading.Stages.ToDictionary(s => s.Name);
        Assert.Equal(stages["Event check"].Id, stages["Apply"].Branches.Single().Stage);
        Assert.Equal(stages["Site visit"].Id, stages["Apply"].Next);
        Assert.Equal(stages["Decide"].Id, stages["Site visit"].Next);
        Assert.Equal(stages["Decide"].Id, stages["Event check"].Next);
        Assert.Null(stages["Decide"].Next);
        var script = Uri.UnescapeDataString(Scripts(JsonNode.Parse(Flow.GetAttributeValue<string>("clientdata"))!).Single());
        Assert.Contains($"if((v2) === (2)){{if (Xrm.Page.ui.process != null) {{Xrm.Page.ui.process.reflow(true,'{stages["Apply"].Id:D}','{stages["Event check"].Id:D}')}};}}", script);
        Assert.Empty((await PlanAsync(Spec(Branching))).Steps);

        var described = JsonSerializer.Serialize(BpfPlanner.Describe(Flow));
        var spec = JsonSerializer.Deserialize<BpfApplySpec>(described.Replace("\"name\":\"Permit review\"", "\"solution\":\"Core\",\"name\":\"Permit review\""), JsonSerializerOptions.Web)!;
        Assert.Equal("Decide", spec.Stages![1].Next);
        Assert.Empty((await PlanAsync(spec)).Steps);

        const string moved = """
            [
              { "name": "Apply", "steps": [ { "column": "new_kind", "required": true } ],
                "branches": [ { "column": "new_kind", "value": 1, "stage": "Site visit" } ], "next": "Event check" },
              { "name": "Site visit", "steps": [ { "column": "new_due" } ], "next": "Decide" },
              { "name": "Event check", "steps": [ { "column": "new_urgent" } ] },
              { "name": "Decide", "steps": [ { "column": "new_status" } ] }
            ]
            """;
        var change = Assert.Single((await PlanAsync(Spec(moved))).Steps);
        Assert.Equal(PlanEffect.Change, change.Effect);
        Assert.Contains("changes the steps or branches of Apply", change.Detail);
    }

    /// <summary>
    /// The Amount_Process fixture comes from a sandbox: Dataverse wrote its client data and form scripts from the XAML
    /// alone. It has every number type and both kinds of stage workflow.
    /// </summary>
    [Fact]
    public void Reads_number_branches_and_stage_workflows()
    {
        var reading = BpfXaml.Read(Fixture("Amount_Process", ".xaml"));

        Assert.Empty(reading.Problems);
        var names = reading.Stages.ToDictionary(s => s.Id, s => s.Name);
        Assert.Equal(
            [
                "new_budget GreaterThan 100000.5 Money Board Review",
                "new_budget LessOrEqual 500 Money Delivery",
                "new_rate GreaterOrEqual 2.75 Decimal Estimate",
                "new_hours NotEquals 40 Integer Score",
                "new_score LessThan 1.125 Float Close",
            ],
            reading.Stages.SelectMany(s => s.Branches).Select(b => FormattableString.Invariant($"{b.Column} {b.Operator} {b.Value} {b.Kind} {names[b.Stage]}")));
        Assert.Equal(
            ["Intake Exit DLC Background log True", "Delivery Enter DLC Enter log False", "Delivery Exit DLC Exit log False"],
            reading.Stages.SelectMany(s => s.Workflows.Select(w => $"{s.Name} {w.On} {w.Name} {w.Background}")));
    }

    [Theory]
    [InlineData("en-US")]
    [InlineData("de-DE")]
    [InlineData("ar-EG")]
    public void Writing_number_branches_and_stage_workflows_back_matches_dataverse_in_every_culture(string culture)
    {
        var before = System.Globalization.CultureInfo.CurrentCulture;
        try
        {
            System.Globalization.CultureInfo.CurrentCulture = new System.Globalization.CultureInfo(culture);
            var original = Fixture("Amount_Process", ".xaml");
            var reading = BpfXaml.Read(original);
            var id = Guid.Parse("f84a8d64-6103-4e36-8df5-2254710479cd");

            Assert.Equal(original, BpfXaml.Write(id, "new_dlcrequest", reading.Stages, 1033));
            var written = JsonNode.Parse(BpfXaml.ClientData(id, "Amount Process", "", "new_dlcrequest", reading.Stages, 1033))!;
            var saved = FirstKeys(JsonDocument.Parse(Fixture("Amount_Process", ".clientdata.json")).RootElement)!;
            Assert.Equal(Keys(saved), Keys(written));
            Assert.Equal(Shape(saved), Shape(written));
            Assert.Equal(Scripts(saved).Select(s => DefaultPath(s, reading.Stages)), Scripts(written));
            Assert.Equal(Conditions(saved), Conditions(written));
            Assert.Equal(Actions(saved), Actions(written));
        }
        finally
        {
            System.Globalization.CultureInfo.CurrentCulture = before;
        }
    }

    /// <summary>
    /// The script Dataverse writes sometimes names the stage of the default path, where the designer's samples and
    /// bpf_apply write '' for it. Only a stage's own next stage counts as its default.
    /// </summary>
    private static string DefaultPath(string script, IReadOnlyList<BpfStageModel> stages)
    {
        foreach (var stage in stages.Where(s => s.Next is not null))
        {
            var call = (string target) => $"else%7bif%20%28Xrm.Page.ui.process%20%21%3d%20null%29%20%7bXrm.Page.ui.process.reflow%28true%2c%27{stage.Id:D}%27%2c%27{target}%27%29";
            script = script.Replace(call(stage.Next!.Value.ToString("D")), call(""), StringComparison.Ordinal);
        }

        return script;
    }

    /// <summary>Dataverse repeats a step's name and description in the client data it writes, which JsonNode refuses.</summary>
    private static JsonNode? FirstKeys(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.Object => new JsonObject(element.EnumerateObject().DistinctBy(p => p.Name).Select(p => KeyValuePair.Create(p.Name, FirstKeys(p.Value)))),
        JsonValueKind.Array => new JsonArray([.. element.EnumerateArray().Select(FirstKeys)]),
        _ => JsonNode.Parse(element.GetRawText()),
    };

    /// <summary>The stage workflows without their step numbers, which Dataverse counts without the script steps.</summary>
    private static List<string> Actions(JsonNode root) =>
        Steps(root).Where(s => s["actionId"] is not null).Select(s => System.Text.RegularExpressions.Regex.Replace(s.ToJsonString(), @"(ActionStep|Step_)\d+", "$1")).ToList();

    [Fact]
    public async Task Number_branches_compare_and_describe_to_a_spec_that_plans_nothing()
    {
        const string stages = """
            [
              { "name": "Apply", "steps": [ { "column": "new_fee", "required": true } ],
                "branches": [
                  { "column": "new_fee", "operator": "greaterThan", "value": 100000.50, "stage": "Board" },
                  { "column": "new_fee", "operator": "equals", "value": 100000.5, "stage": "Close" }
                ], "next": "Check" },
              { "name": "Board", "steps": [ { "column": "new_days" } ], "next": "Close" },
              { "name": "Check", "steps": [ { "column": "new_rate" } ] },
              { "name": "Close", "steps": [ { "column": "new_due" } ] }
            ]
            """;
        var plan = await PlanAsync(Spec(stages));
        Assert.Contains("[new_fee > 100000.5 → Board, new_fee = 100000.5 → Close, else → Check]", plan.Steps.Single(s => s.Op == "createBpf").Detail);
        Assert.Empty(plan.Warnings);

        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(Family, Spec(stages))).Outcome);

        Assert.Empty((await PlanAsync(Spec(stages))).Steps);
        Assert.Empty((await PlanAsync(Spec(stages.Replace("100000.50", "100000.5")))).Steps);
        var spec = SpecOf(BpfPlanner.Describe(Flow));
        Assert.Equal((BpfOperator.GreaterThan, 100000.5m), (spec.Stages![0].Branches![0].Operator!.Value, spec.Stages[0].Branches![0].Value));
        Assert.Empty((await PlanAsync(spec)).Steps);
        var change = Assert.Single((await PlanAsync(Spec(stages.Replace("greaterThan", "greaterOrEqual")))).Steps);
        Assert.Contains("new_fee ≥ 100000.5 → Board", change.Detail);
    }

    private static BpfApplySpec SpecOf(Dictionary<string, object?> described) =>
        JsonSerializer.Deserialize<BpfApplySpec>(JsonSerializer.Serialize(described).Replace("\"name\":\"Permit review\"", "\"solution\":\"Core\",\"name\":\"Permit review\""), JsonSerializerOptions.Web)!;

    private static string Branch(string column, string test) =>
        $$"""[ { "name": "A", "steps": [ { "column": "{{column}}" } ], "branches": [ { "column": "{{column}}", {{test}}, "stage": "B" } ], "end": true }, { "name": "B" } ]""";

    [Theory]
    [InlineData("new_kind", "\"operator\": \"notEquals\", \"value\": 1", "a choice column, which a branch tests with equals only")]
    [InlineData("new_kind", "\"value\": 1.5", "1.5 is not an option of new_kind")]
    [InlineData("new_days", "\"operator\": \"lessThan\", \"value\": 1.5", "a whole number column, so a branch cannot compare it with 1.5")]
    [InlineData("new_days", "\"value\": 3000000000", "cannot compare it with 3000000000")]
    [InlineData("new_due", "\"value\": 1", "new_due is a DateTime column; branches test")]
    [InlineData("new_name", "\"value\": 1", "new_name is a String column; branches test")]
    [InlineData("new_applicantid", "\"value\": 1", "new_applicantid is a Lookup column; branches test")]
    [InlineData("new_fee", "\"value\": 5, \"stage\": \"B\" }, { \"column\": \"new_fee\", \"value\": 5.0", "two branches test new_fee = 5")]
    public async Task Refuses_branches_it_cannot_write(string column, string test, string message)
    {
        var problem = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec(Branch(column, test))));
        Assert.Contains(message, problem.Problem.Message);
    }

    /// <summary>The form script Dataverse writes compares an empty column as 0, so the plan says when that matters.</summary>
    [Theory]
    [InlineData("lessThan", "5", true)]
    [InlineData("lessOrEqual", "0", true)]
    [InlineData("lessThan", "0", false)]
    [InlineData("greaterThan", "5", false)]
    [InlineData("greaterThan", "-5", true)]
    [InlineData("greaterOrEqual", "0", true)]
    [InlineData("notEquals", "5", true)]
    [InlineData("equals", "0", false)]
    public async Task Warns_when_an_empty_column_can_take_a_branch_on_a_form(string comparison, string value, bool warns)
    {
        var stages = Branch("new_fee", $"\"operator\": \"{comparison}\", \"value\": {value}");

        Assert.Equal(warns, (await PlanAsync(Spec(stages))).Warnings.Any(w => w.Contains("a record with an empty new_fee also takes the branch", StringComparison.Ordinal)));
        Assert.Empty((await PlanAsync(Spec(stages.Replace("\"column\": \"new_fee\" } ]", "\"column\": \"new_fee\", \"required\": true } ]")))).Warnings);
    }

    private Entity AddWorkflow(string name, string table = "new_permit", int state = 1, bool onDemand = true, int mode = 1, int category = 0) => world.Add(new Entity("workflow", Guid.NewGuid())
    {
        ["name"] = name,
        ["type"] = new OptionSetValue(1),
        ["category"] = new OptionSetValue(category),
        ["mode"] = new OptionSetValue(mode),
        ["primaryentity"] = table,
        ["statecode"] = new OptionSetValue(state),
        ["ondemand"] = onDemand,
    });

    private static string Linked(string workflows) =>
        $$"""[ { "name": "Apply", "steps": [ { "column": "new_name" } ] }, { "name": "Close", "steps": [ { "column": "new_due" } ]{{workflows}} } ]""";

    private const string EnterAndExit = """, "workflows": [ { "name": "Notify team", "on": "enter" }, { "name": "Archive", "on": "exit" } ]""";

    [Fact]
    public async Task Stage_workflows_are_linked_with_the_settings_that_make_them_run_and_read_back()
    {
        var notify = AddWorkflow("Notify team");
        var archive = AddWorkflow("Archive", mode: 0);
        AddWorkflow("Notify team", table: "contact");
        var plan = await PlanAsync(Spec(Linked(EnterAndExit)));
        Assert.Contains("Close (new_due; on enter runs Notify team; on exit runs Archive)", plan.Steps.Single(s => s.Op == "createBpf").Detail);

        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(Family, Spec(Linked(EnterAndExit)))).Outcome);

        var reading = BpfXaml.Read(Flow.GetAttributeValue<string>("xaml"));
        Assert.Empty(reading.Problems);
        Assert.Equal([(notify.Id, BpfStageEvent.Enter, false), (archive.Id, BpfStageEvent.Exit, true)], reading.Stages[1].Workflows.Select(w => (w.Workflow, w.On, w.Background)));
        Assert.True(Flow.GetAttributeValue<bool>("triggeroncreate"));
        Assert.Equal(1, Flow.GetAttributeValue<OptionSetValue>("processtriggerscope").Value);
        Assert.DoesNotContain(world.Executed.OfType<SetStateRequest>(), s => s.EntityMoniker.Id == notify.Id || s.EntityMoniker.Id == archive.Id);
        Assert.Equal(1, world.Row("workflow", notify.Id).GetAttributeValue<OptionSetValue>("statecode").Value);

        Assert.Empty((await PlanAsync(Spec(Linked(EnterAndExit)))).Steps);
        Assert.Empty((await PlanAsync(SpecOf(BpfPlanner.Describe(Flow)))).Steps);
    }

    [Fact]
    public async Task Leaving_workflows_out_keeps_them_and_an_empty_list_removes_them()
    {
        AddWorkflow("Notify team");
        AddWorkflow("Archive");
        await world.ApplyAsync(Family, Spec(Linked(EnterAndExit)));

        Assert.Empty((await PlanAsync(Spec(Linked("")))).Steps);
        var step = Assert.Single((await PlanAsync(Spec(Linked(", \"workflows\": []")))).Steps);
        Assert.Contains("changes the workflows of Close", step.Detail);
        await world.ApplyAsync(Family, Spec(Linked(", \"workflows\": []")));
        Assert.All(BpfXaml.Read(Flow.GetAttributeValue<string>("xaml")).Stages, s => Assert.Empty(s.Workflows));
    }

    [Fact]
    public async Task A_renamed_workflow_reads_back_by_its_new_name_and_a_deactivated_one_warns()
    {
        var notify = AddWorkflow("Notify team");
        AddWorkflow("Archive");
        await world.ApplyAsync(Family, Spec(Linked(EnterAndExit)));
        world.Row("workflow", notify.Id)["name"] = "Tell the team";

        var spec = SpecOf(BpfPlanner.Describe(Flow, new Dictionary<Guid, string> { [notify.Id] = "Tell the team" }));
        Assert.Equal("Tell the team", spec.Stages![1].Workflows![0].Name);
        Assert.Empty((await PlanAsync(spec)).Steps);

        world.Row("workflow", notify.Id)["statecode"] = new OptionSetValue(0);
        var plan = await PlanAsync(spec);
        Assert.Empty(plan.Steps);
        Assert.Contains("Tell the team, which is not activated", Assert.Single(plan.Warnings));
    }

    [Fact]
    public async Task Turns_on_the_triggers_of_a_flow_that_links_workflows_without_them()
    {
        AddWorkflow("Notify team");
        AddWorkflow("Archive");
        await world.ApplyAsync(Family, Spec(Linked(EnterAndExit)));
        world.Row("workflow", Flow.Id)["triggeroncreate"] = false;
        world.Row("workflow", Flow.Id).Attributes.Remove("processtriggerscope");

        Assert.Contains("turns on the triggers of the stage workflows", Assert.Single((await PlanAsync(Spec(Linked("")))).Steps).Detail);
        await world.ApplyAsync(Family, Spec(Linked("")));

        Assert.True(Flow.GetAttributeValue<bool>("triggeroncreate"));
        Assert.Empty((await PlanAsync(Spec(Linked("")))).Steps);
    }

    [Theory]
    [InlineData("Missing", "there is no classic workflow named Missing")]
    [InlineData("Elsewhere", "workflow Elsewhere runs on contact, not on new_permit")]
    [InlineData("Sleeping", "workflow Sleeping is not activated")]
    [InlineData("Automatic", "workflow Automatic cannot be run on demand")]
    [InlineData("Twin", "2 workflows on new_permit are named Twin")]
    [InlineData("Message", "Message is not a classic workflow")]
    public async Task Refuses_workflows_a_stage_cannot_run(string name, string message)
    {
        AddWorkflow("Elsewhere", table: "contact");
        AddWorkflow("Sleeping", state: 0);
        AddWorkflow("Automatic", onDemand: false);
        AddWorkflow("Twin");
        AddWorkflow("Twin", state: 0);
        AddWorkflow("Message", category: 3);

        var problem = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec(Linked($$""", "workflows": [ { "name": "{{name}}", "on": "enter" } ]"""))));
        Assert.Contains(message, problem.Problem.Message);
    }

    [Fact]
    public async Task Refuses_the_same_workflow_twice_for_one_event()
    {
        AddWorkflow("Notify team");

        var problem = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec(Linked(""", "workflows": [ { "name": "Notify team", "on": "enter" }, { "name": "notify team", "on": "enter" } ]"""))));
        Assert.Contains("given twice for enter", problem.Problem.Message);
    }

    [Theory]
    [InlineData("Event=\"STAGEEXIT\"", "Event=\"PROCESSSTATUSCHANGE\"", "an action other than a classic workflow")]
    [InlineData("x:Key=\"ActionType\">2<", "x:Key=\"ActionType\">0<", "an action other than a classic workflow")]
    [InlineData("WorkflowPropertyType.Money, \"500\"", "WorkflowPropertyType.Money, \"1,500\"", "a condition other than")]
    [InlineData("WorkflowPropertyType.Integer, \"40\"", "WorkflowPropertyType.String, \"40\", \"String\"", "a condition other than")]
    [InlineData(">LessEqual<", ">Null<", "a condition other than")]
    public void Reports_actions_and_conditions_it_cannot_write_back(string from, string to, string problem)
    {
        var xaml = Fixture("Amount_Process", ".xaml");
        Assert.Contains(from, xaml);

        Assert.Contains(BpfXaml.Read(xaml.Replace(from, to, StringComparison.Ordinal)).Problems, p => p.Contains(problem, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Refuses_a_flow_that_branches_more_than_five_times_on_one_path()
    {
        var stages = Enumerable.Range(0, 7).Select(i => i < 6
            ? $$"""{ "name": "S{{i}}", "steps": [ { "column": "new_kind" } ], "branches": [ { "column": "new_kind", "value": 1, "stage": "S{{i + 1}}" } ] }"""
            : $$"""{ "name": "S{{i}}" }""");

        var problem = await Assert.ThrowsAsync<AgentProblemException>(() => PlanAsync(Spec("[" + string.Join(",", stages) + "]")));
        Assert.Contains("branches more than 5 times", problem.Problem.Message);
    }

    [Fact]
    public async Task Order_puts_the_flow_first_among_the_tables_flows_and_then_plans_nothing()
    {
        Entity Other(string name, int order) => world.Add(new Entity("workflow", Guid.NewGuid())
        {
            ["name"] = name,
            ["type"] = new OptionSetValue(1),
            ["category"] = new OptionSetValue(4),
            ["businessprocesstype"] = new OptionSetValue(0),
            ["primaryentity"] = "new_permit",
            ["processorder"] = order,
        });
        var first = Other("Older flow", 1);
        var second = Other("Another flow", 2);
        world.Add(new Entity("workflow", Guid.NewGuid()) { ["name"] = "Elsewhere", ["type"] = new OptionSetValue(1), ["category"] = new OptionSetValue(4), ["primaryentity"] = "contact", ["processorder"] = 1 });
        var ordered = new BpfApplySpec { Solution = "Core", Name = "Permit review", Table = "new_permit", Stages = Spec().Stages, Order = 1 };

        var plan = await PlanAsync(ordered);
        var step = plan.Steps.Single(s => s.Op == "orderBpf");
        Assert.Contains("in order: Permit review, Older flow, Another flow", step.Detail);
        var result = await world.ApplyAsync(Family, ordered);

        Assert.True(result.Outcome == ApplyOutcome.Applied, JsonSerializer.Serialize(result));
        Assert.Equal(1, FlowNamed(ordered.Name).GetAttributeValue<int>("processorder"));
        Assert.Equal(2, world.Row("workflow", first.Id).GetAttributeValue<int>("processorder"));
        Assert.Equal(3, world.Row("workflow", second.Id).GetAttributeValue<int>("processorder"));
        Assert.Equal(1, world.Table("workflow").Single(f => (string)f["name"] == "Elsewhere").GetAttributeValue<int>("processorder"));
        Assert.Empty((await PlanAsync(ordered)).Steps);

        var last = await PlanAsync(new BpfApplySpec { Solution = "Core", Name = "Permit review", Table = "new_permit", Order = 9 });
        Assert.Contains("in order: Older flow, Another flow, Permit review", Assert.Single(last.Steps).Detail);
    }

    private Entity FlowNamed(string name) => world.Table("workflow").Single(f => (string)f["name"] == name);

    [Fact]
    public void Process_apply_points_a_business_process_flow_to_bpf_apply()
    {
        var row = new Entity("workflow") { ["name"] = "Permit review", ["category"] = new OptionSetValue(4), ["primaryentity"] = "new_permit" };

        Assert.Contains("bpf_apply", (string)ProcessPlanner.Describe(row)["note"]!);
    }
}
