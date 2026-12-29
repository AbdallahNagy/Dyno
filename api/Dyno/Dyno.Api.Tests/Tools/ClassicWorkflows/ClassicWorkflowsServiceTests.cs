using System.ServiceModel;
using System.Text.Json;
using Dyno.Api.Tools.ClassicWorkflows;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;
using Xunit;
using static Dyno.Api.Tests.Tools.ClassicWorkflows.DefinitionBuilder;

namespace Dyno.Api.Tests.Tools.ClassicWorkflows;

public sealed class FakeClassicWorkflowsClient : IClassicWorkflowsClient
{
    public List<QueryExpression> Queries { get; } = [];
    public List<(string Table, int Page, string? Cookie)> Pages { get; } = [];
    public List<(Guid Id, string[] Columns)> Retrieves { get; } = [];
    public Func<QueryExpression, EntityCollection>? OnQuery { get; set; }
    public Dictionary<Guid, Entity> Rows { get; } = [];

    public Task<EntityCollection> RetrieveMultipleAsync(QueryBase query, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var expression = Assert.IsType<QueryExpression>(query);
        Queries.Add(expression);
        Pages.Add((expression.EntityName, expression.PageInfo.PageNumber, expression.PageInfo.PagingCookie));
        return Task.FromResult(OnQuery?.Invoke(expression) ?? new EntityCollection());
    }

    public Task<Entity> RetrieveAsync(string table, Guid id, ColumnSet columns, CancellationToken cancellationToken)
    {
        Assert.Equal("workflow", table);
        Retrieves.Add((id, [.. columns.Columns]));
        return Rows.TryGetValue(id, out var row)
            ? Task.FromResult(row)
            : throw Faults.With(unchecked((int)0x80040217), "workflow With Id = x Does Not Exist");
    }
}

internal static class Faults
{
    public static FaultException<OrganizationServiceFault> With(int code, string message, TimeSpan? retryAfter = null)
    {
        var fault = new OrganizationServiceFault { ErrorCode = code, Message = message };
        if (retryAfter is { } wait) fault.ErrorDetails["Retry-After"] = wait;
        return new FaultException<OrganizationServiceFault>(fault, new FaultReason(message));
    }
}

public sealed class ClassicWorkflowsServiceTests
{
    private static readonly Guid Id = Guid.Parse("aaaaaaaa-0000-4000-8000-000000000001");
    private static readonly Guid Other = Guid.Parse("aaaaaaaa-0000-4000-8000-000000000002");
    private static readonly Guid Message = Guid.Parse("bbbbbbbb-0000-4000-8000-000000000001");

    private static Entity Row(Guid id, int category, params (string Column, object? Value)[] values)
    {
        var row = new Entity("workflow", id)
        {
            ["name"] = "Test process",
            ["category"] = new OptionSetValue(category),
            ["type"] = new OptionSetValue(1),
            ["statecode"] = new OptionSetValue(1),
            ["primaryentity"] = "account",
        };
        foreach (var (column, value) in values) row[column] = value;
        return row;
    }

    private static async Task<ClassicProcessDto> Only(Entity row)
    {
        var fake = new FakeClassicWorkflowsClient { OnQuery = q => q.EntityName == "workflow" ? new EntityCollection([row]) : new EntityCollection() };
        var result = await new ClassicWorkflowsService(fake).GetProcessesAsync(CancellationToken.None);
        return Assert.Single(result.Value!.Items);
    }

    [Fact]
    public async Task List_asks_for_definitions_of_workflows_and_actions_without_their_xaml()
    {
        var fake = new FakeClassicWorkflowsClient();
        var result = await new ClassicWorkflowsService(fake).GetProcessesAsync(CancellationToken.None);

        Assert.Empty(result.Value!.Items);
        var query = Assert.Single(fake.Queries);
        Assert.Equal("workflow", query.EntityName);
        Assert.DoesNotContain("xaml", query.ColumnSet.Columns);
        Assert.Empty(query.LinkEntities);
        Assert.Equal(500, query.PageInfo.Count);
        Assert.Equal(["name", "workflowid"], query.Orders.Select(o => o.AttributeName));
        ConditionExpression Condition(string column) => Assert.Single(query.Criteria.Conditions, c => c.AttributeName == column);
        Assert.Equal(1, Condition("type").Values.Single());
        Assert.Equal([0, 3], Condition("category").Values.Cast<int>());
        Assert.Equal(ConditionOperator.In, Condition("category").Operator);
        Assert.Equal(ConditionOperator.Null, Condition("rendererobjecttypecode").Operator);
        Assert.DoesNotContain(query.Criteria.Conditions, c => c.AttributeName == "statecode");
    }

    [Fact]
    public async Task List_follows_the_paging_cookie_and_says_when_it_stopped_early()
    {
        var fake = new FakeClassicWorkflowsClient();
        fake.OnQuery = q => new EntityCollection([Row(Guid.NewGuid(), 0)]) { MoreRecords = true, PagingCookie = $"after {q.PageInfo.PageNumber}" };
        var result = await new ClassicWorkflowsService(fake, maxPages: 3).GetProcessesAsync(CancellationToken.None);

        Assert.True(result.Value!.Truncated);
        Assert.Equal(3, result.Value.Items.Count);
        Assert.Equal([("workflow", 1, null), ("workflow", 2, "after 1"), ("workflow", 3, "after 2")], fake.Pages);
    }

    [Fact]
    public async Task List_that_ends_on_its_last_page_is_complete()
    {
        var fake = new FakeClassicWorkflowsClient { OnQuery = q => new EntityCollection([Row(Guid.NewGuid(), 0)]) { MoreRecords = q.PageInfo.PageNumber < 3 } };
        Assert.False((await new ClassicWorkflowsService(fake, maxPages: 3).GetProcessesAsync(CancellationToken.None)).Value!.Truncated);
    }

    [Fact]
    public async Task A_later_page_that_fails_fails_the_list()
    {
        var fake = new FakeClassicWorkflowsClient();
        fake.OnQuery = q => q.PageInfo.PageNumber == 1
            ? new EntityCollection([Row(Id, 0)]) { MoreRecords = true, PagingCookie = "next" }
            : throw Faults.With(unchecked((int)0x80044150), "Generic SQL error.");
        var result = await new ClassicWorkflowsService(fake).GetProcessesAsync(CancellationToken.None);
        Assert.Null(result.Value);
        Assert.Equal(400, result.Problem!.Status);
    }

    [Fact]
    public async Task An_action_has_a_message_name_and_none_of_the_settings_dataverse_left_there()
    {
        var row = Row(
            Id, 3, ("primaryentity", "none"), ("sdkmessageid", new EntityReference("sdkmessage", Message)), ("istransacted", true), ("mode", new OptionSetValue(0)),
            ("scope", new OptionSetValue(4)), ("runas", new OptionSetValue(1)), ("createstage", new OptionSetValue(40)), ("triggeroncreate", true), ("ondemand", true),
            ("subprocess", false), ("ismanaged", true));
        var fake = new FakeClassicWorkflowsClient
        {
            OnQuery = q => new EntityCollection([q.EntityName == "workflow" ? row : new Entity("sdkmessage", Message) { ["name"] = "new_Approve" }]),
        };
        var item = Assert.Single((await new ClassicWorkflowsService(fake).GetProcessesAsync(CancellationToken.None)).Value!.Items);

        Assert.Equal(("action", "new_Approve", null, true, true), (item.Kind, item.MessageName, item.Table, item.EnableRollback, item.IsManaged));
        Assert.Null(item.Mode);
        Assert.Null(item.Scope);
        Assert.Null(item.RunAs);
        Assert.Null(item.Triggers);
        Assert.Null(item.OnDemand);
        Assert.Null(item.ChildProcess);
        Assert.Equal("sdkmessageid", Assert.Single(fake.Queries[1].Criteria.Conditions).AttributeName);
    }

    [Fact]
    public async Task Message_names_are_read_once_each_and_500_at_a_time()
    {
        var rows = Enumerable.Range(0, 1100).Select(i => Row(Guid.NewGuid(), 3, ("sdkmessageid", new EntityReference("sdkmessage", i < 1001 ? Guid.NewGuid() : Message)))).ToList();
        var fake = new FakeClassicWorkflowsClient { OnQuery = q => new EntityCollection(q.EntityName == "workflow" ? rows : []) };
        await new ClassicWorkflowsService(fake).GetProcessesAsync(CancellationToken.None);
        Assert.Equal([500, 500, 2], fake.Queries.Skip(1).Select(q => q.Criteria.Conditions[0].Values.Count));
    }

    [Fact]
    public async Task A_person_who_cannot_read_messages_still_gets_the_list()
    {
        var fake = new FakeClassicWorkflowsClient
        {
            OnQuery = q => q.EntityName == "workflow"
                ? new EntityCollection([Row(Id, 3, ("sdkmessageid", new EntityReference("sdkmessage", Message)))])
                : throw Faults.With(unchecked((int)0x80040220), "missing prvReadSdkMessage"),
        };
        var result = await new ClassicWorkflowsService(fake).GetProcessesAsync(CancellationToken.None);
        Assert.Null(result.Problem);
        Assert.Null(Assert.Single(result.Value!.Items).MessageName);
    }

    [Fact]
    public async Task A_background_workflow_has_no_stage_and_no_run_as()
    {
        var item = await Only(Row(
            Id, 0, ("mode", new OptionSetValue(0)), ("scope", new OptionSetValue(4)), ("runas", new OptionSetValue(1)), ("triggeroncreate", true),
            ("createstage", new OptionSetValue(40)), ("triggeronupdateattributelist", "statecode,ownerid"), ("updatestage", new OptionSetValue(40)), ("ondemand", true),
            ("istransacted", true), ("ownerid", new EntityReference("systemuser", Other) { Name = "Sam" }), ("modifiedon", new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc))));
        Assert.Equal(("workflow", "background", "organization", null, "Sam", "2026-01-02T03:04:05Z"), (item.Kind, item.Mode, item.Scope, item.RunAs, item.Owner, item.ModifiedOn));
        Assert.True(item.Triggers!.OnCreate);
        Assert.Null(item.Triggers.CreateStage);
        Assert.Equal(["statecode", "ownerid"], item.Triggers.UpdateColumns);
        Assert.Null(item.Triggers.UpdateStage);
        Assert.False(item.Triggers.OnDelete);
        Assert.Null(item.EnableRollback);
    }

    [Fact]
    public async Task A_real_time_workflow_says_before_or_after_only_for_starts_it_has()
    {
        var item = await Only(Row(
            Id, 0, ("statecode", new OptionSetValue(0)), ("mode", new OptionSetValue(1)), ("runas", new OptionSetValue(0)), ("triggeroncreate", false), ("createstage", new OptionSetValue(40)),
            ("triggeronupdateattributelist", "name"), ("updatestage", new OptionSetValue(20)), ("triggerondelete", true)));
        Assert.Equal(("draft", "realTime", "owner"), (item.Status, item.Mode, item.RunAs));
        Assert.Null(item.Triggers!.CreateStage);
        Assert.Equal(("before", "before"), (item.Triggers.UpdateStage, item.Triggers.DeleteStage));
    }

    // ── One process ──────────────────────────────────────────────────────

    private static async Task<ClassicWorkflowsResult<ClassicProcessResponse>> Get(FakeClassicWorkflowsClient fake, Guid? id = null) =>
        await new ClassicWorkflowsService(fake).GetProcessAsync(id ?? Id, CancellationToken.None);

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(4)]
    [InlineData(5)]
    public async Task Other_kinds_of_process_are_not_found(int category)
    {
        var fake = new FakeClassicWorkflowsClient { Rows = { [Id] = Row(Id, category, ("xaml", "{}")) } };
        Assert.Equal(404, (await Get(fake)).Problem!.Status);
        Assert.Equal(404, (await new ClassicWorkflowsService(fake).GetXamlAsync(Id, CancellationToken.None)).Problem!.Status);
    }

    [Fact]
    public async Task A_running_copy_leads_to_its_definition()
    {
        var fake = new FakeClassicWorkflowsClient
        {
            Rows =
            {
                [Other] = Row(Other, 0, ("type", new OptionSetValue(2)), ("parentworkflowid", new EntityReference("workflow", Id)), ("ismanaged", false)),
                [Id] = Row(Id, 0, ("ismanaged", true), ("xaml", Definition(Simple(1)))),
            },
        };
        var result = (await Get(fake, Other)).Value!;
        Assert.Equal((Id.ToString(), true), (result.Process.Id, result.Process.IsManaged));
        Assert.Single(result.Steps);
    }

    [Fact]
    public async Task Missing_unreadable_and_empty_definitions_are_told_apart()
    {
        async Task<ClassicProcessResponse> With(string? xaml) =>
            (await Get(new FakeClassicWorkflowsClient { Rows = { [Id] = Row(Id, 0, ("xaml", xaml)) } })).Value!;

        Assert.Equal("missing", (await With(null)).Definition);
        var broken = await With("<Activity><");
        Assert.Equal("unreadable", broken.Definition);
        Assert.Equal("Test process", broken.Process.Name);
        Assert.NotNull(broken.Problem);
        var empty = await With(Definition(""));
        Assert.Equal(("read", 0, null), (empty.Definition, empty.Steps.Count, empty.Problem));
    }

    private static string Child(int number, Guid id) => Step(
        $"ChildWorkflowStep{number}",
        $"<mxswa:StartChildWorkflow DisplayName=\"ChildWorkflowStep{number}\" EntityId=\"[InputEntities(&quot;primaryEntity&quot;).Id]\" EntityName=\"account\" InputParameters=\"{{x:Null}}\" WorkflowId=\"{id}\" />");

    [Fact]
    public async Task Child_workflows_and_templates_get_their_names()
    {
        var missing = Guid.NewGuid();
        var copy = Guid.NewGuid();
        var template = Guid.NewGuid();
        var email = Step(
            "SendEmailStep5",
            $"<mxswa:SendEmailFromTemplate DisplayName=\"SendEmailStep5\" Entity=\"[CreatedEntities(&quot;SendEmailStep5_localParameter#Temp&quot;)]\" RegardingId=\"[InputEntities(&quot;primaryEntity&quot;).Id]\" TemplateId=\"{template}\" />");
        var fake = new FakeClassicWorkflowsClient { Rows = { [Id] = Row(Id, 0, ("xaml", Definition(Child(1, Id) + Child(2, Other) + Child(3, missing) + Child(4, copy) + email))) } };
        fake.OnQuery = q => q.EntityName switch
        {
            "workflow" => new EntityCollection(
            [
                Row(Id, 0), Row(Other, 0, ("name", "The child")),
                Row(copy, 0, ("name", "The child"), ("type", new OptionSetValue(2)), ("parentworkflowid", new EntityReference("workflow", Other))),
            ]),
            "template" => new EntityCollection([new Entity("template", template) { ["title"] = "Welcome" }]),
            _ => throw new InvalidOperationException(q.EntityName),
        };
        var result = (await Get(fake)).Value!;

        var children = result.Steps.Take(4).Select(s => s.ChildWorkflow!).ToList();
        Assert.Equal([true, true, false, true], children.Select(c => c.Found!.Value));
        Assert.Equal([true, null, null, null], children.Select(c => c.IsSelf));
        Assert.Equal("The child", children[1].Name);
        Assert.Equal(missing.ToString(), children[2].Id);
        Assert.Equal(Other.ToString(), children[3].Id);
        Assert.Equal("Welcome", result.Steps[4].Template!.Name);
        Assert.Equal(["workflow", "template"], fake.Queries.Select(q => q.EntityName));
        Assert.Contains("title", fake.Queries[1].ColumnSet.Columns);
        Assert.Empty(result.Notes);
    }

    [Fact]
    public async Task Names_that_cannot_be_read_leave_the_ids_and_a_note()
    {
        var fake = new FakeClassicWorkflowsClient
        {
            Rows = { [Id] = Row(Id, 0, ("xaml", Definition(Child(1, Other)))) },
            OnQuery = _ => throw Faults.With(unchecked((int)0x80040220), "no"),
        };
        var result = (await Get(fake)).Value!;
        var child = Assert.Single(result.Steps).ChildWorkflow!;
        Assert.Equal((Other.ToString(), null, null), (child.Id, child.Name, child.Found));
        Assert.Contains("read access to the workflow table", Assert.Single(result.Notes));
    }

    [Fact]
    public async Task The_raw_definition_is_returned_unchanged()
    {
        const string xaml = "<?xml version=\"1.0\" encoding=\"utf-16\"?>\r\n<Activity><broken";
        var fake = new FakeClassicWorkflowsClient { Rows = { [Id] = Row(Id, 3, ("xaml", xaml)) } };
        Assert.Equal(xaml, (await new ClassicWorkflowsService(fake).GetXamlAsync(Id, CancellationToken.None)).Value!.Xaml);
        Assert.Contains("xaml", Assert.Single(fake.Retrieves).Columns);
    }

    // ── Faults ───────────────────────────────────────────────────────────

    [Theory]
    [InlineData(0x80040217, 404, "not found")]
    [InlineData(0x80040220, 403, "prvReadWorkflow")]
    [InlineData(0x80048306, 403, "You do not have permission to read processes in this environment.")]
    [InlineData(0x80072321, 429, "Retry after 00:00:07")]
    [InlineData(0x80072322, 429, "Retry after 00:00:07")]
    [InlineData(0x80072326, 429, "Retry after 00:00:07")]
    [InlineData(0x80044150, 400, "Something")]
    public async Task Faults_say_what_went_wrong(uint code, int status, string text)
    {
        var fake = new FakeClassicWorkflowsClient { OnQuery = _ => throw Faults.With(unchecked((int)code), "Something.", TimeSpan.FromSeconds(7)) };
        var problem = (await new ClassicWorkflowsService(fake).GetProcessesAsync(CancellationToken.None)).Problem!;
        Assert.Equal(status, problem.Status);
        Assert.Contains(text, problem.Message);
    }

    [Fact]
    public async Task A_deleted_process_is_not_found() => Assert.Equal("ProcessNotFound", (await Get(new FakeClassicWorkflowsClient())).Problem!.Code);

    [Fact]
    public async Task Cancelling_stops_the_read()
    {
        using var source = new CancellationTokenSource();
        await source.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new ClassicWorkflowsService(new FakeClassicWorkflowsClient()).GetProcessesAsync(source.Token));
    }

    [Fact]
    public void Json_leaves_out_what_a_step_does_not_have()
    {
        var json = JsonSerializer.Serialize(ClassicProcessReader.Read(Definition(Simple(1))).Steps, ClassicWorkflowsEndpoints.Json);
        Assert.StartsWith("[{\"number\":1,\"type\":\"update\",\"designerId\":\"UpdateStep1\"", json);
        Assert.DoesNotContain("null", json);
        Assert.DoesNotContain("\"source\"", json);
    }
}
