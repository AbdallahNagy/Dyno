using System.Collections.Concurrent;
using System.Globalization;
using Dyno.Api.Services;

namespace Dyno.Api.Tools.BulkDataUpdater;

public static class BulkDataUpdaterRunStatus
{
    public const string Running = "running";
    public const string Cancelling = "cancelling";
    public const string Cancelled = "cancelled";
    public const string Completed = "completed";
    /// <summary>Ended at the first error because the user asked for that.</summary>
    public const string Stopped = "stopped";
    public const string Failed = "failed";
}

public sealed class BulkDataUpdaterJob
{
    private readonly object _gate = new();
    private readonly List<RunLogEntryDto> _log = [];
    private readonly CancellationTokenSource _cancel = new();
    private readonly TimeProvider _clock;
    private int _completedBatches;
    private TimeSpan _batchTime;
    private int _timedRecords;
    private string? _message;
    private DateTimeOffset? _pauseUntil;

    public BulkDataUpdaterJob(PreparedRun run, DataverseConnectionContext connection, TimeProvider clock)
    {
        Run = run;
        Connection = connection;
        _clock = clock;
        StartedAt = clock.GetUtcNow();
        Total = run.Ids.Count;
    }

    public Guid Id { get; } = Guid.NewGuid();
    public PreparedRun Run { get; }
    public DataverseConnectionContext Connection { get; }
    public DateTimeOffset StartedAt { get; }
    public string Status { get; private set; } = BulkDataUpdaterRunStatus.Running;
    public int Total { get; }
    public int Processed { get; private set; }
    public int Succeeded { get; private set; }
    public int Skipped { get; private set; }
    public int Failed { get; private set; }

    /// <summary>Cancelled when the user asks the run to stop. Cuts a pause or a throttling wait short.</summary>
    public CancellationToken StopToken => _cancel.Token;

    public bool StopRequested
    {
        get
        {
            lock (_gate) return Status == BulkDataUpdaterRunStatus.Cancelling;
        }
    }

    public bool IsFinished
    {
        get
        {
            lock (_gate) return IsEnd(Status);
        }
    }

    public void RequestCancel()
    {
        lock (_gate)
        {
            if (Status != BulkDataUpdaterRunStatus.Running) return;
            Status = BulkDataUpdaterRunStatus.Cancelling;
        }

        _cancel.Cancel();
    }

    /// <summary>Adds the outcome of some records. Every record ends in the log exactly once.</summary>
    public void Record(IEnumerable<RunLogEntryDto> entries)
    {
        lock (_gate)
        {
            foreach (var entry in entries)
            {
                _log.Add(entry);
                Processed++;
                switch (entry.Result)
                {
                    case RunResults.Updated:
                        Succeeded++;
                        break;
                    case RunResults.Skipped:
                        Skipped++;
                        break;
                    default:
                        Failed++;
                        break;
                }
            }
        }
    }

    /// <summary>Feeds the time estimate with one finished batch.</summary>
    public void RecordBatchTime(int records, TimeSpan duration)
    {
        lock (_gate)
        {
            _completedBatches++;
            _batchTime += duration;
            _timedRecords += records;
        }
    }

    public void SetPause(TimeSpan? pause)
    {
        lock (_gate) _pauseUntil = pause is { } span ? _clock.GetUtcNow() + span : null;
    }

    public void Finish()
    {
        lock (_gate)
        {
            _pauseUntil = null;
            Status = Status switch
            {
                BulkDataUpdaterRunStatus.Cancelling => BulkDataUpdaterRunStatus.Cancelled,
                BulkDataUpdaterRunStatus.Running => BulkDataUpdaterRunStatus.Completed,
                _ => Status,
            };
        }
    }

    public void StopOnError()
    {
        lock (_gate)
        {
            if (IsEnd(Status)) return;
            _pauseUntil = null;
            Status = BulkDataUpdaterRunStatus.Stopped;
        }
    }

    public void Fail(string message)
    {
        lock (_gate)
        {
            if (IsEnd(Status)) return;
            _pauseUntil = null;
            Status = BulkDataUpdaterRunStatus.Failed;
            _message = message;
        }
    }

    /// <summary>The run state with log entries from <paramref name="after"/> on.</summary>
    public RunDto ToDto(int after = 0)
    {
        lock (_gate)
        {
            var offset = Math.Clamp(after, 0, _log.Count);
            var running = Status is BulkDataUpdaterRunStatus.Running or BulkDataUpdaterRunStatus.Cancelling;
            int? pauseLeft = running && _pauseUntil is { } until
                ? Math.Max(0, (int)Math.Ceiling((until - _clock.GetUtcNow()).TotalSeconds))
                : null;
            return new RunDto
            {
                Status = Status,
                Total = Total,
                Processed = Processed,
                Succeeded = Succeeded,
                Skipped = Skipped,
                Failed = Failed,
                StartedAt = StartedAt.ToString("O", CultureInfo.InvariantCulture),
                EstimatedSecondsRemaining = Status == BulkDataUpdaterRunStatus.Running ? Estimate() : null,
                SecondsPerRecord = _timedRecords > 0 ? Math.Round(_batchTime.TotalSeconds / _timedRecords, 3) : null,
                PauseSecondsLeft = pauseLeft,
                Message = _message,
                LogOffset = offset,
                LogCount = _log.Count,
                Log = _log.Skip(offset).ToList(),
            };
        }
    }

    /// <summary>Average batch time plus the pause, times the batches still to send. Null until a batch has finished.</summary>
    private int? Estimate()
    {
        if (_completedBatches <= 0) return null;
        var remaining = Total - Processed;
        if (remaining <= 0) return 0;
        var batches = (remaining + Run.BatchSize - 1) / Run.BatchSize;
        var average = _batchTime.TotalSeconds / _completedBatches;
        return (int)Math.Ceiling(batches * (average + Run.DelaySeconds));
    }

    private static bool IsEnd(string status) =>
        status is BulkDataUpdaterRunStatus.Cancelled
            or BulkDataUpdaterRunStatus.Completed
            or BulkDataUpdaterRunStatus.Stopped
            or BulkDataUpdaterRunStatus.Failed;
}

public interface IBulkDataUpdaterJobStore
{
    Guid Save(PreparedRun run, DataverseConnectionContext connection);
    BulkDataUpdaterJob? Get(Guid id);
    BulkDataUpdaterJob? DequeueNext();
}

public sealed class InMemoryBulkDataUpdaterJobStore(TimeProvider clock) : IBulkDataUpdaterJobStore
{
    private readonly ConcurrentDictionary<Guid, BulkDataUpdaterJob> _jobs = new();
    private readonly ConcurrentQueue<Guid> _queue = new();

    public InMemoryBulkDataUpdaterJobStore() : this(TimeProvider.System)
    {
    }

    public Guid Save(PreparedRun run, DataverseConnectionContext connection)
    {
        var job = new BulkDataUpdaterJob(run, connection, clock);
        _jobs[job.Id] = job;
        _queue.Enqueue(job.Id);
        return job.Id;
    }

    public BulkDataUpdaterJob? Get(Guid id) => _jobs.GetValueOrDefault(id);

    public BulkDataUpdaterJob? DequeueNext()
    {
        while (_queue.TryDequeue(out var id))
        {
            if (_jobs.TryGetValue(id, out var job)) return job;
        }

        return null;
    }
}
