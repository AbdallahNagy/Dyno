using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Dyno.Api.Tools.Agent;
using Dyno.Api.Tools.Agent.Components.Tables;
using Dyno.Api.Tools.Agent.Kernel;
using Xunit;
using static Dyno.Api.Tests.Tools.Agent.Components.SchemaWorld;

namespace Dyno.Api.Tests.Tools.Agent.Components;

public sealed class TablePlannerTests
{
    private readonly SchemaWorld world = new();

    private static TableApplySpec Spec(
        TableDefinition? table = null,
        List<ColumnDefinition>? columns = null,
        List<KeyDefinition>? keys = null,
        List<ManyToManyDefinition>? manyToMany = null) => new()
    {
        Solution = "Core",
        Table = table ?? new TableDefinition { SchemaName = "new_Project", DisplayName = "Project", PluralName = "Projects" },
        Columns = columns,
        Keys = keys,
        ManyToMany = manyToMany,
    };

    private static ColumnDefinition Col(string name, ColumnType type, string? display = null) =>
        new() { SchemaName = name, Type = type, DisplayName = display ?? name };

    /// <summary>One column of every type, each with settings that differ from the defaults.</summary>
    private static List<ColumnDefinition> EveryType() =>
    [
        new() { SchemaName = "new_Code", Type = ColumnType.Text, DisplayName = "Code", MaxLength = 20, Format = TextFormat.Url, RequiredLevel = RequiredLevel.Required },
        new() { SchemaName = "new_Notes", Type = ColumnType.Memo, DisplayName = "Notes", MaxLength = 5000, Description = "Free text" },
        new() { SchemaName = "new_Count", Type = ColumnType.Integer, DisplayName = "Count", MinValue = 0, MaxValue = 500 },
        new() { SchemaName = "new_Rate", Type = ColumnType.Decimal, DisplayName = "Rate", Precision = 4, MinValue = -1, MaxValue = 1 },
        new() { SchemaName = "new_Score", Type = ColumnType.Float, DisplayName = "Score", Precision = 3 },
        new() { SchemaName = "new_Budget", Type = ColumnType.Money, DisplayName = "Budget", Precision = 2, MinValue = 0, MaxValue = 1_000_000 },
        new() { SchemaName = "new_Active", Type = ColumnType.Boolean, DisplayName = "Active", TrueLabel = "On", FalseLabel = "Off" },
        new() { SchemaName = "new_Start", Type = ColumnType.DateTime, DisplayName = "Start", Behavior = DateBehavior.TimeZoneIndependent },
        new() { SchemaName = "new_Due", Type = ColumnType.DateOnly, DisplayName = "Due", Behavior = DateBehavior.DateOnly },
        new() { SchemaName = "new_Stage", Type = ColumnType.Choice, DisplayName = "Stage", Options = [new() { Label = "Planned" }, new() { Label = "Active" }, new() { Label = "Closed", Value = 7 }] },
        new() { SchemaName = "new_Tags", Type = ColumnType.MultiChoice, DisplayName = "Tags", Options = [new() { Label = "Red" }, new() { Label = "Blue" }] },
        new() { SchemaName = "new_AccountId", Type = ColumnType.Lookup, DisplayName = "Customer", Target = "account" },
        new() { SchemaName = "new_Contract", Type = ColumnType.File, DisplayName = "Contract", MaxSizeInKb = 1024 },
        new() { SchemaName = "new_Photo", Type = ColumnType.Image, DisplayName = "Photo" },
    ];

    // ── A new table ──────────────────────────────────────────────────────────

    [Fact]
    public async Task A_new_table_plans_the_table_then_each_column_in_spec_order()
    {
        world.AddTable("account", primary: "name");

        var plan = await world.PlanAsync(Spec(columns: EveryType()));

        Assert.Equal(
            ["createTable", "createColumn", "createColumn", "createColumn", "createColumn", "createColumn", "createColumn", "createColumn",
             "createColumn", "createColumn", "createColumn", "createColumn", "createLookup", "createColumn", "createColumn"],
            plan.Steps.Select(s => s.Op));
        Assert.Equal("new_project", plan.Steps[0].Target);
        Assert.Equal(EveryType().Select(c => c.SchemaName.ToLowerInvariant()), plan.Steps.Skip(1).Select(s => s.Target));
        Assert.All(plan.Steps, s => Assert.Equal(PlanEffect.Change, s.Effect));
        Assert.Equal(PlanEffect.Change, plan.Effect);
        Assert.Equal(["entity:new_project"], plan.LockKeys);
    }

    [Fact]
    public async Task Every_column_type_is_applied_and_a_second_plan_is_empty()
    {
        world.AddTable("account", primary: "name");
        var spec = Spec(columns: EveryType());

        var result = await world.ApplyAsync(spec);

        Assert.Equal(ApplyOutcome.Applied, result.Outcome);
        Assert.Empty(result.Remaining.Steps);
        Assert.Equal(["new_project", "account"], result.Published);
        Assert.True((await world.PlanAsync(spec)).IsEmpty);

        var code = (StringAttributeMetadata)world.Column("new_project", "new_code");
        Assert.Equal((20, "Url", AttributeRequiredLevel.ApplicationRequired), (code.MaxLength!.Value, code.FormatName.Value, code.RequiredLevel.Value));
        var money = (MoneyAttributeMetadata)world.Column("new_project", "new_budget");
        Assert.Equal((2, 0), (money.Precision!.Value, money.PrecisionSource!.Value));
        var due = (DateTimeAttributeMetadata)world.Column("new_project", "new_due");
        Assert.Equal((DateTimeFormat.DateOnly, "DateOnly"), (due.Format!.Value, due.DateTimeBehavior.Value));
        var stage = (PicklistAttributeMetadata)world.Column("new_project", "new_stage");
        Assert.Equal([100000000, 100000001, 7], stage.OptionSet.Options.Select(o => o.Value!.Value));
        var lookup = (LookupAttributeMetadata)world.Column("new_project", "new_accountid");
        Assert.Equal(["account"], lookup.Targets);
    }

    [Fact]
    public async Task A_new_date_only_column_without_a_behavior_is_date_only_and_a_date_and_time_column_is_user_local()
    {
        var spec = Spec(columns: [Col("new_Due", ColumnType.DateOnly), Col("new_Start", ColumnType.DateTime)]);

        var plan = await world.PlanAsync(spec);
        Assert.Contains("behavior dateOnly", plan.Steps.Single(s => s.Target == "new_due").Detail);
        Assert.Contains("behavior userLocal", plan.Steps.Single(s => s.Target == "new_start").Detail);

        var result = await world.ApplyAsync(spec);

        Assert.Equal(ApplyOutcome.Applied, result.Outcome);
        Assert.Equal("DateOnly", ((DateTimeAttributeMetadata)world.Column("new_project", "new_due")).DateTimeBehavior.Value);
        Assert.Equal("UserLocal", ((DateTimeAttributeMetadata)world.Column("new_project", "new_start")).DateTimeBehavior.Value);
        Assert.True((await world.PlanAsync(spec)).IsEmpty);
    }

    [Fact]
    public async Task An_existing_user_local_date_only_column_is_left_alone_when_the_spec_gives_no_behavior()
    {
        world.AddTable("new_project", primary: "new_name");
        world.AddColumn("new_project", new DateTimeAttributeMetadata(DateTimeFormat.DateOnly) { SchemaName = "new_Due", DateTimeBehavior = DateTimeBehavior.UserLocal });

        var plan = await world.PlanAsync(Spec(new TableDefinition { SchemaName = "new_Project" }, [new() { SchemaName = "new_Due", Type = ColumnType.DateOnly }]));

        Assert.True(plan.IsEmpty);
    }

    [Fact]
    public async Task A_new_table_carries_its_settings_and_the_solution()
    {
        var spec = Spec(new TableDefinition
        {
            SchemaName = "new_Project",
            DisplayName = "Project",
            PluralName = "Projects",
            Ownership = TableOwnership.Organization,
            PrimaryName = new PrimaryNameDefinition { SchemaName = "new_Title", DisplayName = "Title", MaxLength = 200 },
            AuditEnabled = true,
            ChangeTracking = true,
            Notes = true,
        });

        var result = await world.ApplyAsync(spec);

        Assert.Equal(ApplyOutcome.Applied, result.Outcome);
        var create = Assert.Single(world.Writes.OfType<CreateEntityRequest>());
        Assert.Equal("Core", create["SolutionUniqueName"]);
        Assert.Equal(OwnershipTypes.OrganizationOwned, create.Entity.OwnershipType);
        Assert.True(create.HasNotes);
        Assert.False(create.HasActivities);
        Assert.Equal("new_title", world.Tables["new_project"].PrimaryNameAttribute);
        Assert.True((await world.PlanAsync(spec)).IsEmpty);
    }

    [Fact]
    public async Task A_new_table_needs_labels_and_the_publisher_prefix()
    {
        var unnamed = await Assert.ThrowsAsync<AgentProblemException>(() =>
            world.PlanAsync(Spec(new TableDefinition { SchemaName = "new_Project" })));
        Assert.Contains("displayName and table.pluralName", unnamed.Message);

        var wrongPrefix = await Assert.ThrowsAsync<AgentProblemException>(() =>
            world.PlanAsync(Spec(new TableDefinition { SchemaName = "fab_Project", DisplayName = "P", PluralName = "Ps" })));
        Assert.Contains("must start with the publisher prefix 'new_'", wrongPrefix.Message);
    }

    [Fact]
    public async Task A_new_column_needs_a_display_name_and_the_prefix()
    {
        world.AddTable("new_Project");

        var unnamed = await Assert.ThrowsAsync<AgentProblemException>(() =>
            world.PlanAsync(Spec(columns: [new ColumnDefinition { SchemaName = "new_Budget", Type = ColumnType.Money }])));
        Assert.Contains("needs displayName", unnamed.Message);

        var prefix = await Assert.ThrowsAsync<AgentProblemException>(() =>
            world.PlanAsync(Spec(columns: [Col("budget", ColumnType.Money)])));
        Assert.Contains("publisher prefix", prefix.Message);
    }

    [Fact]
    public async Task Step_details_name_every_value_so_the_hash_covers_them()
    {
        var plan = await world.PlanAsync(Spec(columns: [EveryType()[0], EveryType()[5], EveryType()[9]]));

        Assert.Equal("'Project' / 'Projects', ownership user, primary name new_name 'Name' max length 100, notes off, activities off", plan.Steps[0].Detail);
        Assert.Equal("text, 'Code', required required, max length 20, format url", plan.Steps[1].Detail);
        Assert.Equal("money, 'Budget', required none, precision 2, from 0 to 1000000", plan.Steps[2].Detail);
        Assert.Equal("choice, 'Stage', required none, options 100000000 'Planned', 100000001 'Active', 7 'Closed'", plan.Steps[3].Detail);

        var again = await world.PlanAsync(Spec(columns: [EveryType()[0], EveryType()[5], EveryType()[9]]));
        Assert.Equal(plan.Hash, again.Hash);
        var longer = Spec(columns: [new ColumnDefinition { SchemaName = "new_Code", Type = ColumnType.Text, DisplayName = "Code", MaxLength = 21, Format = TextFormat.Url, RequiredLevel = RequiredLevel.Required }]);
        Assert.NotEqual((await world.PlanAsync(longer)).Hash, (await world.PlanAsync(Spec(columns: [EveryType()[0]]))).Hash);
    }

    // ── Existing tables and columns ──────────────────────────────────────────

    [Fact]
    public async Task Columns_the_spec_leaves_out_are_never_removed()
    {
        world.AddTable("new_Project");
        world.AddColumn("new_project", new MoneyAttributeMetadata { SchemaName = "new_Budget" });

        var result = await world.ApplyAsync(Spec(columns: [Col("new_Owner", ColumnType.Text)]));

        Assert.Equal(ApplyOutcome.Applied, result.Outcome);
        Assert.Contains(world.Tables["new_project"].Attributes, a => a.LogicalName == "new_budget");
        Assert.DoesNotContain(world.Writes, r => r.RequestName.StartsWith("Delete", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Only_what_the_spec_gives_is_compared()
    {
        world.AddTable("new_Project", display: "Project", plural: "Projects");
        world.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Code", MaxLength = 50, DisplayName = new Label("Code", English) });

        var plan = await world.PlanAsync(Spec(
            new TableDefinition { SchemaName = "new_Project" },
            [new ColumnDefinition { SchemaName = "new_Code", Type = ColumnType.Text }]));

        Assert.True(plan.IsEmpty);
    }

    [Fact]
    public async Task Labels_are_compared_in_the_base_language_only()
    {
        world.AddTable("new_Project", display: "Project", plural: "Projects");
        var code = world.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Code", MaxLength = 100 });
        code.DisplayName = new Label(new LocalizedLabel("Code", English), new LocalizedLabel[] {new LocalizedLabel("Code", English), new LocalizedLabel("Kennung", German) });
        world.Tables["new_project"].DisplayName = new Label(new LocalizedLabel("Project", English), new LocalizedLabel[] {new LocalizedLabel("Project", English) });

        // German is missing on the table and different on the column: neither is a change.
        var same = await world.PlanAsync(Spec(columns: [Col("new_Code", ColumnType.Text, "Code")]));
        Assert.True(same.IsEmpty);

        var renamed = await world.PlanAsync(Spec(
            new TableDefinition { SchemaName = "new_Project", DisplayName = "Initiative" },
            [Col("new_Code", ColumnType.Text, "Reference")]));
        Assert.Equal(["updateTable", "updateColumn"], renamed.Steps.Select(s => s.Op));
        Assert.Equal("display name 'Project' → 'Initiative'", renamed.Steps[0].Detail);
        Assert.Equal("display name 'Code' → 'Reference'", renamed.Steps[1].Detail);
    }

    [Fact]
    public async Task Labels_are_read_in_the_organizations_base_language()
    {
        world.Client.LanguageCode = German;
        world.AddTable("new_Project");
        var code = world.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Code", MaxLength = 100 });
        code.DisplayName = new Label(new LocalizedLabel("Code", English), new LocalizedLabel[] {new LocalizedLabel("Code", English), new LocalizedLabel("Kennung", German) });

        var table = new TableDefinition { SchemaName = "new_Project" };
        Assert.True((await world.PlanAsync(Spec(table, [Col("new_Code", ColumnType.Text, "Kennung")]))).IsEmpty);
        var plan = await world.PlanAsync(Spec(table, [Col("new_Code", ColumnType.Text, "Code")]));
        Assert.Equal("display name 'Kennung' → 'Code'", Assert.Single(plan.Steps).Detail);
    }

    [Theory]
    [InlineData(40, PlanEffect.Destructive)]
    [InlineData(60, PlanEffect.Change)]
    public async Task Lowering_a_maximum_length_is_destructive_and_raising_it_is_not(int length, PlanEffect effect)
    {
        world.AddTable("new_Project");
        world.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Code", MaxLength = 50 });
        world.AddColumn("new_project", new MemoAttributeMetadata { SchemaName = "new_Notes", MaxLength = 50 });

        var plan = await world.PlanAsync(Spec(columns:
        [
            new() { SchemaName = "new_Code", Type = ColumnType.Text, MaxLength = length },
            new() { SchemaName = "new_Notes", Type = ColumnType.Memo, MaxLength = length },
        ]));

        Assert.Equal(2, plan.Steps.Count);
        Assert.All(plan.Steps, s => Assert.Equal((effect, effect == PlanEffect.Destructive), (s.Effect, s.Detail!.Contains("can be cut", StringComparison.Ordinal))));
    }

    [Fact]
    public async Task Column_updates_reread_the_column_and_send_only_the_named_changes_with_the_solution()
    {
        world.AddTable("new_Project");
        world.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Code", MaxLength = 50, DisplayName = new Label("Code", English) });
        var spec = Spec(columns: [new ColumnDefinition
        {
            SchemaName = "new_Code", Type = ColumnType.Text, MaxLength = 80, RequiredLevel = RequiredLevel.Recommended, AuditEnabled = true, Format = TextFormat.Email,
        }]);

        var plan = await world.PlanAsync(spec);
        Assert.Equal("required none → recommended; audit off → on; max length 50 → 80; format text → email", Assert.Single(plan.Steps).Detail);

        var result = await world.ApplyAsync(spec);

        Assert.Equal(ApplyOutcome.Applied, result.Outcome);
        var update = Assert.Single(world.Writes.OfType<UpdateAttributeRequest>());
        Assert.Equal("Core", update.SolutionUniqueName);
        Assert.True(update.MergeLabels);
        var text = (StringAttributeMetadata)update.Attribute;
        Assert.Equal((80, AttributeRequiredLevel.Recommended, true, "Email"), (text.MaxLength!.Value, text.RequiredLevel.Value, text.IsAuditEnabled.Value, text.FormatName.Value));
        // The SDK message took it, so the Web API stays out.
        Assert.Empty(world.Client.WebCalls);
    }

    [Fact]
    public async Task A_required_level_the_SDK_message_ignores_goes_through_the_Web_API_and_keeps_the_other_changes()
    {
        world.AddTable("new_Project");
        world.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Code", MaxLength = 50 });
        StringAttributeMetadata Code() => (StringAttributeMetadata)world.Column("new_project", "new_code");
        // As Dataverse online does it: the message succeeds and the level stays.
        world.IgnoreRequiredLevel = true;
        world.Client.OnWebApi = (method, _, body) =>
        {
            if (method == HttpMethod.Get) return """{"@odata.context":"x","LogicalName":"new_code","MaxLength":50,"RequiredLevel":{"Value":"None"}}""";
            Assert.Contains("\"@odata.type\":\"#Microsoft.Dynamics.CRM.StringAttributeMetadata\"", body);
            Assert.DoesNotContain("odata.context", body);
            // The definition is the published one, so the new length is lost until it is sent again.
            Code().MaxLength = 50;
            Code().RequiredLevel = new AttributeRequiredLevelManagedProperty(AttributeRequiredLevel.ApplicationRequired);
            return "";
        };

        var result = await world.ApplyAsync(Spec(columns: [new() { SchemaName = "new_Code", Type = ColumnType.Text, MaxLength = 80, RequiredLevel = RequiredLevel.Required }]));

        Assert.Equal(ApplyOutcome.Applied, result.Outcome);
        Assert.Equal((80, AttributeRequiredLevel.ApplicationRequired), (Code().MaxLength!.Value, Code().RequiredLevel.Value));
        Assert.Equal([HttpMethod.Get, HttpMethod.Put], world.Client.WebCalls.Select(c => c.Method));
        Assert.Equal("Core", world.Client.WebCalls[1].Headers!["MSCRM.SolutionUniqueName"]);
    }

    [Fact]
    public async Task Number_date_and_boolean_columns_take_their_own_changes()
    {
        world.AddTable("new_Project");
        world.AddColumn("new_project", new IntegerAttributeMetadata { SchemaName = "new_Count", MinValue = 0, MaxValue = 10 });
        world.AddColumn("new_project", new DecimalAttributeMetadata { SchemaName = "new_Rate", Precision = 2, MinValue = 0, MaxValue = 1 });
        world.AddColumn("new_project", new MoneyAttributeMetadata { SchemaName = "new_Budget", Precision = 2, PrecisionSource = 2, MinValue = 0, MaxValue = 100 });
        world.AddColumn("new_project", new DateTimeAttributeMetadata(DateTimeFormat.DateAndTime) { SchemaName = "new_Start", DateTimeBehavior = DateTimeBehavior.UserLocal });
        world.AddColumn("new_project", new BooleanAttributeMetadata
        {
            SchemaName = "new_Active",
            OptionSet = new BooleanOptionSetMetadata(new OptionMetadata(new Label("Yes", English), 1), new OptionMetadata(new Label("No", English), 0)),
        });
        var spec = Spec(columns:
        [
            new() { SchemaName = "new_Count", Type = ColumnType.Integer, MaxValue = 100 },
            new() { SchemaName = "new_Rate", Type = ColumnType.Decimal, Precision = 5 },
            new() { SchemaName = "new_Budget", Type = ColumnType.Money, Precision = 2 },
            new() { SchemaName = "new_Start", Type = ColumnType.DateOnly, Behavior = DateBehavior.DateOnly },
            new() { SchemaName = "new_Active", Type = ColumnType.Boolean, TrueLabel = "On" },
        ]);

        var plan = await world.PlanAsync(spec);

        Assert.Equal(
            [
                ("updateColumn", "new_count", "max 10 → 100"),
                ("updateColumn", "new_rate", "precision 2 → 5"),
                ("updateColumn", "new_budget", "precision of the currency → 2"),
                ("updateColumn", "new_start", "type datetime → dateonly; behavior userLocal → dateOnly"),
                ("updateOption", "new_active=1", "label 'Yes' → 'On'"),
            ],
            plan.Steps.Select(s => (s.Op, s.Target, s.Detail)));
        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(spec)).Outcome);
        Assert.True((await world.PlanAsync(spec)).IsEmpty);
    }

    [Fact]
    public async Task A_formula_column_takes_only_its_display_name_description_and_auditing()
    {
        world.AddTable("new_Project");
        var total = world.AddColumn("new_project", new DecimalAttributeMetadata { SchemaName = "new_Total", Precision = 2, MinValue = 0, MaxValue = 1000 });
        SchemaWorld.Set(total, "SourceType", 3);
        var changesValues = Spec(columns:
        [
            new() { SchemaName = "new_Total", Type = ColumnType.Decimal, DisplayName = "Grand total", Precision = 4 },
        ]);

        var blocked = Assert.Single((await world.PlanAsync(changesValues)).Steps);
        Assert.Equal(PlanStepKind.Blocked, blocked.Kind);
        Assert.Contains("new_total is a formula column: its definition sets its precision,", blocked.Reason);
        Assert.Contains("only in the Power Apps editor", blocked.Reason);

        var renames = Spec(columns:
        [
            new() { SchemaName = "new_Total", Type = ColumnType.Decimal, DisplayName = "Grand total", Precision = 2 },
        ]);
        var step = Assert.Single((await world.PlanAsync(renames)).Steps);
        Assert.Equal(("updateColumn", "new_total"), (step.Op, step.Target));
        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(renames)).Outcome);
        Assert.Equal("Grand total", world.Column("new_project", "new_total").DisplayName.LocalizedLabels[0].Label);
        Assert.Equal(2, ((DecimalAttributeMetadata)world.Column("new_project", "new_total")).Precision);
        Assert.True((await world.PlanAsync(renames)).IsEmpty);
    }

    [Fact]
    public async Task Table_settings_turn_on_and_off_except_connections_and_queues()
    {
        var spec = Spec(new TableDefinition
        {
            SchemaName = "new_Project",
            DisplayName = "Project",
            PluralName = "Projects",
            AccessTeams = true,
            QuickCreate = true,
            Queues = true,
        });
        var created = Assert.Single((await world.PlanAsync(spec)).Steps);
        Assert.Contains("access teams on, quick create on, queues on, notes off", created.Detail);
        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(spec)).Outcome);
        Assert.True((await world.PlanAsync(spec)).IsEmpty);

        var change = Spec(new TableDefinition { SchemaName = "new_Project", AccessTeams = false, DuplicateDetection = true, Connections = true, MailMerge = false });
        var step = Assert.Single((await world.PlanAsync(change)).Steps);
        Assert.Equal("access teams on → off; duplicate detection off → on; connections off → on", step.Detail);
        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(change)).Outcome);
        Assert.True((await world.PlanAsync(change)).IsEmpty);

        var off = await world.PlanAsync(Spec(new TableDefinition { SchemaName = "new_Project", Queues = false, Connections = false }));
        Assert.Equal(
            ["Connections on new_project cannot be turned off once on.", "Queues on new_project cannot be turned off once on."],
            off.Steps.Select(s => s.Reason).Order());
        var described = await new Dyno.Api.Tools.Agent.Components.Inspect.SchemaInspector(world.Client).DescribeTableAsync("new_project", English, CancellationToken.None);
        Assert.Equal((false, true, true, true, true), (described.Table.AccessTeams, described.Table.QuickCreate, described.Table.DuplicateDetection, described.Table.Connections, described.Table.Queues));
    }

    // ── Status reasons ───────────────────────────────────────────────────────

    private static TableApplySpec Approvals(bool? enforce = true) => Spec(new TableDefinition
    {
        SchemaName = "new_Project",
        DisplayName = "Project",
        PluralName = "Projects",
        StatusReasons =
        [
            new() { Label = "Active", To = ["Submitted"] },
            new() { Label = "Submitted", State = "Active", To = ["Approved", "Rejected"] },
            new() { Label = "Approved", State = "Inactive", To = [] },
            new() { Label = "Rejected", State = "inactive", To = ["1"] },
        ],
        EnforceStatusTransitions = enforce,
    });

    [Fact]
    public async Task Adds_status_reasons_and_enforced_transitions_through_a_temporary_solution_and_then_plans_nothing()
    {
        var spec = Approvals();

        var plan = await world.PlanAsync(spec);

        Assert.Equal(
            [
                ("createTable", "new_project"),
                ("addStatusReason", "statuscode=100000000"),
                ("addStatusReason", "statuscode=100000001"),
                ("addStatusReason", "statuscode=100000002"),
                ("setStatusTransitions", "new_project"),
            ],
            plan.Steps.Select(s => (s.Op, s.Target)));
        Assert.Equal("'Submitted', status Active", plan.Steps[1].Detail);
        Assert.Equal(
            "Active → Submitted; Submitted → Approved, Rejected; Rejected → Active; enforced off → on (through a temporary solution import)",
            plan.Steps[4].Detail);

        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(spec)).Outcome);
        Assert.True(world.Tables["new_project"].EnforceStateTransitions);
        Assert.Equal(
            "<allowedtransitions xmlns=\"http://schemas.microsoft.com/crm/2009/WebServices\"><allowedtransition sourcestatusid=\"100000000\" tostatusid=\"100000001\" /><allowedtransition sourcestatusid=\"100000000\" tostatusid=\"100000002\" /></allowedtransitions>",
            world.StatusReason("new_project", 100000000).TransitionData);
        Assert.Equal("", world.StatusReason("new_project", 100000001).TransitionData);
        Assert.Equal(0, world.StatusReason("new_project", 100000000).State);
        Assert.Equal(1, world.StatusReason("new_project", 100000002).State);

        // Only the table and its statuscode column went into the temporary solution, which is deleted after.
        Assert.Equal([1, 2], world.SolutionComponents.Select(c => c.ComponentType));
        Assert.All(world.SolutionComponents, c => Assert.True(c.DoNotIncludeSubcomponents));
        var temporary = Assert.Single(world.Client.Created, e => e.LogicalName == "solution");
        Assert.StartsWith(StatusReasons.PackagePrefix, temporary.GetAttributeValue<string>("uniquename"));
        Assert.Single(world.Client.Deleted, d => d.Table == "solution");
        Assert.True(Assert.Single(world.Client.Executed.OfType<ExecuteAsyncRequest>()).Request is ImportSolutionRequest { OverwriteUnmanagedCustomizations: true });

        Assert.True((await world.PlanAsync(spec)).IsEmpty);
        var described = await new Dyno.Api.Tools.Agent.Components.Inspect.SchemaInspector(world.Client).DescribeTableAsync("new_project", English, CancellationToken.None);
        Assert.True(described.Table.EnforceStatusTransitions);
        Assert.Equal(["Submitted"], described.Table.StatusReasons!.Single(r => r.Label == "Active").To);
        Assert.Equal("Inactive", described.Table.StatusReasons!.Single(r => r.Label == "Approved").State);
        Assert.True((await world.PlanAsync(Spec(described.Table))).IsEmpty);
    }

    [Fact]
    public async Task Status_reasons_relabel_and_turn_enforcement_off_but_keep_their_status()
    {
        await world.ApplyAsync(Approvals());

        var plan = await world.PlanAsync(Spec(new TableDefinition
        {
            SchemaName = "new_Project",
            StatusReasons = [new() { Label = "Sent for approval", Value = 100000000 }],
            EnforceStatusTransitions = false,
        }));
        Assert.Equal(
            [
                ("updateOption", "statuscode=100000000", "label 'Submitted' → 'Sent for approval'"),
                ("setStatusTransitions", "new_project", "enforced on → off (through a temporary solution import)"),
            ],
            plan.Steps.Select(s => (s.Op, s.Target, s.Detail)));

        var moved = await world.PlanAsync(Spec(new TableDefinition
        {
            SchemaName = "new_Project",
            StatusReasons = [new() { Label = "Approved", State = "Active" }],
        }));
        var blocked = Assert.Single(moved.Steps);
        Assert.Equal(PlanStepKind.Blocked, blocked.Kind);
        Assert.Contains("belongs to status Inactive, which is fixed once created", blocked.Reason);
    }

    [Theory]
    [InlineData("Submitted", "Active", "Approved", "none from 'Active' (1), 'Submitted' (100000000)")]
    [InlineData("Submitted", null, "Approved", "is new; give its state (Active=0, Inactive=1)")]
    [InlineData("Submitted", "Closed", "Approved", "Status 'Closed' does not exist")]
    [InlineData("Submitted", "Active", "Lost", "Status reason 'Lost' does not exist. Status reasons: Active=1, Inactive=2, Submitted=100000000")]
    [InlineData("Submitted", "Active", "Submitted", "cannot move to itself")]
    public async Task Refuses_status_reasons_it_cannot_resolve_or_that_leave_a_row_stuck(string label, string? state, string to, string message)
    {
        var spec = Spec(new TableDefinition
        {
            SchemaName = "new_Project",
            DisplayName = "Project",
            PluralName = "Projects",
            StatusReasons =
            [
                new() { Label = "Active", To = [label] },
                new() { Label = label, State = state, To = to == "Approved" ? [] : [to] },
            ],
            EnforceStatusTransitions = true,
        });

        var error = await Assert.ThrowsAsync<AgentProblemException>(() => world.PlanAsync(spec));

        Assert.Contains(message, error.Message);
    }

    [Fact]
    public async Task Blocks_transitions_on_a_table_that_has_no_state_model()
    {
        world.AddTable("account", "Account", "Accounts", primary: "name");
        world.AddStatus("account");
        SchemaWorld.Set(world.Tables["account"], "IsStateModelAware", false);

        var plan = await world.PlanAsync(Spec(new TableDefinition { SchemaName = "account", EnforceStatusTransitions = true }));

        var step = Assert.Single(plan.Steps);
        Assert.Equal(PlanStepKind.Blocked, step.Kind);
        Assert.Contains("only custom tables and Case do", step.Reason);
    }

    // ── Choices ──────────────────────────────────────────────────────────────

    [Fact]
    public async Task Options_are_matched_by_value_or_label_and_new_ones_take_the_next_free_prefix_value()
    {
        world.AddTable("new_Project");
        world.AddColumn("new_project", new PicklistAttributeMetadata
        {
            SchemaName = "new_Stage",
            OptionSet = Options((100000000, "Planned"), (100000001, "Active"), (5, "Legacy")),
        });
        var spec = Spec(columns: [new ColumnDefinition
        {
            SchemaName = "new_Stage",
            Type = ColumnType.Choice,
            Options = [new() { Label = "Active" }, new() { Label = "Ready", Value = 100000000 }, new() { Label = "Closed" }, new() { Label = "Held", Value = 9 }],
        }]);

        var plan = await world.PlanAsync(spec);

        Assert.Equal(
            [
                ("updateOption", "new_stage=100000000", "label 'Planned' → 'Ready'"),
                ("addOption", "new_stage=100000002", "'Closed'"),
                ("addOption", "new_stage=9", "'Held'"),
            ],
            plan.Steps.Select(s => (s.Op, s.Target, s.Detail)));

        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(spec)).Outcome);
        var options = ((PicklistAttributeMetadata)world.Column("new_project", "new_stage")).OptionSet.Options;
        Assert.Contains(options, o => o.Value == 5);
        Assert.True((await world.PlanAsync(spec)).IsEmpty);
        Assert.All(world.Writes.OfType<InsertOptionValueRequest>(), r => Assert.Equal("Core", r["SolutionUniqueName"]));
    }

    [Fact]
    public async Task A_column_on_a_global_choice_uses_it_and_its_options_are_not_changed_through_the_column()
    {
        world.AddTable("new_Project");
        var global = Options((1, "Low"), (2, "High"));
        global.IsGlobal = true;
        global.Name = "new_priority";
        global.MetadataId = Guid.NewGuid();
        world.GlobalChoices["new_priority"] = global;

        var spec = Spec(columns: [new ColumnDefinition { SchemaName = "new_Priority", Type = ColumnType.Choice, DisplayName = "Priority", GlobalChoice = "new_priority" }]);
        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(spec)).Outcome);
        var created = (PicklistAttributeMetadata)world.Column("new_project", "new_priority");
        Assert.Equal((true, "new_priority"), (created.OptionSet.IsGlobal!.Value, created.OptionSet.Name));
        created.OptionSet = global;
        Assert.True((await world.PlanAsync(spec)).IsEmpty);

        var options = await world.PlanAsync(Spec(columns: [new ColumnDefinition { SchemaName = "new_Priority", Type = ColumnType.Choice, Options = [new() { Label = "Urgent" }] }]));
        var blocked = Assert.Single(options.Steps);
        Assert.Equal(PlanStepKind.Blocked, blocked.Kind);
        Assert.Contains("global choice new_priority", blocked.Reason);
    }

    [Fact]
    public async Task A_missing_global_choice_is_blocked()
    {
        world.AddTable("new_Project");

        var plan = await world.PlanAsync(Spec(columns: [new ColumnDefinition { SchemaName = "new_Priority", Type = ColumnType.Choice, DisplayName = "P", GlobalChoice = "new_nothing" }]));

        var step = Assert.Single(plan.Steps);
        Assert.Equal((PlanStepKind.Blocked, "Global choice new_nothing does not exist. Create it first."), (step.Kind, step.Reason));
    }

    // ── What cannot change ───────────────────────────────────────────────────

    [Fact]
    public async Task Immutable_properties_plan_as_blocked_steps_with_the_reason()
    {
        world.AddTable("account", primary: "name");
        world.AddTable("contact", primary: "fullname");
        world.AddTable("new_Project", user: true);
        world.AddColumn("new_project", new MoneyAttributeMetadata { SchemaName = "new_Budget" });
        world.AddColumn("new_project", new LookupAttributeMetadata { SchemaName = "new_CustomerId", Targets = ["account"] });
        world.AddColumn("new_project", new FileAttributeMetadata { SchemaName = "new_Contract", MaxSizeInKB = 1024 });
        world.AddColumn("new_project", new DateTimeAttributeMetadata(DateTimeFormat.DateOnly) { SchemaName = "new_Due", DateTimeBehavior = DateTimeBehavior.DateOnly });
        world.AddColumn("new_project", new PicklistAttributeMetadata { SchemaName = "new_Stage", OptionSet = Options((1, "A")) });
        world.AddKey("new_project", "new_Code", EntityKeyIndexStatus.Active, "new_name");
        Set(world.Tables["new_project"], "HasNotes", true);

        var plan = await world.PlanAsync(Spec(
            new TableDefinition
            {
                SchemaName = "new_Project",
                Ownership = TableOwnership.Organization,
                Notes = false,
                PrimaryName = new PrimaryNameDefinition { SchemaName = "new_Title" },
            },
            [
                Col("new_Budget", ColumnType.Text),
                new() { SchemaName = "new_CustomerId", Type = ColumnType.Lookup, Target = "contact" },
                new() { SchemaName = "new_Contract", Type = ColumnType.File, MaxSizeInKb = 2048 },
                new() { SchemaName = "new_Due", Type = ColumnType.DateTime },
                new() { SchemaName = "new_Stage", Type = ColumnType.Choice, GlobalChoice = "new_priority" },
            ],
            keys: [new KeyDefinition { SchemaName = "new_Code", Columns = ["new_budget"] }]));

        Assert.All(plan.Steps, step => Assert.Equal(PlanStepKind.Blocked, step.Kind));
        Assert.Equal(PlanEffect.Read, plan.Effect);
        var reasons = plan.Steps.Select(s => s.Reason!).ToList();
        Assert.Contains(reasons, r => r.Contains("ownership of new_project is user and is fixed"));
        Assert.Contains(reasons, r => r.Contains("Notes on new_project cannot be turned off"));
        Assert.Contains(reasons, r => r.Contains("primary name column of new_project is new_name"));
        Assert.Contains(reasons, r => r.Contains("new_budget is a money column; a column's type cannot change"));
        Assert.Contains(reasons, r => r.Contains("new_customerid points to account; a lookup's target is fixed"));
        Assert.Contains(reasons, r => r.Contains("maximum size of file column new_contract is fixed"));
        Assert.Contains(reasons, r => r.Contains("new_due has behavior dateOnly"));
        Assert.Contains(reasons, r => r.Contains("new_stage has its own options; which choice a column uses is fixed"));
        Assert.Contains(reasons, r => r.Contains("Key new_code is on new_name; a key's columns are fixed"));
    }

    [Fact]
    public async Task Date_behavior_changes_only_from_user_local()
    {
        world.AddTable("new_Project");
        world.AddColumn("new_project", new DateTimeAttributeMetadata(DateTimeFormat.DateAndTime) { SchemaName = "new_Start", DateTimeBehavior = DateTimeBehavior.TimeZoneIndependent });

        var plan = await world.PlanAsync(Spec(columns: [new() { SchemaName = "new_Start", Type = ColumnType.DateTime, Behavior = DateBehavior.UserLocal }]));

        Assert.Contains("allows a change only from userLocal", Assert.Single(plan.Steps).Reason);
    }

    [Fact]
    public async Task A_blocked_step_stops_the_apply_where_it_stands_and_says_why()
    {
        world.AddTable("new_Project");
        world.AddColumn("new_project", new MoneyAttributeMetadata { SchemaName = "new_Budget" });

        var result = await world.ApplyAsync(Spec(columns: [Col("new_Owner", ColumnType.Text), Col("new_Budget", ColumnType.Text), Col("new_Later", ColumnType.Text)]));

        Assert.Equal(ApplyOutcome.PartlyApplied, result.Outcome);
        Assert.Equal(AgentFaults.InvalidRequestCode, result.Code);
        Assert.Equal([StepStatus.Done, StepStatus.Unsupported, StepStatus.NotRun], result.Steps.Select(s => s.Status));
        Assert.Equal(["new_budget", "new_later"], result.Remaining.Steps.Select(s => s.Target));
    }

    // ── Managed components ───────────────────────────────────────────────────

    [Fact]
    public async Task A_managed_table_that_is_not_customizable_blocks_every_change()
    {
        var table = world.AddTable("new_Project", display: "Project");
        Set(table, "IsManaged", true);
        table.IsCustomizable = new BooleanManagedProperty(false);

        var plan = await world.PlanAsync(Spec(
            new TableDefinition { SchemaName = "new_Project", DisplayName = "Initiative" },
            [Col("new_Budget", ColumnType.Money)]));

        Assert.Equal(2, plan.Steps.Count);
        Assert.All(plan.Steps, s => Assert.Equal((PlanStepKind.Blocked, "Table new_project is managed and not customizable."), (s.Kind, s.Reason)));
        Assert.True((await world.PlanAsync(Spec(new TableDefinition { SchemaName = "new_Project", DisplayName = "Project" }))).IsEmpty);
    }

    [Fact]
    public async Task Managed_properties_of_a_column_block_the_changes_they_forbid()
    {
        world.AddTable("new_Project");
        var locked = world.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Locked", MaxLength = 10, DisplayName = new Label("Locked", English) });
        locked.IsCustomizable = new BooleanManagedProperty(false);
        var fixedLevel = world.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Level", MaxLength = 10 });
        fixedLevel.RequiredLevel = new AttributeRequiredLevelManagedProperty(AttributeRequiredLevel.None) { CanBeChanged = false };
        var named = world.AddColumn("new_project", new StringAttributeMetadata { SchemaName = "new_Named", MaxLength = 10, DisplayName = new Label("Named", English) });
        named.IsRenameable = new BooleanManagedProperty(false);

        var plan = await world.PlanAsync(Spec(columns:
        [
            new() { SchemaName = "new_Locked", Type = ColumnType.Text, MaxLength = 20 },
            new() { SchemaName = "new_Level", Type = ColumnType.Text, RequiredLevel = RequiredLevel.Required, MaxLength = 20 },
            new() { SchemaName = "new_Named", Type = ColumnType.Text, DisplayName = "Other" },
        ]));

        Assert.Equal(
            [
                ("updateColumn", "new_locked", PlanStepKind.Blocked, "Column new_locked is managed and not customizable."),
                ("updateColumn", "new_level", PlanStepKind.Run, null),
                ("updateColumn", "new_level", PlanStepKind.Blocked, "The required level of new_level cannot be changed (managed property)."),
                ("updateColumn", "new_named", PlanStepKind.Blocked, "new_named cannot be renamed (managed property)."),
            ],
            plan.Steps.Select(s => (s.Op, s.Target, s.Kind, s.Reason)));
        Assert.Equal("max length 10 → 20", plan.Steps[1].Detail);
    }

    // ── Capabilities ─────────────────────────────────────────────────────────

    [Fact]
    public async Task Without_file_storage_file_and_image_columns_are_unsupported_and_the_rest_still_plans()
    {
        world.FileStorage = false;

        var plan = await world.PlanAsync(Spec(columns: [Col("new_Contract", ColumnType.File), Col("new_Code", ColumnType.Text), Col("new_Photo", ColumnType.Image)]));

        Assert.Equal(
            [("createTable", PlanStepKind.Run), ("createColumn", PlanStepKind.Unsupported), ("createColumn", PlanStepKind.Run), ("createColumn", PlanStepKind.Unsupported)],
            plan.Steps.Select(s => (s.Op, s.Kind)));
        Assert.Contains("file storage", plan.Steps[1].Reason);
        Assert.Contains("note attachments", plan.Steps[1].Route);
    }

    // ── Relationships and keys ───────────────────────────────────────────────

    [Fact]
    public async Task Lookups_need_their_target_and_may_point_to_the_new_table_itself()
    {
        var plan = await world.PlanAsync(Spec(columns:
        [
            new() { SchemaName = "new_ParentId", Type = ColumnType.Lookup, DisplayName = "Parent", Target = "new_project" },
            new() { SchemaName = "new_VendorId", Type = ColumnType.Lookup, DisplayName = "Vendor", Target = "new_vendor" },
        ]));

        Assert.Equal(PlanStepKind.Run, plan.Steps[1].Kind);
        Assert.Equal("lookup to new_project, 'Parent', relationship new_new_project_new_project_parentid, required none, behavior referential", plan.Steps[1].Detail);
        Assert.Equal((PlanStepKind.Blocked, "Table new_vendor does not exist. Create it first, then apply this spec again."), (plan.Steps[2].Kind, plan.Steps[2].Reason));
    }

    [Fact]
    public async Task Creates_parental_customer_multi_table_and_autonumber_columns_and_then_plans_nothing()
    {
        world.AddTable("account", "Account", "Accounts", primary: "name");
        world.AddTable("contact", "Contact", "Contacts", primary: "fullname");
        world.AddTable("new_Vendor", "Vendor", "Vendors");
        var spec = Spec(columns:
        [
            new() { SchemaName = "new_ProgramId", Type = ColumnType.Lookup, DisplayName = "Program", Target = "account", RelationshipBehavior = LookupBehavior.Parental },
            new() { SchemaName = "new_CustomerId", Type = ColumnType.Customer, DisplayName = "Customer" },
            new() { SchemaName = "new_PartyId", Type = ColumnType.Lookup, DisplayName = "Party", Targets = ["account", "new_vendor"], RelationshipBehavior = LookupBehavior.RestrictDelete },
            new() { SchemaName = "new_Number", Type = ColumnType.Text, DisplayName = "Number", AutoNumberFormat = "PRJ-{SEQNUM:5}" },
        ]);

        var plan = await world.PlanAsync(spec);
        Assert.Contains(plan.Steps, s => s.Op == "createLookup" && s.Detail!.EndsWith("behavior parental", StringComparison.Ordinal));
        Assert.Contains(plan.Steps, s => s.Op == "createCustomer" && s.Detail!.StartsWith("customer (account or contact), 'Customer', relationships new_account_new_project_customerid, new_contact_new_project_customerid", StringComparison.Ordinal));
        Assert.Contains(plan.Steps, s => s.Op == "createLookup" && s.Detail!.StartsWith("lookup to account, new_vendor, 'Party', relationships new_account_new_project_partyid, new_new_vendor_new_project_partyid", StringComparison.Ordinal));
        Assert.Contains(plan.Steps, s => s.Op == "createColumn" && s.Detail!.Contains("autonumber 'PRJ-{SEQNUM:5}'", StringComparison.Ordinal));

        var result = await world.ApplyAsync(spec);

        Assert.Equal(ApplyOutcome.Applied, result.Outcome);
        var relationships = world.Tables["new_project"].ManyToOneRelationships;
        Assert.Equal(CascadeType.Cascade, relationships.Single(r => r.ReferencingAttribute == "new_programid").CascadeConfiguration.Delete);
        Assert.Equal(2, relationships.Count(r => r.ReferencingAttribute == "new_customerid"));
        Assert.Equal(AttributeTypeCode.Customer, world.Column("new_project", "new_customerid").AttributeType);
        Assert.Equal(["account", "new_vendor"], ((LookupAttributeMetadata)world.Column("new_project", "new_partyid")).Targets);
        Assert.All(relationships.Where(r => r.ReferencingAttribute == "new_partyid"), r => Assert.Equal(CascadeType.Restrict, r.CascadeConfiguration.Delete));
        Assert.Equal("PRJ-{SEQNUM:5}", ((StringAttributeMetadata)world.Column("new_project", "new_number")).AutoNumberFormat);
        Assert.Empty((await world.PlanAsync(spec)).Steps);
    }

    [Fact]
    public async Task Changes_a_lookups_behavior_and_refuses_a_second_parent()
    {
        world.AddTable("account", "Account", "Accounts", primary: "name");
        world.AddTable("contact", "Contact", "Contacts", primary: "fullname");
        var first = Spec(columns:
        [
            new() { SchemaName = "new_AccountId", Type = ColumnType.Lookup, DisplayName = "Account", Target = "account" },
            new() { SchemaName = "new_ContactId", Type = ColumnType.Lookup, DisplayName = "Contact", Target = "contact" },
        ]);
        await world.ApplyAsync(first);
        var parental = Spec(columns:
        [
            new() { SchemaName = "new_AccountId", Type = ColumnType.Lookup, Target = "account", RelationshipBehavior = LookupBehavior.Parental },
        ]);

        var step = Assert.Single((await world.PlanAsync(parental)).Steps);
        Assert.Equal(("updateRelationship", "new_account_new_project_accountid"), (step.Op, step.Target));
        Assert.StartsWith("behavior referential → parental (account → new_project.new_accountid); deleting a account row then deletes its new_project rows", step.Detail);
        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(parental)).Outcome);
        Assert.Equal(CascadeType.Cascade, world.FindRelationship("new_account_new_project_accountid").CascadeConfiguration.Assign);
        Assert.Empty((await world.PlanAsync(parental)).Steps);

        var second = await world.PlanAsync(Spec(columns:
        [
            new() { SchemaName = "new_ContactId", Type = ColumnType.Lookup, Target = "contact", RelationshipBehavior = LookupBehavior.Parental },
        ]));
        var blocked = Assert.Single(second.Steps);
        Assert.Equal(PlanStepKind.Blocked, blocked.Kind);
        Assert.Contains("already has a parental lookup, new_accountid", blocked.Reason);
    }

    [Fact]
    public async Task Adds_a_table_to_a_multi_table_lookup_but_not_to_a_single_table_one()
    {
        world.AddTable("account", "Account", "Accounts", primary: "name");
        world.AddTable("contact", "Contact", "Contacts", primary: "fullname");
        world.AddTable("new_Vendor", "Vendor", "Vendors");
        await world.ApplyAsync(Spec(columns:
        [
            new() { SchemaName = "new_PartyId", Type = ColumnType.Lookup, DisplayName = "Party", Targets = ["account", "contact"] },
            new() { SchemaName = "new_AccountId", Type = ColumnType.Lookup, DisplayName = "Account", Target = "account" },
        ]));
        var more = Spec(columns:
        [
            new() { SchemaName = "new_PartyId", Type = ColumnType.Lookup, Targets = ["account", "contact", "new_vendor"] },
            new() { SchemaName = "new_AccountId", Type = ColumnType.Lookup, Targets = ["account", "contact"] },
        ]);

        var plan = await world.PlanAsync(more);

        var add = plan.Steps.Single(s => s.Op == "addLookupTarget" && s.Kind == PlanStepKind.Run);
        Assert.Equal("new_partyid can also point to new_vendor; relationship new_new_vendor_new_project_partyid, behavior referential", add.Detail);
        Assert.Contains(plan.Steps, s => s.Kind == PlanStepKind.Blocked && s.Reason!.Contains("new_accountid is a lookup to account only"));
        await world.ApplyAsync(Spec(columns: [more.Columns![0]]));
        Assert.Equal(["account", "contact", "new_vendor"], ((LookupAttributeMetadata)world.Column("new_project", "new_partyid")).Targets);
    }

    [Fact]
    public async Task Many_to_many_relationships_and_keys_come_after_the_columns_and_apply_idempotently()
    {
        world.AddTable("contact", primary: "fullname");
        var spec = Spec(
            columns: [Col("new_Code", ColumnType.Text)],
            keys: [new KeyDefinition { SchemaName = "new_ProjectCode", Columns = ["new_code"] }],
            manyToMany: [new ManyToManyDefinition { SchemaName = "new_project_contact", Table = "contact" }]);

        var plan = await world.PlanAsync(spec);
        Assert.Equal(["createTable", "createColumn", "createManyToMany", "createKey"], plan.Steps.Select(s => s.Op));
        Assert.Equal("new_project ↔ contact, intersect table new_project_contact", plan.Steps[2].Detail);
        Assert.Equal("'new_ProjectCode' on new_code; waits for the index", plan.Steps[3].Detail);

        var result = await world.ApplyAsync(spec);

        Assert.Equal(ApplyOutcome.Applied, result.Outcome);
        Assert.Equal("Core", Assert.Single(world.Writes.OfType<CreateEntityKeyRequest>()).SolutionUniqueName);
        Assert.Contains(world.Client.Executed, r => r is RetrieveEntityKeyRequest);
        Assert.True((await world.PlanAsync(spec)).IsEmpty);
    }

    [Fact]
    public async Task A_key_on_a_column_nobody_has_is_a_bad_spec()
    {
        world.AddTable("new_Project");

        var error = await Assert.ThrowsAsync<AgentProblemException>(() =>
            world.PlanAsync(Spec(keys: [new KeyDefinition { SchemaName = "new_Code", Columns = ["new_missing"] }])));

        Assert.Contains("uses new_missing, which new_project does not have", error.Message);
    }

    [Fact]
    public async Task A_failed_key_index_fails_the_step_and_the_next_plan_reactivates_it()
    {
        world.AddTable("new_Project");
        world.KeyBuildsTo = EntityKeyIndexStatus.Failed;
        var spec = Spec(keys: [new KeyDefinition { SchemaName = "new_Code", Columns = ["new_name"] }]);

        var result = await world.ApplyAsync(spec);

        Assert.Equal(ApplyOutcome.Failed, result.Outcome);
        Assert.Contains("index of key new_code failed", result.Message);
        var again = await world.PlanAsync(spec);
        Assert.Equal("reactivateKey", Assert.Single(again.Steps).Op);

        world.KeyBuildsTo = EntityKeyIndexStatus.Active;
        Assert.Equal(ApplyOutcome.Applied, (await world.ApplyAsync(spec)).Outcome);
        Assert.Single(world.Writes.OfType<ReactivateEntityKeyRequest>());
    }

    [Fact]
    public async Task A_key_still_being_built_is_a_warning_not_a_step()
    {
        world.AddTable("new_Project");
        world.AddKey("new_project", "new_Code", EntityKeyIndexStatus.InProgress, "new_name");

        var plan = await world.PlanAsync(Spec(keys: [new KeyDefinition { SchemaName = "new_Code", Columns = ["new_name"] }]));

        Assert.True(plan.IsEmpty);
        Assert.Contains("still being built", Assert.Single(plan.Warnings));
    }

    // ── Spec rules ───────────────────────────────────────────────────────────

    [Theory]
    [InlineData("""{"schemaName":"new_A","type":"integer","maxLength":5}""", "maxLength is only for text and memo columns")]
    [InlineData("""{"schemaName":"new_A","type":"text","maxLength":5000}""", "maxLength must be from 1 to 4000")]
    [InlineData("""{"schemaName":"new_A","type":"choice","options":[{"label":"x"}],"globalChoice":"y"}""", "give options or globalChoice, not both")]
    [InlineData("""{"schemaName":"new_A","type":"choice","options":[{"label":"x","value":1},{"label":"y","value":1}]}""", "value 1 is used twice")]
    [InlineData("""{"schemaName":"new_A","type":"lookup"}""", "target is required")]
    [InlineData("""{"schemaName":"new_A","type":"integer","minValue":1.5}""", "must be a whole number")]
    [InlineData("""{"schemaName":"new_A","type":"money","minValue":5,"maxValue":1}""", "minValue is above maxValue")]
    [InlineData("""{"schemaName":"new_A","type":"datetime","behavior":"dateOnly"}""", "behavior dateOnly needs type dateonly")]
    [InlineData("""{"schemaName":"new_A","type":"decimal","precision":11}""", "precision must be from 0 to 10")]
    [InlineData("""{"schemaName":"new A","type":"text"}""", "must be a schema name")]
    [InlineData("""{"schemaName":"new_A","type":"lookup","targets":["account"]}""", "targets needs two or more tables")]
    [InlineData("""{"schemaName":"new_A","type":"lookup","target":"account","targets":["account","contact"]}""", "give target or targets, not both")]
    [InlineData("""{"schemaName":"new_A","type":"lookup","targets":["account","contact"],"relationshipBehavior":"parental"}""", "multi-table lookup cannot be parental")]
    [InlineData("""{"schemaName":"new_A","type":"text","autoNumberFormat":"INV-1"}""", "needs a sequence number")]
    [InlineData("""{"schemaName":"new_A","type":"integer","autoNumberFormat":"{SEQNUM:4}"}""", "autoNumberFormat is only for text columns")]
    [InlineData("""{"schemaName":"new_A","type":"text","relationshipBehavior":"parental"}""", "relationshipBehavior is only for lookup and customer columns")]
    public void Bad_column_specs_say_what_to_change(string column, string message)
    {
        var spec = new ApplyFamily<TableApplySpec>("table", Planner()).ReadSpec(
            System.Text.Json.JsonDocument.Parse($$"""{"solution":"Core","table":{"schemaName":"new_P"},"columns":[{{column}}]}""").RootElement);

        var error = Assert.Throws<AgentProblemException>(() => TableSpecRules.Validate((TableApplySpec)spec));

        Assert.Contains(message, error.Message);
    }

    [Fact]
    public void An_unknown_column_type_is_refused_when_the_spec_is_read()
    {
        var error = Assert.Throws<AgentProblemException>(() => new ApplyFamily<TableApplySpec>("table", Planner()).ReadSpec(
            System.Text.Json.JsonDocument.Parse("""{"solution":"Core","table":{"schemaName":"new_P"},"columns":[{"schemaName":"new_A","type":"bigint"}]}""").RootElement));

        Assert.Equal(AgentFaults.InvalidRequestCode, error.Problem.Code);
    }

    [Fact]
    public async Task A_solution_that_does_not_exist_or_is_managed_is_refused()
    {
        var missing = await Assert.ThrowsAsync<AgentProblemException>(() => world.PlanAsync(Spec().WithSolution("Nope")));
        Assert.Equal(AgentFaults.NotFoundCode, missing.Problem.Code);

        var managed = await Assert.ThrowsAsync<AgentProblemException>(() => world.PlanAsync(Spec().WithSolution("Managed1")));
        Assert.Contains("is managed", managed.Message);
    }

    [Fact]
    public async Task A_step_that_fails_halfway_is_partly_applied_and_the_same_spec_finishes_the_work()
    {
        var broken = true;
        world.Fail = r => broken && r is CreateAttributeRequest { Attribute.SchemaName: "new_Second" }
            ? FakeAgentClient.Fault(-2147220891, "second is invalid")
            : null;
        var spec = Spec(columns: [Col("new_First", ColumnType.Text), Col("new_Second", ColumnType.Text), Col("new_Third", ColumnType.Text)]);

        var result = await world.ApplyAsync(spec);

        Assert.Equal(ApplyOutcome.PartlyApplied, result.Outcome);
        Assert.Equal(["new_second", "new_third"], result.Remaining.Steps.Select(s => s.Target));
        Assert.Equal(["new_project"], result.Published);

        broken = false;
        var retry = await world.ApplyAsync(spec);
        Assert.Equal(ApplyOutcome.Applied, retry.Outcome);
        Assert.Equal(["new_second", "new_third"], retry.Steps.Select(s => s.Target));
    }
}

internal static class TableSpecTestExtensions
{
    public static TableApplySpec WithSolution(this TableApplySpec spec, string solution) => new()
    {
        Solution = solution,
        Table = spec.Table,
        Columns = spec.Columns,
        Keys = spec.Keys,
        ManyToMany = spec.ManyToMany,
    };
}
