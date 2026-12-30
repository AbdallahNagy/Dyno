namespace Dyno.Api.Tools.SqlQuery;

/// <summary>One query: what it returned so far, and how it ended. Read by polls while the engine's thread adds to it.</summary>
public sealed class SqlQueryRun
{
    private sealed record ResultSet(IReadOnlyList<SqlColumnDto> Columns, IReadOnlyList<object?[]> Rows, bool Truncated);

    private readonly object _gate = new();
    private readonly List<ResultSet> _sets = [];
    private readonly List<SqlMessageDto> _messages = [];
    private long _keptBytes;
    private int _messageCharacters;
    private SqlProblemDto? _error;
    private string _status = SqlRunStatus.Running;
    private TimeSpan? _finishedAfter;
    private bool _messagesFull;

    /// <param name="changes">The statements the user may be asked to allow. None for a run that only reads.</param>
    public SqlQueryRun(string owner, string sql, int maxRows, SqlQueryLimits limits, TimeProvider clock, IReadOnlyList<SqlPlannedChange>? changes = null, string environmentUrl = "")
    {
        Owner = owner;
        Sql = sql;
        MaxRows = maxRows;
        Guard = new SqlRunGuard(limits, clock);
        Guard.Warning += text => AddMessage(SqlMessageKind.Warning, text);
        if (changes is { Count: > 0 }) Guard.Allow(changes, environmentUrl).Report += AddMessage;
    }

    public Guid Id { get; } = Guid.NewGuid();
    /// <summary>The environment and user the run belongs to. See <see cref="SqlAccessToken.KeyFor"/>.</summary>
    public string Owner { get; }
    public string Sql { get; }
    public int MaxRows { get; }
    public SqlRunGuard Guard { get; }

    /// <summary>Raised once, when the run has ended and its results no longer change.</summary>
    public event Action? Finished;

    /// <summary>About how much memory the results and messages take.</summary>
    public long KeptBytes
    {
        get
        {
            lock (_gate) return _keptBytes + 2L * _messageCharacters;
        }
    }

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

    /// <summary>Whether another result set may be kept. When not, the run stops.</summary>
    public bool HasRoomForSet()
    {
        lock (_gate)
        {
            if (_sets.Count < Guard.Limits.ResultSets) return true;
        }

        Guard.TryStop(SqlStopKind.Limit, $"This query returned more than {Guard.Limits.ResultSets} result sets. Dyno stopped it. Check the script for a loop that runs too often.");
        return false;
    }

    /// <summary>
    /// Keeps a finished result set. Call only for a set the engine completed or the row limit ended: a cancelled
    /// total comes back as an ordinary, wrong row.
    /// </summary>
    public void AddResultSet(IReadOnlyList<SqlColumnDto> columns, IReadOnlyList<object?[]> rows, bool truncated, long bytes)
    {
        lock (_gate)
        {
            // The run can end before the engine does. What comes later is not part of it.
            if (_finishedAfter is not null) return;
            _sets.Add(new ResultSet(columns, rows, truncated));
            _keptBytes += bytes;
        }

        var count = $"{rows.Count:N0} {(rows.Count == 1 ? "row" : "rows")}";
        AddMessage(SqlMessageKind.Info, truncated ? $"Stopped at {count}." : count);
    }

    /// <summary>Whether results of this size can be kept besides the ones before.</summary>
    public bool HasRoomFor(long bytes)
    {
        lock (_gate) return _keptBytes + bytes <= Guard.Limits.KeptBytes;
    }

    public void AddMessage(string kind, string text)
    {
        var limits = Guard.Limits;
        text = Cut(text);
        lock (_gate)
        {
            if (_messagesFull || _finishedAfter is not null) return;
            if (_messages.Count >= limits.Messages || _messageCharacters + text.Length > limits.AllMessageCharacters)
            {
                _messagesFull = true;
                _messages.Add(new SqlMessageDto(SqlMessageKind.Warning, "Later messages are not shown."));
                return;
            }
            _messages.Add(new SqlMessageDto(kind, text));
            _messageCharacters += text.Length;
        }
    }

    /// <summary>Ends the run. The guard's reason wins over <paramref name="problem"/>, which is only how the engine saw it.</summary>
    public void Finish(SqlProblemDto? problem)
    {
        // Its counts are part of the result, also when the engine did not get to report them.
        Guard.Changes?.Close();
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
            if (_error is not null) _error = _error with { Message = Cut(_error.Message) };
            // The error is the last message even when the list is full.
            if (_error is not null) _messages.Add(new SqlMessageDto(SqlMessageKind.Error, _error.Message, _error.Line));
            _status = reason?.Kind == SqlStopKind.Cancelled ? SqlRunStatus.Cancelled
                : _error is not null ? SqlRunStatus.Failed
                : SqlRunStatus.Completed;
            _finishedAfter = Guard.Elapsed;
        }

        Finished?.Invoke();
    }

    /// <summary>PRINT and THROW can carry text of any length.</summary>
    private string Cut(string text)
    {
        var most = Guard.Limits.MessageCharacters;
        if (text.Length <= most) return text;
        // Half of a character that takes two cannot be shown.
        return $"{text[..(char.IsHighSurrogate(text[most - 1]) ? most - 1 : most)]}… (cut at {most:N0} characters)";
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
                page,
                _finishedAfter is null ? Guard.Changes?.Confirmation : null,
                Guard.Changes?.ToDto() ?? []);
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
