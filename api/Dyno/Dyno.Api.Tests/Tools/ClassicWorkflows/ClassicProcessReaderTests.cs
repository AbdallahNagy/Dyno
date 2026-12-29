using System.Text.Json;
using Dyno.Api.Tools.ClassicWorkflows;
using Xunit;
using static Dyno.Api.Tests.Tools.ClassicWorkflows.DefinitionBuilder;

namespace Dyno.Api.Tests.Tools.ClassicWorkflows;

public sealed class ClassicProcessReaderTests
{
    private static List<ClassicStep> Read(string steps, string members = "")
    {
        var reading = ClassicProcessReader.Read(Definition(steps, members));
        Assert.Null(reading.Problem);
        return reading.Steps;
    }

    private static ClassicValue ColumnOf(string steps, string members = "") =>
        Assert.Single(Assert.Single(Read(steps, members)).Columns!).Value;

    // ── What cannot be read never disappears ─────────────────────────────

    [Theory]
    [InlineData("[Something.Else(\"x\")]")]
    [InlineData("[UpdateStep1_1 & \"a\"]")]
    [InlineData("[ neverDeclared ]")]
    public void A_value_that_cannot_be_read_stays_in_its_step(string expression)
    {
        var xaml = Update("UpdateStep1: Rename", Text("x", "UpdateStep1_1"), "UpdateStep1_1")
            .Replace("Value=\"[UpdateStep1_1]\"", $"Value=\"{Escape(expression)}\"");
        var steps = Read(xaml + Simple(2));

        Assert.Equal(["update", "update"], steps.Select(s => s.Type));
        Assert.Equal("Rename", steps[0].Label);
        var column = Assert.Single(steps[0].Columns!);
        Assert.Equal("description", column.Column);
        Assert.Equal("unknown", column.Value.Kind);
        Assert.Equal(expression.Trim('[', ']').Trim(), column.Value.Text);
    }

    [Fact]
    public void An_expression_operator_dyno_does_not_know_is_an_unread_value()
    {
        var value = ColumnOf(Update("UpdateStep1", Expression("Reverse", "\"a\", \"b\"", "UpdateStep1_1"), "UpdateStep1_1"));
        Assert.Equal("unknown", value.Kind);
        Assert.Equal("Reverse(\"a\", \"b\")", value.Text);
    }

    [Fact]
    public void The_readable_parts_of_a_value_are_kept_next_to_the_unread_one()
    {
        var value = ColumnOf(Update(
            "UpdateStep1",
            Get("name", "UpdateStep1_2") + Expression("Mystery", "1", "UpdateStep1_3") + Expression("Add", "\"Dear \", UpdateStep1_2, UpdateStep1_3", "UpdateStep1_1"),
            "UpdateStep1_1", "description", "UpdateStep1_2", "UpdateStep1_3"));
        Assert.Equal("join", value.Kind);
        Assert.Equal(["literal", "column", "unknown"], value.Items!.Select(i => i.Kind));
    }

    [Fact]
    public void A_condition_that_cannot_be_read_keeps_its_branches_and_their_steps()
    {
        var steps = Read(Condition("ConditionStep1", Branch("ConditionBranchStep2", "[odd]", Simple(3)) + Branch("ConditionBranchStep4", "True", Simple(5))));
        var condition = Assert.Single(steps);
        Assert.Equal(["unknown", "always"], condition.Branches!.Select(b => b.Condition!.Kind));
        Assert.Equal(["UpdateStep3", "UpdateStep5"], condition.Branches!.SelectMany(b => b.Steps).Select(s => s.DesignerId));
    }

    [Fact]
    public void The_readable_part_of_a_condition_is_kept_next_to_the_unread_one()
    {
        var content = Get("name", "c1") + Test("Equal", "c1", "\"a\"", "ok1")
            + Reference("EvaluateLogicalCondition", In("LogicalOperator", "And") + In("LeftOperand", "[ok1]") + In("RightOperand", "[mystery]") + Out("Result", "both"))
            + Branch("ConditionBranchStep2", "[both]", Simple(3));
        var condition = Assert.Single(Read(Condition("ConditionStep1", content, ["c1", "ok1", "both"]))).Branches![0].Condition!;
        Assert.Equal("and", condition.Kind);
        Assert.Equal(["test", "unknown"], condition.Items!.Select(i => i.Kind));
    }

    [Fact]
    public void An_unknown_activity_is_a_step_and_shows_every_step_inside_it()
    {
        var nested = Reference("SomethingNew", "", Activities(Simple(2) + Condition("ConditionStep3", Branch("ConditionBranchStep4", "True", Simple(5)))), "SomethingNewStep1: Later");
        var steps = Read(nested + Simple(6));

        Assert.Equal(["unknown", "update"], steps.Select(s => s.Type));
        Assert.Equal("Microsoft.Crm.Workflow.Activities.SomethingNew", steps[0].TypeName);
        Assert.Equal("Later", steps[0].Label);
        Assert.NotNull(steps[0].Line);
        Assert.Equal(["update", "condition"], steps[0].Children!.Select(s => s.Type));
        Assert.Equal("UpdateStep5", steps[0].Children![1].Branches![0].Steps.Single().DesignerId);
        Assert.Equal(5, steps[1].Number);
    }

    [Theory]
    [InlineData("<Parallel>{0}</Parallel>", "Parallel")]
    [InlineData("<TryCatch><TryCatch.Try>{0}</TryCatch.Try></TryCatch>", "TryCatch")]
    [InlineData("<ForEach x:TypeArguments=\"x:Object\"><ActivityAction x:TypeArguments=\"x:Object\">{0}</ActivityAction></ForEach>", "ForEach")]
    [InlineData("<Flowchart><FlowStep>{0}</FlowStep></Flowchart>", "Flowchart")]
    [InlineData("<Switch x:TypeArguments=\"x:Object\"><Switch.Default>{0}</Switch.Default></Switch>", "Switch")]
    [InlineData("<own:Thing xmlns:own=\"clr-namespace:Contoso.Steps;assembly=Contoso\"><own:Thing.Body>{0}</own:Thing.Body></own:Thing>", "Contoso.Steps.Thing")]
    public void An_activity_from_another_source_never_hides_the_steps_below_it(string wrapper, string type)
    {
        var step = Assert.Single(Read(string.Format(System.Globalization.CultureInfo.InvariantCulture, wrapper, Simple(1) + Simple(2))));
        Assert.Equal("unknown", step.Type);
        Assert.Equal(type, step.TypeName);
        Assert.Equal(["UpdateStep1", "UpdateStep2"], step.Children!.Select(s => s.DesignerId));
    }

    [Fact]
    public void A_wrapper_with_several_actions_shows_them_all()
    {
        var step = Assert.Single(Read(Step("ApprovalStep1: Approve", Simple(2) + Simple(3))));
        Assert.Equal("unknown", step.Type);
        Assert.Equal("ApprovalStep", step.TypeName);
        Assert.Equal(["UpdateStep2", "UpdateStep3"], step.Children!.Select(s => s.DesignerId));
    }

    [Fact]
    public void A_designer_step_that_does_nothing_dyno_knows_is_still_a_step()
    {
        var step = Assert.Single(Read(Step("ArchiveStep1: Archive it", Get("name", "ArchiveStep1_1"), "ArchiveStep1_1")));
        Assert.Equal("unknown", step.Type);
        Assert.Equal("ArchiveStep1", step.DesignerId);
        Assert.Equal("Archive it", step.Label);
    }

    [Fact]
    public void Columns_that_no_step_saves_are_shown()
    {
        var step = Assert.Single(Read(Step("UpdateStep1", New("primaryEntity#Temp", "account") + Text("x", "v") + Set("name", "v"), "v")));
        Assert.Equal("unknown", step.Type);
        Assert.Equal("name", Assert.Single(step.Columns!).Column);
        Assert.Equal("UpdateStep1", step.DesignerId);
    }

    [Fact]
    public void Extra_activities_between_branches_are_shown()
    {
        var condition = Assert.Single(Read(Condition("ConditionStep1", Branch("ConditionBranchStep2", "True", Simple(3)) + Simple(4))));
        Assert.Equal("UpdateStep4", Assert.Single(condition.Children!).DesignerId);
    }

    // ── Values ───────────────────────────────────────────────────────────

    [Theory]
    [InlineData("String", "\"Say \"\"hi\"\"\", \"String\"", "text", "Say \"hi\"")]
    [InlineData("OptionSetValue", "\"3\", \"Picklist\"", "choice", "3")]
    [InlineData("Boolean", "\"1\"", "boolean", "true")]
    [InlineData("Integer", "\"42\", \"Integer\"", "integer", "42")]
    [InlineData("Decimal", "\"1.5\", \"Decimal\"", "decimal", "1.5")]
    [InlineData("Money", "\"9.99\", \"Money\"", "money", "9.99")]
    [InlineData("DateTime", "\"2026-01-31T00:00:00\", \"DateTime\"", "date", "2026-01-31T00:00:00")]
    public void Fixed_values_keep_their_type(string property, string parameters, string type, string text)
    {
        var value = ColumnOf(Update("UpdateStep1", Constant(property, parameters, "UpdateStep1_1"), "UpdateStep1_1"));
        Assert.Equal(("literal", type, text), (value.Kind, value.Type, value.Text));
    }

    [Fact]
    public void A_fixed_record_keeps_its_table_id_and_name()
    {
        var value = ColumnOf(Update(
            "UpdateStep1",
            Constant("Guid", "\"{0000000A-0000-4000-8000-000000000001}\", \"UniqueIdentifier\"", "UpdateStep1_2")
            + Constant("EntityReference", "\"systemuser\", \"Sam, \"\"S\"\"\", UpdateStep1_2, \"Lookup\"", "UpdateStep1_3")
            + Constant("EntityReference", "UpdateStep1_3, \"Owner\"", "UpdateStep1_1"),
            "UpdateStep1_1", "ownerid", "UpdateStep1_2", "UpdateStep1_3"));
        Assert.Equal(("lookup", "systemuser", "0000000a-0000-4000-8000-000000000001", "Sam, \"S\""), (value.Kind, value.Table, value.Id, value.Name));
    }

    [Fact]
    public void Several_sources_keep_their_order_and_default()
    {
        var value = ColumnOf(Update(
            "UpdateStep1",
            Get("emailaddress1", "UpdateStep1_2") + Get("emailaddress1", "UpdateStep1_3", "related_primarycontactid#contact", "contact")
            + Text("none", "UpdateStep1_4") + Expression("SelectFirstNonNull", "UpdateStep1_2, UpdateStep1_3, UpdateStep1_4", "UpdateStep1_1"),
            "UpdateStep1_1", "description", "UpdateStep1_2", "UpdateStep1_3", "UpdateStep1_4"));
        Assert.Equal("firstOf", value.Kind);
        Assert.Equal(["primary", "related"], value.Items!.Take(2).Select(i => i.Record!.Kind));
        Assert.Equal(("primarycontactid", "contact"), (value.Items![1].Record!.Via, value.Items![1].Table));
        Assert.Equal("none", value.Items![2].Text);
    }

    [Theory]
    [InlineData("Add")]
    [InlineData("Subtract")]
    [InlineData("Multiply")]
    [InlineData("Divide")]
    public void Changing_a_number_by_an_amount_is_not_shown_as_setting_it(string op)
    {
        var value = ColumnOf(Update(
            "UpdateStep1",
            Get("numberofemployees", "UpdateStep1_2") + Constant("Integer", "\"5\"", "UpdateStep1_3")
            + Expression(op, "UpdateStep1_2, UpdateStep1_3", "UpdateStep1_1", "x:Int32"),
            "UpdateStep1_1", "numberofemployees", "UpdateStep1_2", "UpdateStep1_3"));
        Assert.Equal(("operation", op), (value.Kind, value.Operator));
        Assert.Equal(["column", "literal"], value.Items!.Select(i => i.Kind));
    }

    [Fact]
    public void A_date_moved_by_a_duration_shows_both()
    {
        var value = ColumnOf(Update(
            "UpdateStep1",
            Get("createdon", "UpdateStep1_2") + Expression("Add", "UpdateStep1_2, UpdateStep1_3", "UpdateStep1_1", "s:DateTime"),
            "UpdateStep1_1", "description", "UpdateStep1_2", Duration("UpdateStep1_3", "Days=\"3\" Hours=\"4\" Minutes=\"0\" Months=\"1\" Years=\"2\"")));
        Assert.Equal("operation", value.Kind);
        Assert.Equal(new ClassicDuration(2, 1, 3, 4, 0), value.Items![1].Duration);
    }

    [Theory]
    [InlineData("String", "\"\", \"String\"")]
    [InlineData("DateTime", "\"\", \"DateTime\"")]
    public void An_emptied_column_is_empty_and_not_unread(string property, string parameters) =>
        Assert.Equal("empty", ColumnOf(Update("UpdateStep1", Constant(property, parameters, "UpdateStep1_1"), "UpdateStep1_1")).Kind);

    [Fact]
    public void A_column_whose_variable_is_never_written_is_empty() =>
        Assert.Equal("empty", ColumnOf(Update("UpdateStep1", "", "UpdateStep1_1")).Kind);

    [Fact]
    public void The_time_and_the_record_address_are_named()
    {
        Assert.Equal("now", ColumnOf(Update("UpdateStep1", Expression("RetrieveCurrentTime", "", "UpdateStep1_1", "s:DateTime"), "UpdateStep1_1")).Kind);
        var url = ColumnOf(Update("UpdateStep1", Get("!Process_Custom_Attribute_URL_", "UpdateStep1_1"), "UpdateStep1_1"));
        Assert.Equal(("recordUrl", "primary"), (url.Kind, url.Record!.Kind));
    }

    [Fact]
    public void A_nested_encoded_link_keeps_its_parts_and_the_value_between_them()
    {
        // The designer encodes the text of every constant once, on top of what the message itself encodes.
        var body = "\"&lt;p&gt;&amp;lt;hyperlink&amp;gt;&amp;lt;name&amp;gt;Say &#34;&#34;go&#34;&#34;&amp;lt;/name&amp;gt;&amp;lt;value&amp;gt;\"";
        var value = ColumnOf(Update(
            "UpdateStep1",
            Expression("CustomOperationArguments", "\"CallbackUrl\"", "UpdateStep1_2")
            + Expression("Add", $"{body}, UpdateStep1_2, \"&amp;lt;/value&amp;gt;&amp;lt;/hyperlink&amp;gt;&lt;/p&gt;\"", "UpdateStep1_1"),
            "UpdateStep1_1", "description", "UpdateStep1_2"));
        Assert.Equal("<p>&lt;hyperlink&gt;&lt;name&gt;Say \"go\"&lt;/name&gt;&lt;value&gt;", value.Items![0].Text);
        Assert.Equal(("argument", "CallbackUrl"), (value.Items![1].Kind, value.Items![1].Name));
        Assert.Equal("&lt;/value&gt;&lt;/hyperlink&gt;</p>", value.Items![2].Text);
    }

    [Fact]
    public void A_value_that_grows_with_every_use_does_not_use_up_memory()
    {
        // Each line joins the one before with itself, so the last one would hold 2^60 parts.
        var lines = string.Concat(Enumerable.Range(1, 60).Select(i => Expression("Add", $"v{i - 1}, v{i - 1}", $"v{i}")));
        var value = ColumnOf(Update("UpdateStep1", Get("name", "v0") + lines, "v60", "description", [.. Enumerable.Range(0, 60).Select(i => $"v{i}")]));
        var json = JsonSerializer.Serialize(value, ClassicWorkflowsEndpoints.Json);
        Assert.Contains("too many parts", json);
        Assert.InRange(json.Length, 1, 2_000_000);
    }

    // ── Conditions and waits ─────────────────────────────────────────────

    [Theory]
    [InlineData("LessThan", "\"5\"", 1)]
    [InlineData("On", "\"2026-01-01\"", 1)]
    [InlineData("OnOrBefore", "\"2026-01-01\"", 1)]
    [InlineData("LastXDays", "7", 1)]
    [InlineData("Under", "\"x\"", 1)]
    [InlineData("NotUnder", "\"x\"", 1)]
    [InlineData("In", "New OptionSetValue(1), New OptionSetValue(2)", 2)]
    [InlineData("NotNull", null, 0)]
    public void Every_operator_is_passed_on_with_its_values(string op, string? parameters, int count)
    {
        var content = Get("name", "c1") + Test(op, "c1", parameters, "ok") + Branch("ConditionBranchStep2", "[ok]", Simple(3));
        var test = Assert.Single(Read(Condition("ConditionStep1", content, ["c1", "ok"]))).Branches![0].Condition!;
        Assert.Equal(("test", op), (test.Kind, test.Operator));
        Assert.Equal("name", test.Left!.Column);
        Assert.Equal(count, test.Values!.Count);
        Assert.DoesNotContain(test.Values, v => v.Kind == "unknown");
    }

    [Fact]
    public void Mixed_groups_keep_their_nesting_and_same_groups_become_one_list()
    {
        string Join(string op, string left, string right, string result) =>
            Reference("EvaluateLogicalCondition", In("LogicalOperator", op) + In("LeftOperand", $"[{left}]") + In("RightOperand", $"[{right}]") + Out("Result", result));
        var content = Get("name", "c")
            + string.Concat("abcd".Select(n => Test("Equal", "c", $"\"{n}\"", $"t{n}")))
            + Join("Or", "ta", "tb", "ab") + Join("And", "ab", "tc", "abc") + Join("And", "abc", "td", "all")
            + Branch("ConditionBranchStep2", "[all]", "");
        var branch = Assert.Single(Read(Condition("ConditionStep1", content, ["c", "ta", "tb", "tc", "td", "ab", "abc", "all"]))).Branches!.Single();
        Assert.Equal("and", branch.Condition!.Kind);
        Assert.Equal(["or", "test", "test"], branch.Condition.Items!.Select(i => i.Kind));
        Assert.Empty(branch.Steps);
    }

    [Fact]
    public void Branches_are_named_in_order_and_an_empty_one_stays()
    {
        var content = Get("name", "c") + Test("Equal", "c", "\"a\"", "ok")
            + Branch("ConditionBranchStep2", "[ok]", Simple(3)) + Branch("ConditionBranchStep4", "[ok]", "") + Branch("ConditionBranchStep5", "True", Simple(6));
        var condition = Assert.Single(Read(Condition("ConditionStep1: Check", content, ["c", "ok"])));
        Assert.Equal("Check", condition.Label);
        Assert.Equal(["if", "elseIf", "else"], condition.Branches!.Select(b => b.Kind));
        Assert.Equal([1, 0, 1], condition.Branches!.Select(b => b.Steps.Count));
    }

    [Fact]
    public void A_wait_shows_its_condition_and_each_timeout()
    {
        var postpone = "<mxswa:Postpone x:Key=\"Else\" BlockExecution=\"True\" PostponeUntil=\"[time]\" />";
        var content = Get("statuscode", "c") + Test("Equal", "c", "New OptionSetValue(2)", "ok")
            + Branch("WaitBranchStep2", "[ok]", Simple(3))
            + Expression("RetrieveLastExecutionTime", "", "start", "s:DateTime") + Expression("Add", "start, span", "time", "s:DateTime")
            + Branch("WaitTimeoutStep4", "[DateTime.UtcNow >= time]", Simple(5), postpone);
        var wait = Assert.Single(Read(Condition("WaitStep1", content, ["c", "ok", "start", "time", Duration("span", "Days=\"3\"")], wait: true)));

        Assert.Equal("wait", wait.Type);
        Assert.Equal(["wait", "wait"], wait.Branches!.Select(b => b.Kind));
        Assert.Equal(["test", "after"], wait.Branches!.Select(b => b.Condition!.Kind));
        Assert.Equal(3, wait.Branches![1].Condition!.Values![0].Duration!.Days);
        Assert.Equal(["UpdateStep3", "UpdateStep5"], wait.Branches!.SelectMany(b => b.Steps).Select(s => s.DesignerId));
    }

    [Fact]
    public void A_wait_until_a_date_shows_the_date()
    {
        var content = Get("scheduledend", "time") + Branch("WaitTimeoutStep2", "[DateTime.UtcNow >= time]", Simple(3));
        var condition = Assert.Single(Read(Condition("WaitStep1", content, ["time"], wait: true))).Branches![0].Condition!;
        Assert.Equal(("until", "scheduledend"), (condition.Kind, condition.Values![0].Column));
    }

    [Fact]
    public void A_value_one_branch_wrote_is_not_taken_for_the_value_in_another()
    {
        var set = "<Assign x:TypeArguments=\"x:Object\" To=\"[shared]\" Value=\"changed\" />";
        string Use(int n) => Update($"UpdateStep{n}", "", "own").Replace("Value=\"[own]\"", "Value=\"[shared]\"");
        var steps = Read(Step(
            "",
            Text("first", "shared") + Condition("ConditionStep1", Branch("ConditionBranchStep2", "[a]", set + Use(3)) + Branch("ConditionBranchStep4", "True", Use(5))) + Use(6),
            "shared"));
        ClassicValue Column(ClassicStep step) => step.Columns!.Single().Value;
        Assert.Equal("changed", Column(steps[0].Branches![0].Steps[0]).Text);
        Assert.Equal("first", Column(steps[0].Branches![1].Steps[0]).Text);
        Assert.Equal("unknown", Column(steps[1]).Kind);
    }

    // ── Steps ────────────────────────────────────────────────────────────

    private static string CreateTask(int number, string set = "") => Step(
        $"CreateStep{number}",
        New($"CreateStep{number}_localParameter#Temp", "task", "CreatedEntities") + set
        + $"<mxswa:CreateEntity EntityId=\"{{x:Null}}\" DisplayName=\"CreateStep{number}\" Entity=\"[CreatedEntities(&quot;CreateStep{number}_localParameter#Temp&quot;)]\" EntityName=\"task\" />"
        + $"<Assign x:TypeArguments=\"mxs:Entity\" To=\"[CreatedEntities(&quot;CreateStep{number}_localParameter&quot;)]\" Value=\"[CreatedEntities(&quot;CreateStep{number}_localParameter#Temp&quot;)]\" />");

    [Fact]
    public void A_later_step_names_the_step_that_created_its_record()
    {
        var steps = Read(CreateTask(1) + Update(
            "UpdateStep2",
            Get("activityid", "UpdateStep2_1", "CreateStep1_localParameter", "task").Replace("InputEntities", "CreatedEntities"),
            "UpdateStep2_1"));
        Assert.Equal(("create", "task"), (steps[0].Type, steps[0].Table));
        Assert.Empty(steps[0].Columns!);
        var record = steps[1].Columns!.Single().Value.Record!;
        Assert.Equal(("step", 1), (record.Kind, record.Step));
    }

    [Fact]
    public void Outputs_of_a_custom_step_are_named_where_they_are_used()
    {
        var custom = Step(
            "CustomActivityStep1: Add up",
            "<mxswa:ActivityReference AssemblyQualifiedName=\"Contoso.Steps.Total, Contoso.Steps, Version=1.2.0.0, Culture=neutral, PublicKeyToken=null\" DisplayName=\"CustomActivityStep1: Add up\">"
            + "<mxswa:ActivityReference.Arguments>" + In("Percent", "15", "x:Decimal") + "<x:Null x:Key=\"Unused\" />" + Out("Total", "CustomActivityStep1_Total_localParameter", "x:Decimal")
            + "</mxswa:ActivityReference.Arguments></mxswa:ActivityReference>");
        var steps = Read("<Sequence><Sequence.Variables><Variable x:TypeArguments=\"x:Decimal\" Name=\"CustomActivityStep1_Total_localParameter\" /></Sequence.Variables>"
            + custom + Update("UpdateStep2", "", "UpdateStep2_1").Replace("Value=\"[UpdateStep2_1]\"", "Value=\"[CustomActivityStep1_Total_localParameter]\"") + "</Sequence>");

        Assert.Equal(("custom", "Contoso.Steps.Total", "Contoso.Steps", "1.2.0.0"), (steps[0].Type, steps[0].ActivityName, steps[0].AssemblyName, steps[0].AssemblyVersion));
        Assert.Equal(["Percent", "Unused"], steps[0].Inputs!.Select(i => i.Name));
        Assert.Equal(["literal", "empty"], steps[0].Inputs!.Select(i => i.Value!.Kind));
        Assert.Equal(("Total", "decimal"), (steps[0].Outputs!.Single().Name, steps[0].Outputs!.Single().Type));
        var value = steps[1].Columns!.Single().Value;
        Assert.Equal(("output", 1, "Total"), (value.Kind, value.Step, value.Name));
    }

    [Fact]
    public void An_email_from_a_template_names_the_template_and_its_record()
    {
        var step = Assert.Single(Read(Step(
            "SendEmailStep1",
            New("SendEmailStep1_localParameter#Temp", "email", "CreatedEntities") + Get("primarycontactid", "to")
            + Constant("PartyList", "to", "list") + Set("to", "list", "SendEmailStep1_localParameter#Temp", "email", "CreatedEntities")
            + "<mxswa:SendEmailFromTemplate EntityId=\"{x:Null}\" DisplayName=\"SendEmailStep1\" Entity=\"[CreatedEntities(&quot;SendEmailStep1_localParameter#Temp&quot;)]\" RegardingId=\"[InputEntities(&quot;primaryEntity&quot;).Id]\" RegardingType=\"account\" TemplateId=\"0000000a-0000-4000-8000-000000000002\" />",
            "to", "list")));
        Assert.Equal(("sendEmail", "0000000a-0000-4000-8000-000000000002", "primary"), (step.Type, step.Template!.Id, step.Record!.Kind));
        var recipients = step.Columns!.Single().Value;
        Assert.Equal("list", recipients.Kind);
        Assert.Equal("primarycontactid", recipients.Items!.Single().Column);
    }

    [Theory]
    [InlineData("Succeeded", "succeeded")]
    [InlineData("Canceled", "canceled")]
    [InlineData("SomethingElse", null)]
    public void A_stop_step_shows_its_result_and_message(string status, string? expected)
    {
        var step = Assert.Single(Read(Step(
            "StopWorkflowStep1",
            Text("Done.", "m") + $"<TerminateWorkflow DisplayName=\"StopWorkflowStep1\" Exception=\"[New Microsoft.Xrm.Sdk.InvalidPluginExecutionException(Microsoft.Xrm.Sdk.OperationStatus.{status})]\" Reason=\"[DirectCast(m, System.String)]\" />",
            "m")));
        Assert.Equal(("stop", expected, "Done."), (step.Type, step.StopStatus, step.Message!.Text));
    }

    [Fact]
    public void An_action_fills_its_output_in_a_step_of_its_own()
    {
        var steps = Read(
            Step(
                "AssignOutputArgumentStep1: Return it",
                Text("yes", "v") + "<Assign x:TypeArguments=\"x:String\" To=\"[Answer]\" Value=\"[v.ToString()]\" />", "v"),
            Argument("Answer", "x:String", "Output"));
        var step = Assert.Single(steps);
        Assert.Equal(("setArgument", "Answer", "yes", "Return it"), (step.Type, step.ArgumentName, step.Value!.Text, step.Label));
    }

    [Theory]
    [InlineData("Stage")]
    [InlineData("StageComposite")]
    public void Steps_inside_a_stage_stay_inside_it(string activity)
    {
        var stage = Assert.Single(Read(Reference(activity, "", Activities(Simple(2) + Simple(3)), "StageStep1: Qualify")));
        Assert.Equal(("stage", "Qualify"), (stage.Type, stage.Label));
        Assert.Null(stage.Number);
        Assert.Equal([1, 2], stage.Children!.Select(s => s.Number!.Value));
    }

    [Fact]
    public void A_stage_written_as_a_plain_sequence_is_a_stage_too()
    {
        var stage = Assert.Single(Read(Step("StageStep1: Close", Simple(2))));
        Assert.Equal(("stage", "Close"), (stage.Type, stage.Label));
        Assert.Single(stage.Children!);
    }

    [Fact]
    public void Steps_written_for_an_older_version_are_read()
    {
        var xaml = Definition(Condition("ConditionStep1", Get("name", "c") + Test("Equal", "c", "\"a\"", "ok") + Branch("ConditionBranchStep2", "[ok]", Simple(3)), ["c", "ok"]))
            .Replace("Version=9.0.0.0", "Version=5.0.0.0");
        var reading = ClassicProcessReader.Read(xaml);
        Assert.Equal("test", reading.Steps.Single().Branches!.Single().Condition!.Kind);
        Assert.DoesNotContain(reading.AllSteps(), s => s.Type == "unknown");
    }

    // ── Arguments and whole definitions ──────────────────────────────────

    [Fact]
    public void Arguments_keep_their_order_and_the_bound_record_is_marked()
    {
        var arguments = ClassicProcessReader.Read(Definition(
            "",
            Argument("Target", "mxs:EntityReference", target: true, table: "account", required: true) + Argument("Amount", "mxs:Money", required: true, description: "How much")
            + Argument("Approved", "x:Boolean", "Output") + Argument("Odd", "x:Custom"))).Arguments;
        Assert.Equal(["Target", "Amount", "Approved", "Odd"], arguments.Select(a => a.Name));
        Assert.Equal((true, "record", "account"), (arguments[0].IsTarget, arguments[0].Type, arguments[0].Table));
        Assert.Equal(("input", "money", true, "How much"), (arguments[1].Direction, arguments[1].Type, arguments[1].Required, arguments[1].Description));
        Assert.Equal(("output", "boolean", null), (arguments[2].Direction, arguments[2].Type, arguments[2].Description));
        Assert.Equal("x:Custom", arguments[3].Type);
    }

    [Fact]
    public void The_target_of_a_global_action_is_left_out() =>
        Assert.Empty(ClassicProcessReader.Read(Definition("", Argument("Target", "mxs:EntityReference", target: true, table: "none"))).Arguments);

    [Fact]
    public void A_process_without_steps_has_no_steps_and_no_problem()
    {
        var reading = ClassicProcessReader.Read(Definition(""));
        Assert.Empty(reading.Steps);
        Assert.Null(reading.Problem);
    }

    [Fact]
    public void A_utf16_declaration_does_not_matter()
    {
        var reading = ClassicProcessReader.Read("<?xml version=\"1.0\" encoding=\"utf-16\"?>" + Definition(Simple(1)));
        Assert.Null(reading.Problem);
        Assert.Single(reading.Steps);
    }

    [Theory]
    [InlineData("not xml")]
    [InlineData("<Activity><Workflow></Activity>")]
    [InlineData("<Activity />")]
    [InlineData("<!DOCTYPE a [<!ENTITY e SYSTEM \"file:///c:/windows/win.ini\">]><Activity>&e;</Activity>")]
    public void A_definition_that_cannot_be_read_says_why(string xaml)
    {
        var reading = ClassicProcessReader.Read(xaml);
        Assert.False(string.IsNullOrEmpty(reading.Problem));
        Assert.Empty(reading.Steps);
    }

    [Fact]
    public void Deep_nesting_is_read_and_sent_whole()
    {
        var steps = Simple(1);
        for (var i = 0; i < 40; i++) steps = Condition($"ConditionStep{i + 2}", Branch($"ConditionBranchStep{i + 100}", "True", steps));
        var reading = ClassicProcessReader.Read(Definition(steps));
        Assert.Equal(41, reading.AllSteps().Count());
        Assert.Contains("UpdateStep1", JsonSerializer.Serialize(reading.Steps, ClassicWorkflowsEndpoints.Json));
    }

    [Theory]
    [InlineData("Parallel")]
    [InlineData("Sequence")]
    public void Nesting_past_any_real_process_is_refused_and_the_limit_is_safe_to_read(string activity)
    {
        var deep = ClassicProcessReader.Read(Nested(activity, MaxDepth - 20));
        Assert.Null(deep.Problem);
        Assert.Contains("UpdateStep1", JsonSerializer.Serialize(deep.Steps, ClassicWorkflowsEndpoints.Json));
        Assert.Contains("too deeply", ClassicProcessReader.Read(Nested(activity, MaxDepth + 1)).Problem);
        Assert.Contains("too deeply", ClassicProcessReader.Read(Nested(activity, 900)).Problem);
    }

    [Theory]
    [InlineData("Parallel")]
    [InlineData("Sequence")]
    public void A_thread_with_little_stack_gets_an_answer_too(string activity)
    {
        // Running out of stack would end the sidecar for every tool.
        ClassicProcessReading? reading = null;
        var thread = new Thread(() => reading = ClassicProcessReader.Read(Nested(activity, MaxDepth - 20)), 256 * 1024);
        thread.Start();
        thread.Join();
        Assert.Contains("too deeply", reading!.Problem);
        Assert.Empty(reading.Steps);
    }

    private const int MaxDepth = 400;

    private static string Nested(string activity, int depth) =>
        Definition(string.Concat(Enumerable.Repeat($"<{activity}>", depth)) + Simple(1) + string.Concat(Enumerable.Repeat($"</{activity}>", depth)));
}
