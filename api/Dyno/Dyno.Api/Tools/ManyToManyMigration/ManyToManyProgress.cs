namespace Dyno.Api.Tools.ManyToManyMigration;

/// <summary>
/// The state of one many-to-many job. The run records into it while the status route reads it, so every
/// member takes the same lock and <see cref="Snapshot"/> returns a copy.
/// </summary>
public sealed class ManyToManyProgress
{
    private readonly object _gate = new();
    private readonly List<ManyToManyJobError> _errors = [];
    private ManyToManyJobStatus _status = ManyToManyJobStatus.Queued;
    private int _total;
    private int _processed;
    private int _associated;
    private int _alreadyLinked;
    private int _notFound;
    private int _disassociated;
    private int _failed;

    public ManyToManyJobStatus Status
    {
        get { lock (_gate) return _status; }
    }

    public void MarkRunning()
    {
        lock (_gate) _status = ManyToManyJobStatus.Running;
    }

    public void Complete()
    {
        lock (_gate) _status = ManyToManyJobStatus.Completed;
    }

    /// <summary>The run stopped. The error is recorded against no pair.</summary>
    public void Fail(string message)
    {
        lock (_gate)
        {
            _status = ManyToManyJobStatus.Failed;
            _errors.Add(new ManyToManyJobError("N/A", message));
        }
    }

    public void SetTotal(int total)
    {
        lock (_gate) _total = total;
    }

    public void AddToTotal(int count)
    {
        lock (_gate) _total += count;
    }

    public void RecordAssociated()
    {
        lock (_gate)
        {
            _processed++;
            _associated++;
        }
    }

    public void RecordAlreadyLinked()
    {
        lock (_gate)
        {
            _processed++;
            _alreadyLinked++;
        }
    }

    public void RecordNotFound()
    {
        lock (_gate)
        {
            _processed++;
            _notFound++;
        }
    }

    public void RecordDisassociated()
    {
        lock (_gate)
        {
            _processed++;
            _disassociated++;
        }
    }

    /// <summary>A pair Dataverse rejected. It counts as processed and failed.</summary>
    public void RecordRejected(string pair, string message)
    {
        lock (_gate)
        {
            _processed++;
            _failed++;
            _errors.Add(new ManyToManyJobError(pair, message));
        }
    }

    /// <summary>The disassociate step did not run. It counts as one failure against no pair.</summary>
    public void RecordDisassociateBlocked(string reason)
    {
        lock (_gate)
        {
            _failed++;
            _errors.Add(new ManyToManyJobError("N/A", reason));
        }
    }

    public ManyToManyStatusSnapshot Snapshot()
    {
        lock (_gate)
        {
            return new ManyToManyStatusSnapshot(
                _status, _total, _processed, _associated, _alreadyLinked, _notFound, _disassociated, _failed,
                _errors.ToList());
        }
    }
}

/// <summary>A copy of a job's state at one moment.</summary>
public sealed record ManyToManyStatusSnapshot(
    ManyToManyJobStatus Status,
    int Total,
    int Processed,
    int Associated,
    int AlreadyLinked,
    int NotFound,
    int Disassociated,
    int Failed,
    IReadOnlyList<ManyToManyJobError> Errors);
