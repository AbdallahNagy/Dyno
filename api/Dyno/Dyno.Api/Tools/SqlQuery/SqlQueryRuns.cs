using System.Collections.Concurrent;
using Dyno.Api.Services;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// Starts queries and keeps their results until the tool deletes them. Results nobody has read for a while, and the
/// oldest ones when there are many, are dropped, because each can hold thousands of rows.
/// </summary>
public sealed class SqlQueryRuns : IDisposable
{
    public static readonly TimeSpan KeepFor = TimeSpan.FromHours(1);
    public const int MostRuns = 30;

    private sealed class Entry(SqlQueryRun run, DateTimeOffset lastUsed)
    {
        public SqlQueryRun Run => run;
        public DateTimeOffset LastUsed { get; set; } = lastUsed;
    }

    private readonly ConcurrentDictionary<Guid, Entry> _runs = new();
    private readonly SqlEnvironments _environments;
    private readonly ILogger<SqlQueryRuns> _logger;
    private readonly TimeProvider _clock;
    private readonly SqlQueryLimits _limits;
    private readonly ITimer _sweep;

    public SqlQueryRuns(SqlEnvironments environments, ILogger<SqlQueryRuns> logger) : this(environments, logger, TimeProvider.System, SqlQueryLimits.Default)
    {
    }

    public SqlQueryRuns(SqlEnvironments environments, ILogger<SqlQueryRuns> logger, TimeProvider clock, SqlQueryLimits limits)
    {
        _environments = environments;
        _logger = logger;
        _clock = clock;
        _limits = limits;
        _sweep = clock.CreateTimer(_ => DropUnused(), null, TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(5));
    }

    /// <param name="changes">The statements that may ask to change data. Without them the query only reads.</param>
    public SqlQueryRun Start(DataverseConnectionContext connection, string sql, int? maxRows, IReadOnlyList<SqlPlannedChange>? changes = null)
    {
        var owner = _environments.Seen(connection);
        var rows = Math.Clamp(maxRows ?? SqlQueryLimits.DefaultMaxRows, 1, SqlQueryLimits.HighestMaxRows);
        var run = new SqlQueryRun(owner, sql, rows, _limits, _clock, changes, connection.EnvironmentUrl);
        var entry = new Entry(run, _clock.GetUtcNow());
        run.Finished += () =>
        {
            // The app still has to read these results, so others go first.
            entry.LastUsed = _clock.GetUtcNow();
            DropUnused();
        };
        _runs[run.Id] = entry;
        DropUnused();
        // The engine has no async path, so the query keeps a thread of its own.
        _ = SqlThread.Run(() => Execute(run, connection));
        return run;
    }

    /// <summary>The run, when it belongs to this environment and user. Also hands it the request's newer token.</summary>
    public SqlQueryRun? Get(Guid id, DataverseConnectionContext connection)
    {
        var owner = _environments.Seen(connection);
        if (!_runs.TryGetValue(id, out var entry) || entry.Run.Owner != owner) return null;
        entry.LastUsed = _clock.GetUtcNow();
        return entry.Run;
    }

    public void Remove(Guid id, DataverseConnectionContext connection)
    {
        if (Get(id, connection) is null || !_runs.TryRemove(id, out var entry)) return;
        entry.Run.Cancel();
    }

    public void DropUnused()
    {
        var oldest = _clock.GetUtcNow() - KeepFor;
        foreach (var (id, entry) in _runs)
        {
            if (entry.Run.IsFinished && entry.LastUsed < oldest) _runs.TryRemove(id, out _);
        }

        var kept = 0;
        long bytes = 0;
        foreach (var (id, entry) in _runs.Where(pair => pair.Value.Run.IsFinished).OrderByDescending(pair => pair.Value.LastUsed))
        {
            bytes += entry.Run.KeptBytes;
            // One run alone always fits: it has a lower limit of its own.
            if (++kept > MostRuns || (kept > 1 && bytes > _limits.FinishedBytes)) _runs.TryRemove(id, out _);
        }
    }

    public void Dispose() => _sweep.Dispose();

    /// <summary>Always finishes the run. The result means nothing.</summary>
    private bool Execute(SqlQueryRun run, DataverseConnectionContext connection)
    {
        // From here on, so that the time limit and Cancel also hold while the connection opens.
        using var watch = new SqlRunWatch(run.Guard, () => run.Finish(null));
        try
        {
            using var use = _environments.Get(connection, run.Guard.StopToken);
            using var service = _environments.Connect(connection, use.Environment, run.Guard);
            SqlEngine.Run(run, watch, use.Environment, service);
        }
        catch (OperationCanceledException) when (run.Guard.IsStopped)
        {
            // Finish reports the reason.
        }
        catch (Exception ex)
        {
            // Only opening the connection gets here; the engine's own errors end inside Run.
            _logger.LogWarning(ex, "SQL query {RunId} could not connect", run.Id);
            run.Finish(new SqlProblemDto(SqlProblemCode.Connection, DataverseErrorFormatter.Format(ex)));
        }
        finally
        {
            run.Finish(null);
        }

        return true;
    }
}
