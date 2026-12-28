namespace Dyno.Api.Tools.SqlQuery;

/// <summary>One query: what it returned so far, and how it ended. Read by polls while the engine's thread adds to it.</summary>
public sealed class SqlQueryRun
{
    private sealed record ResultSet(IReadOnlyList<SqlColumnDto> Columns, IReadOnlyList<object?[]> Rows, bool Truncated);

    private readonly object _gate = new();
    private readonly List<ResultSet> _sets = [];
    private readonly List<SqlMessageDto> _messages = [];
    private long _keptCharacters;
    private SqlProblemDto? _error;
    private string _status = SqlRunStatus.Running;
    private TimeSpan? _finishedAfter;
    private bool _messagesFull;

    public SqlQueryRun(string owner, string sql, int maxRows, SqlQueryLimits limits, TimeProvider clock)
    {
        Owner = owner;
        Sql = sql;
        MaxRows = maxRows;
        Guard = new SqlRunGuard(limits, clock);
        Guard.Warning += text => AddMessage(SqlMessageKind.Warning, text);
    }

    public Guid Id { get; } = Guid.NewGuid();
    /// <summary>The environment and user the run belongs to. See <see cref="SqlAccessToken.KeyFor"/>.</summary>
    public string Owner { get; }
    public string Sql { get; }
    public int MaxRows { get; }
    public SqlRunGuard Guard { get; }

    public bool IsFinished
    {
        get
        {
            lock (_gate) return _finishedAfter is not null;
        }
    }

    public void Cancel()
    {
        lock (_gate)
        {
            if (_finishedAfter is not null) return;
            _status = SqlRunStatus.Cancelling;
        }

        Guard.TryStop(SqlStopKind.Cancelled, "Query cancelled.");
    }

    /// <summary>
    /// Keeps a finished result set. Call only for a set the engine completed or the row limit ended: a cancelled
    /// total comes back as an ordinary, wrong row.
    /// </summary>
    public void AddResultSet(IReadOnlyList<SqlColumnDto> columns, IReadOnlyList<object?[]> rows, bool truncated, long characters)
    {
        lock (_gate)
        {
            _sets.Add(new ResultSet(columns, rows, truncated));
            _keptCharacters += characters;
        }

        var count = $"{rows.Count:N0} {(rows.Count == 1 ? "row" : "rows")}";
        AddMessage(SqlMessageKind.Info, truncated ? $"Stopped at {count}." : count);
        if (_sets.Count >= Guard.Limits.ResultSets)
            Guard.TryStop(SqlStopKind.Limit, $"This query returned {Guard.Limits.ResultSets} result sets. Dyno stopped it. Check the script for a loop that runs too often.");
    }

    /// <summary>Whether this much more text can be kept.</summary>
    public bool HasRoomFor(long characters)
    {
        lock (_gate) return _keptCharacters + characters <= Guard.Limits.KeptCharacters;
    }

    public void AddMessage(string kind, string text, int? line = null)
    {
        lock (_gate)
        {
            if (_messagesFull) return;
            if (_messages.Count >= Guard.Limits.Messages)
            {
                _messagesFull = true;
                _messages.Add(new SqlMessageDto(SqlMessageKind.Warning, "Later messages are not shown."));
                return;
            }
            _messages.Add(new SqlMessageDto(kind, text, line));
        }
    }

    /// <summary>Ends the run. The guard's reason wins over <paramref name="problem"/>, which is only how the engine saw it.</summary>
    public void Finish(SqlProblemDto? problem)
    {
        lock (_gate)
        {
            if (_finishedAfter is not null) return;
            var reason = Guard.Reason;
            _error = reason is null ? problem : reason.Kind switch
            {
                SqlStopKind.Cancelled => null,
                SqlStopKind.Blocked => new SqlProblemDto(SqlProblemCode.NotAllowed, reason.Message),
                SqlStopKind.Limit => new SqlProblemDto(SqlProblemCode.Limit, reason.Message),
                _ => new SqlProblemDto(SqlProblemCode.Connection, reason.Message),
            };
            // The error is the last message even when the list is full.
            if (_error is not null) _messages.Add(new SqlMessageDto(SqlMessageKind.Error, _error.Message, _error.Line));
            _status = reason?.Kind == SqlStopKind.Cancelled ? SqlRunStatus.Cancelled
                : _error is not null ? SqlRunStatus.Failed
                : SqlRunStatus.Completed;
            _finishedAfter = Guard.Elapsed;
        }
    }

    public SqlRunDto ToDto(int messagesAfter = 0, int? set = null, int after = 0, int take = SqlQueryLimits.HighestMaxRows)
    {
        lock (_gate)
        {
            var offset = Math.Clamp(messagesAfter, 0, _messages.Count);
            SqlRowsDto? page = null;
            if (set is { } index && index >= 0 && index < _sets.Count)
            {
                var start = Math.Clamp(after, 0, _sets[index].Rows.Count);
                page = new SqlRowsDto(index, start, _sets[index].Rows.Skip(start).Take(Math.Clamp(take, 0, SqlQueryLimits.HighestMaxRows)).ToList());
            }

            return new SqlRunDto(
                _status,
                (long)(_finishedAfter ?? Guard.Elapsed).TotalMilliseconds,
                _finishedAfter is null ? Guard.Progress() : null,
                offset,
                _messages.Skip(offset).ToList(),
                _sets.Select(result => new SqlResultSetDto(result.Columns, result.Rows.Count, result.Truncated)).ToList(),
                _error,
                page);
        }
    }

    public string? ToCsv(int set)
    {
        ResultSet result;
        lock (_gate)
        {
            if (set < 0 || set >= _sets.Count) return null;
            result = _sets[set];
        }

        return SqlValues.ToCsv(result.Columns, result.Rows);
    }
}
