using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.BulkDataUpdater;
using Xunit;

namespace Dyno.Api.Tests.Tools.BulkDataUpdater;

public sealed class BulkDataUpdaterRunExecutorTests
{
    private static readonly StringAttributeMetadata Name = Meta.Text("name", 10);
    private static readonly StringAttributeMetadata Description = Meta.Text("description", 10);

    private static List<Guid> NewIds(int count) => Enumerable.Range(0, count).Select(_ => Guid.NewGuid()).ToList();

    private static PreparedRun Run(
        List<Guid> ids,
        int batchSize = 100,
        int delaySeconds = 0,
        bool updateMultiple = false,
        bool stopOnFirstError = false,
        List<PreparedChange>? changes = null,
        (int, int)? status = null)
    {
        changes ??= status is null ? [new PreparedChange { Column = Name, Action = ChangeActions.Set, Value = "New" }] : [];
        var read = changes.Where(c => c.OnlyIfChanged).Select(c => c.Column.LogicalName)
            .Concat(changes.Where(c => c.Source is not null).Select(c => c.Source!.LogicalName))
            .Concat(changes.Where(c => c.Template is not null).SelectMany(c => BulkDataUpdaterValues.TemplateColumns(c.Template!)))
            .Distinct()
            .ToList();
        return new PreparedRun
        {
            Entity = "account",
            PrimaryIdAttribute = "accountid",
            Ids = ids,
            Changes = changes,
            Status = status,
            ReadColumns = read,
            BatchSize = batchSize,
            DelaySeconds = delaySeconds,
            UseUpdateMultiple = updateMultiple,
            StopOnFirstError = stopOnFirstError,
        };
    }

    private static BulkDataUpdaterJob Job(PreparedRun run) => new(run, Meta.Connection(), TimeProvider.System);

    private static Task Execute(FakeUpdaterClient fake, BulkDataUpdaterJob job, FakeUpdaterDelay? delay = null) =>
        new BulkDataUpdaterRunExecutor(fake, delay ?? new FakeUpdaterDelay(), TimeProvider.System).RunAsync(job, CancellationToken.None);

    private static IEnumerable<Entity> Targets(OrganizationRequest request) => request switch
    {
        ExecuteMultipleRequest multiple => multiple.Requests.Cast<UpdateRequest>().Select(r => r.Target),
        UpdateMultipleRequest many => many.Targets.Entities,
        UpdateRequest one => [one.Target],
        _ => [],
    };

    [Fact]
    public async Task Batches_go_out_as_execute_multiple_updates_and_every_record_is_logged()
    {
        var ids = NewIds(5);
        var fake = new FakeUpdaterClient { OnExecute = _ => Meta.Faults() };
        var job = Job(Run(ids, batchSize: 2));

        await Execute(fake, job);

        Assert.Equal([2, 2], fake.Executes.OfType<ExecuteMultipleRequest>().Select(b => b.Requests.Count).ToArray());
        var single = Assert.IsType<UpdateRequest>(fake.Executes[2]);
        Assert.Equal(ids[4], single.Target.Id);
        Assert.All(fake.Executes.OfType<ExecuteMultipleRequest>(), b =>
        {
            Assert.True(b.Settings.ContinueOnError);
            Assert.False(b.Settings.ReturnResponses);
        });
        Assert.All(fake.Executes.SelectMany(Targets), t => Assert.Equal("New", t["name"]));
        Assert.Empty(fake.Queries); // No read needed for a plain set.

        var dto = job.ToDto();
        Assert.Equal("completed", dto.Status);
        Assert.Equal(5, dto.Succeeded);
        Assert.Equal(ids.Select(id => id.ToString()), dto.Log.Select(e => e.Id));
        Assert.All(dto.Log, e => Assert.Equal("updated", e.Result));
    }

    [Fact]
    public async Task Faults_map_to_their_record_and_the_run_goes_on()
    {
        var ids = NewIds(3);
        var fake = new FakeUpdaterClient { OnExecute = _ => Meta.Faults((1, unchecked((int)0x80040220), "Missing privilege")) };
        var job = Job(Run(ids));

        await Execute(fake, job);

        var dto = job.ToDto();
        Assert.Equal("completed", dto.Status);
        Assert.Equal(2, dto.Succeeded);
        Assert.Equal(1, dto.Failed);
        Assert.Equal("failed", dto.Log[1].Result);
        Assert.Equal("Missing privilege (0x80040220)", dto.Log[1].Message);
    }

    [Fact]
    public async Task Stop_at_first_error_counts_committed_requests_and_leaves_the_rest_not_run()
    {
        var ids = NewIds(6);
        var fake = new FakeUpdaterClient { OnExecute = _ => Meta.Faults((1, -1, "Plug-in error")) };
        var job = Job(Run(ids, batchSize: 4, stopOnFirstError: true));

        await Execute(fake, job);

        var batch = Assert.IsType<ExecuteMultipleRequest>(Assert.Single(fake.Executes));
        Assert.False(batch.Settings.ContinueOnError);
        var dto = job.ToDto();
        Assert.Equal("stopped", dto.Status);
        Assert.Equal(1, dto.Succeeded);
        Assert.Equal(1, dto.Failed);
        Assert.Equal(2, dto.Processed);
        Assert.Equal(6, dto.Total);
    }

    [Fact]
    public async Task A_failed_update_multiple_batch_marks_every_record_in_it_failed()
    {
        var ids = NewIds(3);
        var fake = new FakeUpdaterClient
        {
            OnExecute = request => request is UpdateMultipleRequest
                ? throw Meta.Fault(-2147220891, "Bad value")
                : new UpdateResponse(),
        };
        var job = Job(Run(ids, updateMultiple: true));

        await Execute(fake, job);

        Assert.IsType<UpdateMultipleRequest>(Assert.Single(fake.Executes));
        var dto = job.ToDto();
        Assert.Equal("completed", dto.Status);
        Assert.Equal(3, dto.Failed);
        Assert.All(dto.Log, e => Assert.Contains("failed as a whole", e.Message));
    }

    [Fact]
    public async Task Only_if_changed_reads_current_values_and_skips_records_that_already_match()
    {
        var ids = NewIds(3);
        var change = new PreparedChange { Column = Name, Action = ChangeActions.Set, Value = "Same", OnlyIfChanged = true };
        var fake = new FakeUpdaterClient
        {
            OnQuery = _ => new EntityCollection(
            [
                new Entity("account", ids[0]) { ["name"] = "Same" },
                new Entity("account", ids[1]) { ["name"] = "Other" },
            ]),
            OnExecute = _ => new UpdateResponse(),
        };
        var job = Job(Run(ids, changes: [change]));

        await Execute(fake, job);

        var query = Assert.IsType<QueryExpression>(Assert.Single(fake.Queries));
        Assert.Equal(["name"], query.ColumnSet.Columns);
        Assert.Equal(ConditionOperator.In, query.Criteria.Conditions.Single().Operator);
        var sent = Assert.IsType<UpdateRequest>(Assert.Single(fake.Executes));
        Assert.Equal(ids[1], sent.Target.Id);

        var dto = job.ToDto();
        Assert.Equal(["skipped", "updated", "failed"], dto.Log.Select(e => e.Result).ToArray());
        Assert.Equal(BulkDataUpdaterRunExecutor.NotFoundMessage, dto.Log[2].Message);
    }

    [Fact]
    public async Task Copy_and_template_values_are_computed_per_record_and_checked_against_limits()
    {
        var ids = NewIds(2);
        var changes = new List<PreparedChange>
        {
            new() { Column = Description, Action = ChangeActions.Template, Template = "{name}!" },
        };
        var fake = new FakeUpdaterClient
        {
            OnQuery = _ => new EntityCollection(
            [
                new Entity("account", ids[0]) { ["name"] = "Short" },
                new Entity("account", ids[1]) { ["name"] = "Much too long" },
            ]),
            OnExecute = _ => new UpdateResponse(),
        };
        var job = Job(Run(ids, changes: changes));

        await Execute(fake, job);

        var sent = Assert.IsType<UpdateRequest>(Assert.Single(fake.Executes));
        Assert.Equal("Short!", sent.Target["description"]);
        var dto = job.ToDto();
        Assert.Equal("failed", dto.Log[1].Result);
        Assert.Contains("allows 10", dto.Log[1].Message);
    }

    [Fact]
    public async Task Status_changes_always_send_both_columns()
    {
        var ids = NewIds(2);
        var fake = new FakeUpdaterClient { OnExecute = _ => Meta.Faults() };
        var job = Job(Run(ids, status: (1, 2)));

        await Execute(fake, job);

        Assert.All(fake.Executes.SelectMany(Targets), target =>
        {
            Assert.Equal(1, ((OptionSetValue)target["statecode"]).Value);
            Assert.Equal(2, ((OptionSetValue)target["statuscode"]).Value);
        });
    }

    [Fact]
    public async Task A_max_batch_size_fault_shrinks_and_resends_the_same_records()
    {
        var ids = NewIds(3);
        var calls = 0;
        var fake = new FakeUpdaterClient
        {
            OnExecute = request =>
            {
                calls++;
                if (calls == 1) throw Meta.Fault(-1, "Too many", "MaxBatchSize", 2);
                return request is ExecuteMultipleRequest ? Meta.Faults() : new UpdateResponse();
            },
        };
        var job = Job(Run(ids, batchSize: 3));

        await Execute(fake, job);

        Assert.Equal(3, Targets(fake.Executes[0]).Count());
        Assert.Equal(2, Targets(fake.Executes[1]).Count());
        Assert.Single(Targets(fake.Executes[2]));
        Assert.Equal(3, job.ToDto().Succeeded);
    }

    [Fact]
    public async Task Throttled_batches_wait_for_retry_after_and_are_resent()
    {
        var ids = NewIds(2);
        var calls = 0;
        var delay = new FakeUpdaterDelay();
        var fake = new FakeUpdaterClient
        {
            OnExecute = _ =>
            {
                calls++;
                if (calls == 1) throw Meta.Fault(BulkDataUpdaterFaults.TimeLimitExceeded, "Slow down", "Retry-After", TimeSpan.FromSeconds(12));
                return Meta.Faults();
            },
        };
        var job = Job(Run(ids));

        await Execute(fake, job, delay);

        Assert.Equal([TimeSpan.FromSeconds(12)], delay.Waits);
        Assert.Equal(2, fake.Executes.Count);
        Assert.Equal("completed", job.ToDto().Status);
        Assert.Equal(2, job.ToDto().Succeeded);
    }

    [Fact]
    public async Task A_transport_failure_marks_the_batch_outcome_unknown_and_ends_the_run()
    {
        var ids = NewIds(4);
        var fake = new FakeUpdaterClient { OnExecute = _ => throw new TimeoutException("The request timed out.") };
        var job = Job(Run(ids, batchSize: 2));

        await Execute(fake, job);

        var dto = job.ToDto();
        Assert.Equal("failed", dto.Status);
        Assert.Equal(2, dto.Failed);
        Assert.Equal(2, dto.Processed);
        Assert.All(dto.Log, e => Assert.Equal(BulkDataUpdaterRunExecutor.UnknownOutcomeMessage, e.Message));
        Assert.Contains("unknown outcome", dto.Message);
    }

    [Fact]
    public async Task Cancel_takes_effect_after_the_batch_in_flight()
    {
        var ids = NewIds(5);
        BulkDataUpdaterJob? job = null;
        var fake = new FakeUpdaterClient
        {
            OnExecute = _ =>
            {
                job!.RequestCancel();
                return Meta.Faults();
            },
        };
        job = Job(Run(ids, batchSize: 2));

        await Execute(fake, job);

        Assert.Single(fake.Executes);
        var dto = job.ToDto();
        Assert.Equal("cancelled", dto.Status);
        Assert.Equal(2, dto.Processed);
    }

    [Fact]
    public async Task The_pause_runs_between_batches_only_and_a_cancel_cuts_it_short()
    {
        var delay = new FakeUpdaterDelay();
        var fake = new FakeUpdaterClient { OnExecute = _ => Meta.Faults() };
        var job = Job(Run(NewIds(5), batchSize: 2, delaySeconds: 7));

        await Execute(fake, job, delay);

        Assert.Equal([TimeSpan.FromSeconds(7), TimeSpan.FromSeconds(7)], delay.Waits);

        BulkDataUpdaterJob? cancelled = null;
        var cancelling = new FakeUpdaterDelay { OnWait = () => cancelled!.RequestCancel() };
        cancelled = Job(Run(NewIds(5), batchSize: 2, delaySeconds: 7));
        await Execute(new FakeUpdaterClient { OnExecute = _ => Meta.Faults() }, cancelled, cancelling);

        Assert.Equal("cancelled", cancelled.ToDto().Status);
        Assert.Equal(2, cancelled.ToDto().Processed);
    }

    [Fact]
    public void The_log_is_returned_from_the_requested_offset()
    {
        var ids = NewIds(3);
        var job = Job(Run(ids));
        job.Record(ids.Select(id => new RunLogEntryDto { Id = id.ToString(), Result = RunResults.Updated }));

        var dto = job.ToDto(after: 2);

        Assert.Equal(2, dto.LogOffset);
        Assert.Equal(3, dto.LogCount);
        Assert.Equal(ids[2].ToString(), Assert.Single(dto.Log).Id);
    }
}
