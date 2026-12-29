using Dyno.Api.Tools.ClassicWorkflows;
using Xunit;
using static Dyno.Api.Tests.Tools.ClassicWorkflows.DefinitionBuilder;

namespace Dyno.Api.Tests.Tools.ClassicWorkflows;

/// <summary>
/// What the reader is not certain of, it says so in place. These definitions are not made by the designer, or hold
/// rarer steps, and each of them could be shown as something it is not.
/// </summary>
public sealed class ClassicProcessReaderCertaintyTests
{
    private const string Thing = "<own:Thing xmlns:own=\"clr-namespace:Contoso.Steps;assembly=Contoso\"";

    private static List<ClassicStep> Read(string steps, string members = "")
    {
        var reading = ClassicProcessReader.Read(Definition(steps, members));
        Assert.Null(reading.Problem);
        return reading.Steps;
    }

    private static IEnumerable<ClassicStep> All(IEnumerable<ClassicStep> steps) =>
        steps.SelectMany(s => All((s.Branches ?? []).SelectMany(b => b.Steps).Concat(s.Children ?? [])).Prepend(s));

    private static ClassicStep Named(List<ClassicStep> steps, string id) => All(steps).Single(s => s.DesignerId == id);

    private static ClassicValue Column(ClassicStep step, string column = "description") => step.Columns!.Single(c => c.Column == column).Value;

    /// <summary>An update that sets a column to a variable somebody else fills.</summary>
    private static string Use(int number, string variable) =>
        Update($"UpdateStep{number}", "", "unused").Replace("Value=\"[unused]\"", $"Value=\"[{variable}]\"");

    private static string SetTo(string value) =>
        Update("UpdateStep1", "", "unused").Replace(" Value=\"[unused]\" />", $"><mxswa:SetEntityProperty.Value>{value}</mxswa:SetEntityProperty.Value></mxswa:SetEntityProperty>");

    private static string Declared(string content, params string[] variables) => Step("", content, variables);

    // ── 1. Values written as elements ────────────────────────────────────

    [Theory]
    [InlineData("<InArgument x:TypeArguments=\"mxs:EntityReference\"><mxs:EntityReference Id=\"0000000a-0000-4000-8000-000000000001\" LogicalName=\"contact\" /></InArgument>", "EntityReference")]
    [InlineData("<mxs:EntityReference Id=\"0000000a-0000-4000-8000-000000000001\" LogicalName=\"contact\" />", "EntityReference")]
    [InlineData("<InArgument><own:GetTotal xmlns:own=\"clr-namespace:Contoso.Steps;assembly=Contoso\" /></InArgument>", "GetTotal")]
    [InlineData("<InArgument><mxs:OptionSetValueCollection><mxs:OptionSetValue Value=\"1\" /><mxs:OptionSetValue Value=\"2\" /></mxs:OptionSetValueCollection></InArgument>", "OptionSetValueCollection")]
    [InlineData("<InArgument><mxs:OptionSetValue Value=\"1\" /><mxs:OptionSetValue Value=\"2\" /></InArgument>", "OptionSetValue")]
    [InlineData("<mxs:OptionSetValue Value=\"1\" /><mxs:OptionSetValue Value=\"2\" />", "OptionSetValue")]
    [InlineData("<InArgument><mxs:OptionSetValue /></InArgument>", "OptionSetValue")]
    [InlineData("<InArgument><mxs:Money Value=\"{x:Static s:Decimal.One}\" /></InArgument>", "Money")]
    [InlineData("<InArgument><mva:VisualBasicValue x:TypeArguments=\"x:String\" /></InArgument>", "VisualBasicValue")]
    [InlineData("<InArgument x:TypeArguments=\"x:Int32\"></InArgument>", "")]
    public void An_element_dyno_does_not_know_is_an_unread_value_and_never_a_blank(string element, string source)
    {
        var value = Column(Assert.Single(Read(SetTo(element))));
        Assert.Equal("unknown", value.Kind);
        Assert.Contains(source, value.Text);
    }

    [Fact]
    public void A_duration_written_as_an_element_is_read()
    {
        var value = Column(Assert.Single(Read(SetTo("<InArgument><mxsw:XrmTimeSpan Days=\"3\" /></InArgument>"))));
        Assert.Equal(new ClassicDuration(0, 0, 3, 0, 0), value.Duration);
    }

    [Theory]
    [InlineData("<InArgument x:TypeArguments=\"mxs:OptionSetValue\"><mxs:OptionSetValue ExtensionData=\"{x:Null}\" Value=\"2\" /></InArgument>", "choice", "2")]
    [InlineData("<InArgument><x:Int32>5</x:Int32></InArgument>", "integer", "5")]
    [InlineData("<InArgument><x:String>[text]</x:String></InArgument>", "text", "[text]")]
    [InlineData("<InArgument><mva:VisualBasicValue x:TypeArguments=\"x:String\" ExpressionText=\"&quot;hi&quot;\" /></InArgument>", "text", "hi")]
    public void An_element_dyno_knows_is_still_read(string element, string type, string text)
    {
        var value = Column(Assert.Single(Read(SetTo(element))));
        Assert.Equal(("literal", type, text), (value.Kind, value.Type, value.Text));
    }

    [Fact]
    public void Only_a_value_set_to_nothing_is_shown_as_cleared()
    {
        Assert.Equal("empty", Column(Assert.Single(Read(SetTo("<InArgument><x:Null /></InArgument>")))).Kind);
        Assert.Equal("empty", Column(Assert.Single(Read(Use(1, "x").Replace("Value=\"[x]\"", "Value=\"{x:Null}\"")))).Kind);
        Assert.Equal("unknown", Column(Assert.Single(Read(Use(1, "x").Replace(" Value=\"[x]\"", "")))).Kind);
        Assert.Equal("unknown", Column(Assert.Single(Read(Use(1, "x").Replace("Value=\"[x]\"", "Value=\"{x:Static s:Guid.Empty}\"")))).Kind);
    }

    [Theory]
    [InlineData("x:Int32", "unknown")]
    [InlineData("x:Boolean", "unknown")]
    [InlineData("x:Object", "empty")]
    public void A_number_nobody_set_is_not_an_empty_column(string type, string kind)
    {
        // Its value is 0 and not nothing.
        var steps = Read($"<Sequence><Sequence.Variables><Variable x:TypeArguments=\"{type}\" Name=\"n\" /></Sequence.Variables>{Use(1, "n")}</Sequence>");
        Assert.Equal(kind, Column(steps[0]).Kind);
    }

    // ── 2. Inputs of a child workflow ────────────────────────────────────

    [Theory]
    [InlineData("[Something.Else()]", 1)]
    [InlineData("[inputs]", 0)]
    [InlineData("{x:Null}", 0)]
    public void Inputs_of_a_child_workflow_that_cannot_be_read_are_shown_as_unread(string parameters, int count)
    {
        var start = $"<mxswa:StartChildWorkflow DisplayName=\"ChildWorkflowStep1\" EntityId=\"[InputEntities(&quot;primaryEntity&quot;).Id]\" EntityName=\"account\" InputParameters=\"{parameters}\" WorkflowId=\"0000000a-0000-4000-8000-000000000001\" />";
        var step = Assert.Single(Read(Step(
            "ChildWorkflowStep1", start,
            "<Variable x:TypeArguments=\"scg:Dictionary(x:String, x:Object)\" Default=\"[New Dictionary(Of System.String, System.Object)]\" Name=\"inputs\" />")));
        Assert.Equal(("childWorkflow", "primary"), (step.Type, step.Record!.Kind));
        Assert.Equal(count, step.Inputs?.Count ?? 0);
        Assert.All(step.Inputs ?? [], i => Assert.Equal("unknown", i.Value!.Kind));
    }

    [Fact]
    public void A_child_workflow_named_by_an_expression_has_no_link()
    {
        var step = Assert.Single(Read("<mxswa:StartChildWorkflow EntityId=\"[InputEntities(&quot;primaryEntity&quot;).Id]\" EntityName=\"account\" WorkflowId=\"[Pick(1)]\" />"));
        Assert.Equal("childWorkflow", step.Type);
        Assert.Null(step.ChildWorkflow);
    }

    // ── 3. What an unread activity may have written ──────────────────────

    [Theory]
    [InlineData(" Result=\"[v]\" />")]
    [InlineData("><own:Thing.Result><OutArgument x:TypeArguments=\"x:String\">[v]</OutArgument></own:Thing.Result></own:Thing>")]
    [InlineData("><own:Thing.Result><InOutArgument x:TypeArguments=\"x:String\">[ V ]</InOutArgument></own:Thing.Result></own:Thing>")]
    [InlineData("><own:Thing.Result><OutArgument><mva:VisualBasicReference x:TypeArguments=\"x:String\" ExpressionText=\"v\" /></OutArgument></own:Thing.Result></own:Thing>")]
    [InlineData(" Result=\"[v.Name]\" />")]
    [InlineData("><own:Thing.Body><own:Other Result=\"[v]\" /></own:Thing.Body></own:Thing>")]
    public void A_variable_an_unread_activity_may_have_written_is_unknown(string rest)
    {
        foreach (var before in new[] { "", Text("old", "v") })
        {
            var steps = Read(Declared(before + Thing + rest + Use(2, "v"), "v"));
            Assert.Equal("unknown", steps[0].Type);
            Assert.Equal("unknown", Column(Named(steps, "UpdateStep2")).Kind);
        }
    }

    [Fact]
    public void A_variable_an_unread_activity_only_reads_keeps_its_value()
    {
        var steps = Read(Declared(
            Text("old", "v") + Thing + "><own:Thing.Input><InArgument x:TypeArguments=\"x:String\">[v]</InArgument></own:Thing.Input></own:Thing>" + Use(2, "v"), "v"));
        Assert.Equal("old", Column(Named(steps, "UpdateStep2")).Text);
    }

    [Theory]
    [InlineData("<Switch x:TypeArguments=\"x:String\" Expression=\"[key]\">{0}{1}</Switch>")]
    [InlineData("<TryCatch><TryCatch.Try>{0}</TryCatch.Try><TryCatch.Finally>{1}</TryCatch.Finally></TryCatch>")]
    [InlineData("<Pick><PickBranch>{0}</PickBranch><PickBranch>{1}</PickBranch></Pick>")]
    [InlineData("<Parallel>{0}{1}</Parallel>")]
    [InlineData("<While Condition=\"[key]\">{0}{1}</While>")]
    [InlineData("<Flowchart><FlowStep>{0}</FlowStep><FlowStep>{1}</FlowStep></Flowchart>")]
    public void What_the_steps_of_an_unread_activity_wrote_is_unknown_after_it_and_in_each_other(string container)
    {
        string Case(int number, string text) => $"<Sequence>{Use(number, "v")}{Text(text, "v")}{Use(number + 1, "v")}</Sequence>";
        var steps = Read(Declared(
            Text("first", "v") + string.Format(System.Globalization.CultureInfo.InvariantCulture, container, Case(2, "one"), Case(4, "two")) + Use(6, "v"), "v"));

        // Before a case writes it, another case or an earlier round can have.
        Assert.Equal("unknown", Column(Named(steps, "UpdateStep2")).Kind);
        Assert.Equal("one", Column(Named(steps, "UpdateStep3")).Text);
        Assert.Equal("unknown", Column(Named(steps, "UpdateStep4")).Kind);
        Assert.Equal("two", Column(Named(steps, "UpdateStep5")).Text);
        Assert.Equal("unknown", Column(Named(steps, "UpdateStep6")).Kind);
    }

    [Fact]
    public void The_variable_of_a_loop_is_not_the_one_outside_it()
    {
        var steps = Read(Declared(
            Text("outer", "item") + "<ForEach x:TypeArguments=\"x:String\"><ActivityAction x:TypeArguments=\"x:String\"><ActivityAction.Argument><DelegateInArgument x:TypeArguments=\"x:String\" Name=\"item\" /></ActivityAction.Argument>"
            + Use(1, "item") + "</ActivityAction></ForEach>", "item"));
        Assert.Equal("unknown", Column(Named(steps, "UpdateStep1")).Kind);
    }

    [Fact]
    public void A_variable_inside_a_step_does_not_replace_one_of_the_same_name_outside()
    {
        var steps = Read(Declared(Text("outer", "v") + Update("UpdateStep1", Text("inner", "v"), "v") + Use(2, "v"), "v"));
        Assert.Equal("inner", Column(Named(steps, "UpdateStep1")).Text);
        Assert.Equal("outer", Column(Named(steps, "UpdateStep2")).Text);
    }

    [Theory]
    [InlineData(" Record=\"[InputEntities(&quot;primaryEntity#Temp&quot;)]\" />", "unknown")]
    [InlineData("><own:Thing.Record><InArgument x:TypeArguments=\"mxs:Entity\">[InputEntities(\"primaryEntity#Temp\")]</InArgument></own:Thing.Record></own:Thing>", "primary")]
    [InlineData(" Records=\"[InputEntities]\" />", "unknown")]
    public void A_record_an_unread_activity_was_given_may_have_other_columns(string rest, string record)
    {
        var steps = Read(New("primaryEntity#Temp", "account") + Own + Text("x", "v") + Set("name", "v") + Thing + rest + SaveOwn);
        var update = steps.Single(s => s.Type == "update");
        Assert.Equal(record, update.Record!.Kind);
        Assert.Equal("columns", Assert.Single(update.Unread!).Part);
        // The column that was set before is not lost either way.
        Assert.Contains(steps, s => s.Columns?.Any(c => c.Column == "name") == true);
    }

    [Fact]
    public void An_output_that_goes_somewhere_dyno_cannot_follow_makes_that_unknown()
    {
        var custom = "<mxswa:ActivityReference AssemblyQualifiedName=\"Contoso.Steps.Total, Contoso.Steps\" DisplayName=\"CustomActivityStep1\"><mxswa:ActivityReference.Arguments>"
            + "<OutArgument x:TypeArguments=\"x:String\" x:Key=\"Total\">[v.Name]</OutArgument></mxswa:ActivityReference.Arguments></mxswa:ActivityReference>";
        var steps = Read(Declared(Text("old", "v") + custom + Use(2, "v"), "v"));
        Assert.Equal("unknown", Column(Named(steps, "UpdateStep2")).Kind);
    }

    // ── 4. Activities from any namespace ─────────────────────────────────

    [Theory]
    [InlineData("<own:Thing xmlns:own=\"http://contoso.com/activities\" />", "Thing")]
    [InlineData("<own:Thing xmlns:own=\"urn:contoso\"><own:Thing.Body /></own:Thing>", "Thing")]
    [InlineData("<own:Literal xmlns:own=\"clr-namespace:Contoso.Steps;assembly=Contoso\" />", "Contoso.Steps.Literal")]
    [InlineData("<own:ActivityReference xmlns:own=\"http://contoso.com/activities\" AssemblyQualifiedName=\"Microsoft.Crm.Workflow.Activities.Composite, X\" />", "ActivityReference")]
    [InlineData("<sas:Delay xmlns:sas=\"clr-namespace:System.Activities.Statements;assembly=System.Activities\" />", "System.Activities.Statements.Delay")]
    public void An_activity_from_any_namespace_is_a_step(string activity, string type)
    {
        foreach (var steps in new[] { Read(Simple(1) + activity + Simple(2)), Read($"<Sequence>{Simple(1)}{activity}{Simple(2)}</Sequence>") })
        {
            Assert.Equal(["update", "unknown", "update"], steps.Select(s => s.Type));
            Assert.Equal(type, steps[1].TypeName);
        }
    }

    [Fact]
    public void An_activity_from_another_namespace_shows_the_steps_inside_it()
    {
        var steps = Read($"<own:Thing xmlns:own=\"http://contoso.com/activities\"><own:Thing.Body>{Simple(1)}</own:Thing.Body></own:Thing>");
        Assert.Equal("UpdateStep1", Assert.Single(Assert.Single(steps).Children!).DesignerId);
    }

    [Fact]
    public void The_layout_a_drawing_tool_saved_is_not_a_step() =>
        Assert.Single(Read(
            "<Sequence xmlns:sap=\"http://schemas.microsoft.com/netfx/2009/xaml/activities/presentation\"><sap:WorkflowViewStateService.ViewState><scg:Dictionary x:TypeArguments=\"x:String, x:Object\">"
            + "<av:Point xmlns:av=\"http://schemas.microsoft.com/winfx/2006/xaml/presentation\" x:Key=\"p\">1,2</av:Point></scg:Dictionary></sap:WorkflowViewStateService.ViewState>" + Simple(1) + "</Sequence>"));

    // ── 5. Waits ─────────────────────────────────────────────────────────

    private static string Postpone(string until) => $"<mxswa:Postpone x:Key=\"Else\" BlockExecution=\"True\" PostponeUntil=\"{until}\" />";

    [Fact]
    public void An_unread_wait_condition_is_not_replaced_by_its_postpone_date()
    {
        var content = Get("createdon", "time") + Branch("WaitBranchStep2", "[mystery]", Simple(3), Postpone("[time]"));
        var branches = Assert.Single(Read(Condition("WaitStep1", content, ["time"], wait: true))).Branches!;
        Assert.Equal(("unknown", "mystery"), (branches[0].Condition!.Kind, branches[0].Condition!.Text));
        // What the postpone says is not lost: it is what happens otherwise.
        Assert.Equal("else", branches[1].Kind);
        Assert.Equal("until", Assert.Single(branches[1].Steps).Branches!.Single().Condition!.Kind);
    }

    [Fact]
    public void A_postpone_that_says_something_else_than_the_condition_is_shown()
    {
        var content = Get("createdon", "time") + Get("modifiedon", "later")
            + Branch("WaitTimeoutStep2", "[DateTime.UtcNow >= time]", "", Postpone("[time]")) + Branch("WaitTimeoutStep3", "[DateTime.UtcNow >= time]", "", Postpone("[later]"))
            + Branch("WaitBranchStep4", "True", "", Postpone("{x:Null}"));
        var branches = Assert.Single(Read(Condition("WaitStep1", content, ["time", "later"], wait: true))).Branches!;
        Assert.Equal(["wait", "wait", "else", "wait"], branches.Select(b => b.Kind));
        Assert.Equal("modifiedon", Assert.Single(branches[2].Steps).Branches!.Single().Condition!.Values![0].Column);
    }

    [Theory]
    [InlineData("[flag]", "condition", true)]
    [InlineData("[True]", "wait", false)]
    [InlineData("False", "condition", false)]
    public void Whether_a_condition_waits_is_said_only_when_it_is_known(string wait, string type, bool unread)
    {
        var step = Assert.Single(Read(Condition("WaitStep1", Branch("WaitBranchStep2", "[a]", "")).Replace("x:Key=\"Wait\">False<", $"x:Key=\"Wait\">{wait}<")));
        Assert.Equal(type, step.Type);
        Assert.Equal(unread ? ["wait"] : [], (step.Unread ?? []).Select(u => u.Part));
    }

    [Theory]
    [InlineData("Equal", "unknown")]
    [InlineData("LastXDays", "unknown")]
    [InlineData("NotNull", null)]
    [InlineData("Today", null)]
    public void A_test_without_the_value_it_needs_says_so(string op, string? kind)
    {
        var content = Get("name", "c") + Test(op, "c", null, "ok") + Branch("ConditionBranchStep2", "[ok]", "");
        var test = Assert.Single(Read(Condition("ConditionStep1", content, ["c", "ok"]))).Branches![0].Condition!;
        Assert.Equal(kind, test.Values!.SingleOrDefault()?.Kind);
    }

    // ── 6. Columns set in a branch ───────────────────────────────────────

    private static readonly string OpenUpdate = New("primaryEntity#Temp", "account") + Own + Text("always", "a") + Set("name", "a");
    private static readonly string SetInBranch = Text("sometimes", "b") + Set("description", "b");

    private static void AssertSetOnlyInBranch(ClassicStep condition, ClassicStep update)
    {
        var set = Assert.Single(condition.Branches![0].Steps);
        Assert.Equal(("unknown", "SetEntityProperty", "sometimes"), (set.Type, set.TypeName, Column(set).Text));
        Assert.Equal("always", Column(update, "name").Text);
        Assert.Equal("unknown", Column(update).Kind);
    }

    [Fact]
    public void A_column_set_under_an_if_is_not_shown_as_always_set()
    {
        var steps = Read(Declared(OpenUpdate + $"<If Condition=\"[flag]\"><If.Then><Sequence>{SetInBranch}</Sequence></If.Then></If>" + SaveOwn, "a", "b"));
        Assert.Equal(["condition", "update"], steps.Select(s => s.Type));
        AssertSetOnlyInBranch(All(steps).Single(s => s.Type == "condition"), All(steps).Single(s => s.Type == "update"));
    }

    [Fact]
    public void A_column_set_in_a_condition_branch_is_not_shown_as_always_set()
    {
        var steps = Read(Declared(OpenUpdate + Condition("ConditionStep1", Branch("ConditionBranchStep2", "[flag]", SetInBranch), ["b"]) + SaveOwn, "a"));
        AssertSetOnlyInBranch(All(steps).Single(s => s.Type == "condition"), All(steps).Single(s => s.Type == "update"));
    }

    [Fact]
    public void A_column_every_branch_sets_to_the_same_value_is_certain_and_one_that_differs_is_not()
    {
        string Both(string text) => Text("same", "b") + Set("description", "b") + Text(text, "c") + Set("fax", "c");
        var steps = Read(Declared(
            OpenUpdate + Condition("ConditionStep1", Branch("ConditionBranchStep2", "[flag]", Both("one")) + Branch("ConditionBranchStep3", "True", Both("two")), ["b", "c"]) + SaveOwn, "a"));
        var update = All(steps).Single(s => s.Type == "update");
        Assert.Equal("same", Column(update).Text);
        Assert.Equal("unknown", Column(update, "fax").Kind);
    }

    /// <summary>A custom step in a branch whose output goes to <c>o</c>, which the designer declares with a first value.</summary>
    private static string OutputOfABranch(string type, string first, string otherwise = "") => Declared(
        Condition("ConditionStep1", Branch("ConditionBranchStep2", "[flag]", Reference("Check", Out("Out", "o", type), display: "CustomActivityStep3").Replace("Microsoft.Crm.Workflow", "Contoso.Steps")) + otherwise) + Use(4, "o"),
        $"<Variable x:TypeArguments=\"{type}\" Default=\"{first}\" Name=\"o\" />", "other");

    [Theory]
    [InlineData("x:Boolean", "False")]
    [InlineData("x:Int32", "0")]
    [InlineData("x:Decimal", "0")]
    [InlineData("x:String", "[Nothing]")]
    [InlineData("s:DateTime", "[System.DateTime.MinValue]")]
    [InlineData("mxs:Money", "[New Money()]")]
    public void The_output_of_a_step_in_a_branch_keeps_its_name_after_it(string type, string first) =>
        Assert.Equal("output", Column(Named(Read(OutputOfABranch(type, first)), "UpdateStep4")).Kind);

    [Fact]
    public void An_output_that_another_branch_replaces_is_unknown_also_when_it_gets_the_first_value_again()
    {
        var literal = Branch("ConditionBranchStep5", "True", "<Assign x:TypeArguments=\"x:Boolean\" To=\"[o]\" Value=\"False\" />");
        Assert.Equal("unknown", Column(Named(Read(OutputOfABranch("x:Boolean", "False", literal)), "UpdateStep4")).Kind);
        var unread = Branch("ConditionBranchStep5", "True", $"{Thing} Out=\"[o]\" />");
        Assert.Equal("unknown", Column(Named(Read(OutputOfABranch("x:Boolean", "False", unread)), "UpdateStep4")).Kind);
    }

    [Fact]
    public void An_update_that_only_a_branch_saves_shows_its_columns_there_and_in_a_later_save()
    {
        var steps = Read(Declared(OpenUpdate + Condition("ConditionStep1", Branch("ConditionBranchStep2", "[flag]", SaveOwn)) + SaveOwn, "a"));
        Assert.All(All(steps).Where(s => s.Type == "update"), u => Assert.Equal("always", Column(u, "name").Text));
        Assert.Equal(2, All(steps).Count(s => s.Type == "update"));
    }

    [Fact]
    public void Columns_set_in_one_sequence_and_saved_in_the_next_are_listed()
    {
        var steps = Read($"<Sequence>{OpenUpdate}</Sequence><Sequence>{SaveOwn}</Sequence>");
        Assert.Equal("always", Column(Assert.Single(steps), "name").Text);
    }

    [Fact]
    public void A_column_set_twice_shows_the_value_that_is_saved()
    {
        var steps = Read(OpenUpdate + Text("last", "b") + Set("name", "b") + SaveOwn);
        Assert.Equal("last", Assert.Single(Assert.Single(steps).Columns!).Value.Text);
    }

    [Fact]
    public void An_if_that_loads_a_record_only_sometimes_does_not_name_it_as_certain()
    {
        string Load(string condition) => $"<If Condition=\"[{condition}]\"><If.Then><Assign x:TypeArguments=\"mxs:Entity\" To=\"[CreatedEntities(&quot;r&quot;)]\" Value=\"[New Entity()]\" /></If.Then>"
            + "<If.Else><mxswa:RetrieveEntity Entity=\"[CreatedEntities(&quot;r&quot;)]\" EntityId=\"[DirectCast(ref.Id, System.Guid)]\" EntityName=\"email\" /></If.Else></If>"
            + Update("UpdateStep2", Get("subject", "v", "r", "email").Replace("InputEntities(&quot;r", "CreatedEntities(&quot;r"), "v");
        var source = Get("contoso_emailid", "ref");
        Assert.Equal("related", Column(Read(Declared(source + Load("Microsoft.VisualBasic.IsNothing(ref)"), "ref"))[0]).Record!.Kind);
        Assert.Equal("unknown", Column(Read(Declared(source + Load("flag"), "ref"))[0]).Kind);
        Assert.Equal("unknown", Column(Read(Declared(source + Load("IsNothing(other)"), "ref"))[0]).Kind);
    }

    // ── Smaller guesses ──────────────────────────────────────────────────

    [Theory]
    [InlineData("IIf(IsNothing(d), DateTime.MaxValue, d)", "column")]
    [InlineData("Microsoft.VisualBasic.IIf(Microsoft.VisualBasic.IsNothing(d), System.DateTime.MaxValue, DirectCast(d, System.DateTime))", "column")]
    [InlineData("IIf(late, DateTime.MaxValue, d)", "unknown")]
    [InlineData("IIf(IsNothing(other), DateTime.MaxValue, d)", "unknown")]
    [InlineData("IIf(Not IsNothing(d), DateTime.MaxValue, d)", "unknown")]
    [InlineData("CInt(\"1.6\")", "unknown")]
    [InlineData("DirectCast(d, System.String)", "column")]
    public void An_expression_is_shortened_only_when_nothing_is_lost(string expression, string kind)
    {
        var assign = $"<Assign x:TypeArguments=\"x:Object\" To=\"[v]\" Value=\"[{Escape(expression)}]\" />";
        Assert.Equal(kind, Column(Read(Declared(Get("createdon", "d") + Get("modifiedon", "other") + assign + Use(1, "v"), "v", "d", "other"))[0]).Kind);
    }

    [Theory]
    [InlineData("String", "\"a\", \"String\", \"b\"")]
    [InlineData("OptionSetValue", "\"1\", \"2\", \"Picklist\"")]
    [InlineData("OptionSetValue", "\"1\", other")]
    [InlineData("OptionSetValue", "\"\", \"Picklist\"")]
    [InlineData("Boolean", "\"Yes\"")]
    [InlineData("Boolean", "\"\"")]
    [InlineData("EntityReference", "\"contact\", \"Sam\", \"0000000a-0000-4000-8000-000000000001\", \"Lookup\", \"more\"")]
    [InlineData("EntityReference", "other, \"Owner\", \"more\"")]
    public void A_fixed_value_with_parts_dyno_does_not_know_is_unread(string type, string parameters) =>
        Assert.Equal("unknown", Column(Read(Declared(Get("ownerid", "other") + Constant(type, parameters, "v") + Use(1, "v"), "v", "other"))[0]).Kind);

    [Theory]
    [InlineData("\"1\"", "true")]
    [InlineData("\"True\"", "true")]
    [InlineData("\"0\"", "false")]
    [InlineData("\"false\"", "false")]
    public void A_yes_or_no_in_the_forms_the_designer_writes_is_read(string text, string expected) =>
        Assert.Equal(expected, Column(Read(Declared(Constant("Boolean", text, "v") + Use(1, "v"), "v"))[0]).Text);

    [Theory]
    [InlineData("New Microsoft.Xrm.Sdk.InvalidPluginExecutionException(Microsoft.Xrm.Sdk.OperationStatus.Canceled)", "canceled")]
    [InlineData("IIf(ok, New InvalidPluginExecutionException(OperationStatus.Succeeded), New InvalidPluginExecutionException(OperationStatus.Canceled))", null)]
    public void The_result_of_a_stop_step_is_said_only_when_it_is_fixed(string exception, string? expected) =>
        Assert.Equal(expected, Assert.Single(Read($"<TerminateWorkflow Exception=\"[{exception}]\" />")).StopStatus);

    // ── Records ──────────────────────────────────────────────────────────

    private static string IdFrom(string source) =>
        $"<Assign x:TypeArguments=\"s:Guid\" To=\"[InputEntities(&quot;primaryEntity#Temp&quot;).Id]\" Value=\"[{Escape(source)}]\" />";

    [Theory]
    [InlineData("InputEntities(\"primaryEntity\").Id", "primary", null)]
    [InlineData("InputEntities(\"related_parentaccountid#account\").Id", "related", "parentaccountid")]
    [InlineData("DirectCast(parent.Id, System.Guid)", "related", "contoso_parent")]
    [InlineData("Guid.Parse(\"x\")", "unknown", null)]
    public void An_update_names_the_record_whose_id_it_was_given(string id, string kind, string? via)
    {
        var steps = Read(Declared(Get("contoso_parent", "parent") + New("primaryEntity#Temp", "account") + IdFrom(id) + Text("x", "v") + Set("name", "v") + SaveOwn, "v", "parent"));
        Assert.Equal((kind, via), (steps[0].Record!.Kind, steps[0].Record!.Via));
    }

    [Fact]
    public void An_update_that_never_says_which_record_it_saves_is_not_shown_as_the_own_record() =>
        Assert.Equal("unknown", Assert.Single(Read(New("primaryEntity#Temp", "account") + Text("x", "v") + Set("name", "v") + SaveOwn)).Record!.Kind);

    [Fact]
    public void A_name_that_was_given_another_record_stands_for_that_one()
    {
        var steps = Read(
            "<Assign x:TypeArguments=\"mxs:Entity\" To=\"[InputEntities(&quot;primaryEntity&quot;)]\" Value=\"[InputEntities(&quot;related_parentaccountid#account&quot;)]\" />"
            + Update("UpdateStep1", Get("name", "v"), "v"));
        Assert.Equal("parentaccountid", steps[0].Record!.Via);
        Assert.Equal("parentaccountid", Column(steps[0]).Record!.Via);
    }

    [Fact]
    public void A_step_whose_entity_and_id_disagree_does_not_pick_one()
    {
        var steps = Read("<mxswa:AssignEntity Entity=\"[InputEntities(&quot;primaryEntity&quot;)]\" EntityId=\"[InputEntities(&quot;related_parentaccountid#account&quot;).Id]\" EntityName=\"account\" Owner=\"[x]\" />");
        Assert.Equal("unknown", Assert.Single(steps).Record!.Kind);
    }

    // ── Names ────────────────────────────────────────────────────────────

    [Fact]
    public void The_authors_description_wins_over_the_name_of_a_wrapper()
    {
        var update = Simple(2).Replace("DisplayName=\"UpdateStep2\"", "DisplayName=\"UpdateStep2: Rename it\"");
        var group = Assert.Single(Read($"<Sequence DisplayName=\"My sequence\">{update}</Sequence>"));
        Assert.Equal(("group", "My sequence"), (group.Type, group.Label));
        Assert.Equal("Rename it", Assert.Single(group.Children!).Label);
        Assert.Equal("My sequence", Assert.Single(Read($"<Sequence DisplayName=\"My sequence\">{Simple(2)}</Sequence>")).Label);
    }

    [Fact]
    public void A_template_dyno_cannot_name_is_said_to_be_unread()
    {
        var step = Assert.Single(Read(
            New("e#Temp", "email", "CreatedEntities")
            + "<mxswa:SendEmailFromTemplate EntityId=\"{x:Null}\" Entity=\"[CreatedEntities(&quot;e#Temp&quot;)]\" RegardingId=\"[InputEntities(&quot;primaryEntity&quot;).Id]\" TemplateId=\"[Pick(1)]\" />"));
        Assert.Null(step.Template);
        Assert.Equal(("template", "Pick(1)"), (Assert.Single(step.Unread!).Part, step.Unread![0].Text));
        Assert.Equal("primary", step.Record!.Kind);
    }
}
