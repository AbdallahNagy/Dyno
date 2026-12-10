using System.Text.Json;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.BulkDataUpdater;
using Xunit;

namespace Dyno.Api.Tests.Tools.BulkDataUpdater;

public sealed class BulkDataUpdaterServiceTests
{
    private static readonly string[] Ids = [Guid.NewGuid().ToString(), Guid.NewGuid().ToString()];

    private static FakeUpdaterClient Client(EntityMetadata metadata, bool updateMultiple = true) =>
        new()
        {
            OnExecute = request => request is RetrieveEntityRequest
                ? Meta.MetadataResponse(metadata)
                : throw new InvalidOperationException("Unexpected execute"),
            OnQuery = _ => updateMultiple
                ? new EntityCollection([new Entity("sdkmessage", Guid.NewGuid())])
                : new EntityCollection(),
        };

    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement.Clone();

    [Fact]
    public async Task Capabilities_describe_columns_states_and_update_multiple_support()
    {
        var fake = Client(Meta.Account());

        var result = await new BulkDataUpdaterService(fake).GetCapabilitiesAsync("account", CancellationToken.None);

        var value = Assert.IsType<CapabilitiesResponse>(result.Value);
        Assert.True(value.UpdateMultiple);
        Assert.Null(value.BlockedReason);
        Assert.Equal("accountid", value.PrimaryIdAttribute);
        Assert.False(value.Columns.Single(c => c.LogicalName == "ownerid").Updatable);
        Assert.True(value.Columns.Single(c => c.LogicalName == "tags").Updatable);
        Assert.Equal([0, 1], value.States.Select(s => s.Value).ToArray());

        var query = Assert.IsType<QueryExpression>(Assert.Single(fake.Queries));
        Assert.Equal("sdkmessage", query.EntityName);
        Assert.Equal("UpdateMultiple", query.Criteria.Conditions.Single().Values.Single());
        var link = Assert.Single(query.LinkEntities);
        Assert.Equal("sdkmessagefilter", link.LinkToEntityName);
        Assert.Equal("account", link.LinkCriteria.Conditions.Single().Values.Single());
    }

    [Fact]
    public async Task Solution_aware_tables_are_blocked()
    {
        var metadata = Meta.Entity("savedquery", "savedqueryid", Meta.PrimaryId("savedqueryid"), Meta.Column(new IntegerAttributeMetadata(), "componentstate"));

        var result = await new BulkDataUpdaterService(Client(metadata)).GetCapabilitiesAsync("savedquery", CancellationToken.None);

        Assert.Contains("solution components", result.Value!.BlockedReason);

        var run = await new BulkDataUpdaterService(Client(metadata)).PrepareRunAsync(
            new StartRunBody { Entity = "savedquery", Ids = [.. Ids], Changes = [new ChangeBody { Column = "name", Action = "clear" }] },
            CancellationToken.None);
        Assert.Equal("TableNotSupported", run.Problem?.Code);
    }

    [Fact]
    public async Task A_run_takes_changes_or_a_status_but_not_both()
    {
        var service = new BulkDataUpdaterService(Client(Meta.Account()));

        var both = await service.PrepareRunAsync(
            new StartRunBody
            {
                Entity = "account",
                Ids = [.. Ids],
                Changes = [new ChangeBody { Column = "name", Action = "clear" }],
                Status = new StatusBody { Statecode = 1, Statuscode = 2 },
            },
            CancellationToken.None);
        var neither = await service.PrepareRunAsync(new StartRunBody { Entity = "account", Ids = [.. Ids] }, CancellationToken.None);

        Assert.Equal("InvalidAction", both.Problem?.Code);
        Assert.Equal("InvalidAction", neither.Problem?.Code);
    }

    [Fact]
    public async Task Prepared_changes_are_typed_and_list_the_columns_to_read()
    {
        var service = new BulkDataUpdaterService(Client(Meta.Account()));

        var result = await service.PrepareRunAsync(
            new StartRunBody
            {
                Entity = "account",
                Ids = [Ids[0], Ids[0], Ids[1]],
                Changes =
                [
                    new ChangeBody { Column = "industrycode", Action = "set", Value = Json("2"), OnlyIfChanged = true },
                    new ChangeBody { Column = "notes", Action = "copy", SourceColumn = "name" },
                    new ChangeBody { Column = "description", Action = "template", Template = "{name} {numberofemployees}" },
                ],
                Options = new RunOptionsBody { BatchSize = 50, UseUpdateMultiple = true },
            },
            CancellationToken.None);

        Assert.Null(result.Problem);
        var run = result.Value!;
        Assert.Equal(2, run.Ids.Count);
        Assert.Equal(2, Assert.IsType<OptionSetValue>(run.Changes[0].Value).Value);
        Assert.Equal(["industrycode", "name", "numberofemployees"], run.ReadColumns);
        Assert.True(run.UseUpdateMultiple);
        Assert.Equal(50, run.BatchSize);
    }

    [Theory]
    [InlineData("ownerid", "clear", null, null, "ColumnNotUpdatable")]
    [InlineData("statuscode", "clear", null, null, "ColumnNotUpdatable")]
    [InlineData("missing", "clear", null, null, "UnknownColumn")]
    [InlineData("numberofemployees", "template", null, "{name}", "TemplateNotAllowed")]
    [InlineData("description", "template", null, "{nope}", "UnknownColumn")]
    [InlineData("numberofemployees", "copy", "name", null, "IncompatibleCopy")]
    [InlineData("name", "set", null, null, "InvalidValue")]
    public async Task Invalid_changes_are_rejected_before_anything_is_written(
        string column, string action, string? source, string? template, string code)
    {
        var service = new BulkDataUpdaterService(Client(Meta.Account()));

        var result = await service.PrepareRunAsync(
            new StartRunBody
            {
                Entity = "account",
                Ids = [.. Ids],
                Changes = [new ChangeBody { Column = column, Action = action, SourceColumn = source, Template = template }],
            },
            CancellationToken.None);

        Assert.Equal(code, result.Problem?.Code);
    }

    [Fact]
    public async Task Update_multiple_is_refused_when_the_table_has_no_message_filter()
    {
        var service = new BulkDataUpdaterService(Client(Meta.Account(), updateMultiple: false));

        var result = await service.PrepareRunAsync(
            new StartRunBody
            {
                Entity = "account",
                Ids = [.. Ids],
                Changes = [new ChangeBody { Column = "name", Action = "clear" }],
                Options = new RunOptionsBody { UseUpdateMultiple = true },
            },
            CancellationToken.None);

        Assert.Equal("UpdateMultipleNotSupported", result.Problem?.Code);
    }

    [Fact]
    public async Task Status_reason_must_belong_to_the_status_and_blocked_states_are_refused()
    {
        var service = new BulkDataUpdaterService(Client(Meta.Account()));
        var wrongReason = await service.PrepareRunAsync(
            new StartRunBody { Entity = "account", Ids = [.. Ids], Status = new StatusBody { Statecode = 0, Statuscode = 2 } },
            CancellationToken.None);
        var ok = await service.PrepareRunAsync(
            new StartRunBody { Entity = "account", Ids = [.. Ids], Status = new StatusBody { Statecode = 1, Statuscode = 3 } },
            CancellationToken.None);

        Assert.Equal("InvalidStatusReason", wrongReason.Problem?.Code);
        Assert.Equal((1, 3), ok.Value!.Status);

        var opportunity = Meta.Entity(
            "opportunity",
            "opportunityid",
            Meta.PrimaryId("opportunityid"),
            Meta.State((0, "Open"), (1, "Won"), (2, "Lost")),
            Meta.Status((1, 0, "In Progress"), (3, 1, "Won"), (4, 2, "Canceled")));
        var won = await new BulkDataUpdaterService(Client(opportunity)).PrepareRunAsync(
            new StartRunBody { Entity = "opportunity", Ids = [.. Ids], Status = new StatusBody { Statecode = 1, Statuscode = 3 } },
            CancellationToken.None);

        Assert.Equal("StatusBlocked", won.Problem?.Code);
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(1001, 0)]
    [InlineData(100, 301)]
    public async Task Batch_size_and_pause_are_bounded(int batchSize, int delay)
    {
        var service = new BulkDataUpdaterService(Client(Meta.Account()));

        var result = await service.PrepareRunAsync(
            new StartRunBody
            {
                Entity = "account",
                Ids = [.. Ids],
                Changes = [new ChangeBody { Column = "name", Action = "clear" }],
                Options = new RunOptionsBody { BatchSize = batchSize, DelaySeconds = delay },
            },
            CancellationToken.None);

        Assert.NotNull(result.Problem);
    }
}
