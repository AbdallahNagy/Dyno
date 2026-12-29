namespace Dyno.Api.Tools.SqlQuery;

public enum SqlStopKind
{
    Cancelled,
    Blocked,
    Limit,
    Connection,
}

public sealed record SqlStop(SqlStopKind Kind, string Message);

/// <summary>
/// The limits of one run and the reason it stopped. The first reason is final: SQL can catch an error with
/// TRY...CATCH and carry on, so after a stop every later request is refused and the engine is cancelled.
/// </summary>
public sealed class SqlRunGuard(SqlQueryLimits limits, TimeProvider clock)
{
    private static readonly AsyncLocal<SqlRunGuard?> Ambient = new();

    private readonly object _gate = new();
    private readonly CancellationTokenSource _stop = new();
    private readonly HashSet<string> _warnings = [];
    private readonly long _startedAt = clock.GetTimestamp();
    private SqlStop? _reason;
    private long _stoppedAt;
    private int _requests;
    private int _records;
    private string? _table;
    private DateTimeOffset? _waitUntil;

    public SqlRunGuard(SqlQueryLimits limits) : this(limits, TimeProvider.System)
    {
    }

    public SqlQueryLimits Limits => limits;
    public CancellationToken StopToken => _stop.Token;
    public TimeSpan Elapsed => clock.GetElapsedTime(_startedAt);

    /// <summary>Raised once for each distinct warning, such as a page Dataverse sent without a cookie.</summary>
    public event Action<string>? Warning;

    public SqlStop? Reason
    {
        get
        {
            lock (_gate) return _reason;
        }
    }

    public bool IsStopped => Reason is not null;

    /// <summary>Whether the engine has had its time to end after a stop.</summary>
    public bool IsOverdue
    {
        get
        {
            lock (_gate) return _reason is not null && clock.GetElapsedTime(_stoppedAt) > limits.StopWait;
        }
    }

    /// <summary>
    /// The guard of the run on this thread. Remembered metadata is shared between runs, so its requests find the run
    /// they are for here.
    /// </summary>
    public static SqlRunGuard? Current => Ambient.Value;

    public IDisposable Enter()
    {
        var previous = Ambient.Value;
        Ambient.Value = this;
        return new Restore(previous);
    }

    public bool TryStop(SqlStopKind kind, string message)
    {
        lock (_gate)
        {
            if (_reason is not null) return false;
            _reason = new SqlStop(kind, message);
            _stoppedAt = clock.GetTimestamp();
        }

        _stop.Cancel();
        return true;
    }

    public void ThrowIfStopped()
    {
        if (Reason is { } reason) throw new SqlRunStoppedException(reason);
    }

    /// <summary>Counts a request that is about to be sent. Throws when the run has stopped or used its requests.</summary>
    public void BeginRequest(string? table)
    {
        ThrowIfStopped();
        bool exceeded;
        lock (_gate)
        {
            exceeded = ++_requests > limits.Requests;
            _waitUntil = null;
            if (table is not null) _table = table;
        }

        if (exceeded)
        {
            Stop(SqlStopKind.Limit, $"This query needs more than {limits.Requests:N0} requests to Dataverse. Dyno stopped it. Narrow it with a WHERE clause.");
        }
    }

    public void RecordRead(int records)
    {
        bool exceeded;
        lock (_gate)
        {
            _records += records;
            exceeded = _records > limits.RecordsRead;
        }

        if (exceeded)
        {
            Stop(SqlStopKind.Limit, "This query reads too many records. Dyno stopped it, because joins and totals would be wrong. Narrow it with a WHERE clause.");
        }
    }

    /// <summary>Waits as long as Dataverse asked for, and shows the wait as progress.</summary>
    public void WaitForThrottling(TimeSpan delay)
    {
        lock (_gate) _waitUntil = clock.GetUtcNow() + delay;
        try
        {
            Task.Delay(delay, clock, StopToken).GetAwaiter().GetResult();
        }
        catch (OperationCanceledException)
        {
            ThrowIfStopped();
            throw;
        }
        finally
        {
            lock (_gate) _waitUntil = null;
        }
    }

    public void Warn(string message)
    {
        lock (_gate)
        {
            if (!_warnings.Add(message)) return;
        }

        Warning?.Invoke(message);
    }

    /// <summary>Stops the run when it has used its time or the sidecar's memory.</summary>
    public void CheckTimeAndMemory()
    {
        if (Elapsed > limits.RunTime)
        {
            TryStop(SqlStopKind.Limit, $"This query ran for {limits.RunTime.TotalMinutes:0.#} minutes. Dyno stopped it. Narrow it with a WHERE clause.");
        }
        else if (GC.GetTotalMemory(false) > limits.MemoryBytes)
        {
            TryStop(SqlStopKind.Limit, "This query needs too much memory. Dyno stopped it. Narrow it with a WHERE clause, or join fewer rows.");
        }
    }

    public SqlProgressDto Progress()
    {
        lock (_gate)
        {
            int? wait = _waitUntil is { } until ? Math.Max(1, (int)Math.Ceiling((until - clock.GetUtcNow()).TotalSeconds)) : null;
            return new SqlProgressDto(_table, _records, wait);
        }
    }

    private void Stop(SqlStopKind kind, string message)
    {
        TryStop(kind, message);
        ThrowIfStopped();
    }

    private sealed class Restore(SqlRunGuard? previous) : IDisposable
    {
        public void Dispose() => Ambient.Value = previous;
    }
}

/// <summary>Thrown into the engine after a stop. The run reports the guard's reason, not this exception.</summary>
public sealed class SqlRunStoppedException(SqlStop reason) : Exception(reason.Message)
{
    public SqlStop Reason { get; } = reason;
}
