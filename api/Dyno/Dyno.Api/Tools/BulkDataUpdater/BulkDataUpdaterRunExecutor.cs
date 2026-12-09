using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Services;
using Dyno.Api.Tools.Agent.Kernel;

namespace Dyno.Api.Tools.BulkDataUpdater;

/// <summary>
/// Runs one job in sequential batches. Each batch reads the current values it needs, builds one update per
/// record (skipping records that already hold the new values), and sends them as one UpdateRequest,
/// UpdateMultiple or ExecuteMultiple. Throttled requests did not run, so they wait for Retry-After and are
/// resent. A stop request takes effect after the batch in flight or cuts a pause short.
/// </summary>
public sealed class BulkDataUpdaterRunExecutor(IBulkDataUpdaterClient client, IBulkDataUpdaterDelay delay, TimeProvider clock)
{
    public const string UnknownOutcomeMessage =
        "Outcome unknown: the request did not finish. Run the query again to check this record.";

    public const string SkippedMessage = "Already holds the new value.";

    public const string NotFoundMessage = "The record was not found. It may have been deleted, or you cannot read it.";

    private const int MaxThrottleAttempts = 6;
    private static readonly TimeSpan MaxThrottleWait = TimeSpan.FromMinutes(15);

    public async Task RunAsync(BulkDataUpdaterJob job, CancellationToken cancellationToken)
    {
        var run = job.Run;
        var ids = run.Ids;
        var batchSize = run.BatchSize;
        var index = 0;
        var retry = new RetryPolicy(
            (wait, _) => WaitAsync(job, wait, cancellationToken),
            MaxThrottleAttempts,
            MaxThrottleWait);

        while (index < ids.Count && !job.StopRequested)
        {
            var batch = ids.Skip(index).Take(batchSize).ToList();
            var started = clock.GetTimestamp();

            Dictionary<Guid, Entity>? current = null;
            if (run.ReadColumns.Count > 0)
            {
                try
                {
                    current = await ReadAsync(run, batch, retry, cancellationToken);
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
                {
                    break; // Stop was requested while waiting out a throttling fault.
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    job.Fail($"Could not read the current values: {DataverseErrorFormatter.Format(ex)}");
                    return;
                }
            }

            var entries = new Dictionary<Guid, RunLogEntryDto>();
            var toSend = new List<Entity>();
            var stopAfterBatch = false;
            foreach (var id in batch)
            {
                var built = Build(run, id, current);
                if (built.Error is not null)
                {
                    entries[id] = Entry(id, RunResults.Failed, built.Error);
                    if (run.StopOnFirstError)
                    {
                        stopAfterBatch = true;
                        break;
                    }
                }
                else if (built.Update is null)
                {
                    entries[id] = Entry(id, RunResults.Skipped, SkippedMessage);
                }
                else
                {
                    toSend.Add(built.Update);
                }
            }

            var sent = await SendAsync(run, toSend, retry, cancellationToken);
            if (sent.ShrinkTo is int limit)
            {
                batchSize = limit; // Rejected before any request ran, so the same records go again.
                continue;
            }

            if (sent.StoppedWhileWaiting) break;
            if (sent.Throttled is not null)
            {
                job.Fail($"Dataverse service protection limits stopped the run: {sent.Throttled}");
                return;
            }

            foreach (var entry in sent.Entries) entries[Guid.Parse(entry.Id)] = entry;
            job.Record(batch.Where(entries.ContainsKey).Select(id => entries[id]));
            job.RecordBatchTime(entries.Count, clock.GetElapsedTime(started));

            if (sent.Unknown is not null)
            {
                job.Fail($"{sent.Unknown} {toSend.Count:N0} records in the last batch have an unknown outcome.");
                return;
            }

            if (stopAfterBatch || sent.StoppedOnError)
            {
                job.StopOnError();
                return;
            }

            index += batch.Count;
            if (index < ids.Count && run.DelaySeconds > 0 && !job.StopRequested)
            {
                try
                {
                    await WaitAsync(job, TimeSpan.FromSeconds(run.DelaySeconds), cancellationToken);
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
                {
                    // Stop was requested during the pause.
                }
            }
        }

        job.Finish();
    }

    /// <summary>One update for a record, null when nothing changes, or the reason it cannot be built.</summary>
    public static (Entity? Update, string? Error) Build(PreparedRun run, Guid id, IReadOnlyDictionary<Guid, Entity>? current)
    {
        var update = new Entity(run.Entity, id);
        if (run.Status is { } target)
        {
            // Always both: Dataverse does not reliably derive one from the other.
            update["statecode"] = new OptionSetValue(target.State);
            update["statuscode"] = new OptionSetValue(target.Status);
            return (update, null);
        }

        Entity? record = null;
        if (current is not null && !current.TryGetValue(id, out record))
            return (null, NotFoundMessage);

        foreach (var change in run.Changes)
        {
            object? value;
            switch (change.Action)
            {
                case ChangeActions.Set:
                    value = change.Value;
                    break;
                case ChangeActions.Clear:
                    value = null;
                    break;
                case ChangeActions.Copy:
                    value = BulkDataUpdaterValues.CopyValue(Value(record, change.Source!.LogicalName), change.Column);
                    break;
                case ChangeActions.Template:
                    value = BulkDataUpdaterValues.RenderTemplate(change.Template!, record ?? new Entity(run.Entity, id));
                    break;
                default:
                    continue;
            }

            var check = BulkDataUpdaterValues.Check(value, change.Column);
            if (check.Error is not null) return (null, $"{change.Column.LogicalName}: {check.Error}");

            if (change.OnlyIfChanged
                && BulkDataUpdaterValues.SameValue(Value(record, change.Column.LogicalName), value, change.Column))
            {
                continue;
            }

            update[change.Column.LogicalName] = value;
        }

        return update.Attributes.Count == 0 ? (null, null) : (update, null);
    }

    public static QueryExpression ReadQuery(PreparedRun run, IReadOnlyCollection<Guid> ids)
    {
        var query = new QueryExpression(run.Entity)
        {
            ColumnSet = new ColumnSet(run.ReadColumns.ToArray()),
            NoLock = false,
        };
        query.Criteria.AddCondition(run.PrimaryIdAttribute, ConditionOperator.In, ids.Cast<object>().ToArray());
        return query;
    }

    private async Task<Dictionary<Guid, Entity>> ReadAsync(
        PreparedRun run,
        List<Guid> batch,
        RetryPolicy retry,
        CancellationToken cancellationToken)
    {
        var records = new Dictionary<Guid, Entity>();
        foreach (var chunk in batch.Chunk(BulkDataUpdaterLimits.ReadChunkSize))
        {
            var query = ReadQuery(run, chunk);
            var result = await retry.RunAsync(token => client.RetrieveMultipleAsync(query, token), cancellationToken);
            foreach (var row in result.Entities) records[row.Id] = row;
        }

        return records;
    }

    private sealed class SendResult
    {
        public List<RunLogEntryDto> Entries { get; } = [];
        public int? ShrinkTo { get; set; }
        public bool StoppedOnError { get; set; }
        public bool StoppedWhileWaiting { get; set; }
        public string? Throttled { get; set; }
        public string? Unknown { get; set; }
    }

    private async Task<SendResult> SendAsync(
        PreparedRun run,
        List<Entity> updates,
        RetryPolicy retry,
        CancellationToken cancellationToken)
    {
        var result = new SendResult();
        if (updates.Count == 0) return result;

        OrganizationRequest request = updates.Count == 1
            ? new UpdateRequest { Target = updates[0] }
            : run.UseUpdateMultiple
                ? new UpdateMultipleRequest { Targets = new EntityCollection(updates) { EntityName = run.Entity } }
                : Batch(updates, continueOnError: !run.StopOnFirstError);

        OrganizationResponse response;
        try
        {
            response = await retry.RunAsync(token => client.ExecuteAsync(request, token), cancellationToken);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            result.StoppedWhileWaiting = true;
            return result;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var fault = BulkDataUpdaterFaults.Unwrap(ex)?.Detail;
            var message = DataverseErrorFormatter.Format(ex);
            if (request is ExecuteMultipleRequest
                && BulkDataUpdaterFaults.MaxBatchSize(fault) is int limit && limit >= 1 && limit < updates.Count)
            {
                result.ShrinkTo = limit;
                return result;
            }

            if (fault is not null && BulkDataUpdaterFaults.IsServiceProtection(fault.ErrorCode))
            {
                result.Throttled = message;
                return result;
            }

            if (fault is not null && request is UpdateRequest)
            {
                result.Entries.Add(Entry(updates[0].Id, RunResults.Failed, BulkDataUpdaterFaults.ItemMessage(fault)));
                result.StoppedOnError = run.StopOnFirstError;
                return result;
            }

            if (fault is not null && request is UpdateMultipleRequest)
            {
                // One transaction: Dataverse rolled the whole batch back and does not say which record failed.
                var text = $"The Update Multiple batch failed as a whole: {BulkDataUpdaterFaults.ItemMessage(fault)}";
                result.Entries.AddRange(updates.Select(u => Entry(u.Id, RunResults.Failed, text)));
                result.StoppedOnError = run.StopOnFirstError;
                return result;
            }

            result.Entries.AddRange(updates.Select(u => Entry(u.Id, RunResults.Failed, UnknownOutcomeMessage)));
            result.Unknown = message;
            return result;
        }

        if (response is not ExecuteMultipleResponse multiple)
        {
            result.Entries.AddRange(updates.Select(u => Entry(u.Id, RunResults.Updated, "")));
            return result;
        }

        var faults = multiple.Responses
            .Where(item => item.Fault is not null && item.RequestIndex >= 0 && item.RequestIndex < updates.Count)
            .ToDictionary(item => item.RequestIndex, item => item.Fault);
        // Without ContinueOnError the requests after the first fault were never run.
        var lastRun = run.StopOnFirstError && faults.Count > 0 ? faults.Keys.Min() : updates.Count - 1;
        for (var i = 0; i <= lastRun; i++)
        {
            result.Entries.Add(faults.TryGetValue(i, out var itemFault)
                ? Entry(updates[i].Id, RunResults.Failed, BulkDataUpdaterFaults.ItemMessage(itemFault))
                : Entry(updates[i].Id, RunResults.Updated, ""));
        }

        result.StoppedOnError = run.StopOnFirstError && faults.Count > 0;
        return result;
    }

    public static ExecuteMultipleRequest Batch(IEnumerable<Entity> updates, bool continueOnError)
    {
        var request = new ExecuteMultipleRequest
        {
            Settings = new ExecuteMultipleSettings
            {
                ContinueOnError = continueOnError,
                ReturnResponses = false,
            },
            Requests = new OrganizationRequestCollection(),
        };
        foreach (var update in updates)
            request.Requests.Add(new UpdateRequest { Target = update });
        return request;
    }

    /// <summary>A pause the user can cut short. Shown in the run view while it lasts.</summary>
    private async Task WaitAsync(BulkDataUpdaterJob job, TimeSpan wait, CancellationToken cancellationToken)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, job.StopToken);
        job.SetPause(wait);
        try
        {
            await delay.WaitAsync(wait, linked.Token);
        }
        finally
        {
            job.SetPause(null);
        }
    }

    private static object? Value(Entity? record, string column) =>
        record is not null && record.Attributes.TryGetValue(column, out var value) ? value : null;

    private static RunLogEntryDto Entry(Guid id, string result, string message) =>
        new() { Id = id.ToString(), Result = result, Message = message };
}
