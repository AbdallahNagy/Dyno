using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>What became of one row that was sent to Dataverse.</summary>
public enum SqlRowOutcome
{
    Changed,
    /// <summary>The record was already gone. The engine goes on with the next one.</summary>
    Missing,
    /// <summary>Dataverse refused the row and changed nothing. The statement ends here.</summary>
    Refused,
    /// <summary>Dataverse did not take the request, so the same row can be sent again.</summary>
    NotTaken,
    /// <summary>Not taken either, because another request was changing the same data.</summary>
    Collided,
    /// <summary>The connection failed before the answer. The row may or may not have been changed.</summary>
    Unknown,
}

/// <summary>
/// The changes one run may make. The user is asked once, before the first row is sent, and the answer is for the whole
/// run. Dataverse still opens for one statement at a time: for its table, its operation and the rows it covers, and only
/// when the script names it. It also counts what became of each row, because the engine's own counts leave out rows whose
/// answer never came.
/// </summary>
public sealed class SqlChanges(IReadOnlyList<SqlPlannedChange> planned, string environmentUrl, SqlRunGuard guard, TimeProvider clock)
{
    private sealed class Change(string operation, string table, string? displayName, int? line, int rows)
    {
        public string Operation => operation;
        public string Table => table;
        public string? DisplayName => displayName;
        public int? Line => line;
        public int Rows => rows;
        public int Changed;
        public int Missing;
        public int Unknown;
        public bool Refused;
        public bool Ended;
        public int Settled => Changed + Missing + Unknown + (Refused ? 1 : 0);
        public string Name => displayName is null ? table : $"{displayName} ({table})";

        /// <summary>Adds a statement that did the same to the same table.</summary>
        public void Add(Change other)
        {
            rows += other.Rows;
            Changed += other.Changed;
            Missing += other.Missing;
            Unknown += other.Unknown;
        }
    }

    private const int MostCollisions = 5;

    private readonly object _gate = new();
    private readonly List<Change> _changes = [];
    private Change? _open;
    private bool _allowed;
    private bool _inFlight;
    private int _collisions;
    private bool _ownCount;
    private (Guid Id, Change Change)? _asking;
    private bool? _answer;

    /// <summary>Raised with the exact counts when a statement has ended.</summary>
    public event Action<string, string>? Report;

    /// <summary>Whether a row was sent whose answer is still to come.</summary>
    public bool IsInFlight
    {
        get
        {
            lock (_gate) return _inFlight;
        }
    }

    /// <summary>Whether the engine's count of the last statement only repeats, less exactly, what <see cref="Report"/> says.</summary>
    public bool ReportsCount
    {
        get
        {
            lock (_gate) return _ownCount;
        }
    }

    /// <summary>
    /// Opens Dataverse for a statement. The first one that has rows waits until the user has allowed or refused the
    /// changes of the script. Everything but a clear yes ends the whole script.
    /// </summary>
    public bool Ask(string operation, string table, string? displayName, int rows)
    {
        Close();
        var named = planned.Where(change => change.Operation == operation && Same(change.Table, table)).ToList();
        if (named.Count == 0)
            return Stop(SqlStopKind.Blocked, $"The query would run {operation} on {table}, but no statement names that table. Dyno stopped it. Nothing in {table} was changed.");
        if (SqlChangeRules.Refuse(operation, table) is { } advice)
            return Stop(SqlStopKind.Blocked, $"SQL Query does not run {operation} on {table}. Nothing in it was changed. {advice}");
        if (rows > guard.Limits.ChangedRows)
        {
            return Stop(SqlStopKind.Limit,
                $"This {operation} covers {rows:N0} rows. SQL Query changes at most {guard.Limits.ChangedRows:N0} rows per statement, so Dyno stopped it before it changed any. Narrow it with a WHERE clause, or use Bulk Data Updater.");
        }

        var change = new Change(operation, table, displayName, named is [var only] ? only.Line : null, rows);
        // No rows, no question.
        if (rows > 0 && !_allowed && !WaitForAnswer(change)) return false;
        lock (_gate)
        {
            _allowed |= rows > 0;
            _open = change;
            _ownCount = true;
            _collisions = 0;
            if (rows > 0) _changes.Add(change);
        }

        guard.PauseLimits(true);
        return true;
    }

    /// <summary>Stops the run instead of asking.</summary>
    public bool Refuse(string operation, string table)
    {
        Close();
        return Stop(SqlStopKind.Blocked, $"SQL Query does not run {operation} on {table}, because its rows are links between other records. Nothing in it was changed.");
    }

    /// <summary>Temporary tables live in this process, so nobody needs to be asked.</summary>
    public void SkipTemporary() => Close();

    /// <summary>The user's answer. False when that question is no longer open.</summary>
    public bool Answer(Guid id, bool allow)
    {
        lock (_gate)
        {
            if (_asking?.Id != id || _answer is not null || guard.IsStopped) return false;
            _answer = allow;
            Monitor.PulseAll(_gate);
            return true;
        }
    }

    /// <summary>Takes the next row, or says why it may not be sent. When it may, <see cref="End"/> must follow.</summary>
    public string? Begin(OrganizationRequest request)
    {
        lock (_gate)
        {
            if (_open is not { } change) return "The query tried to change data that nobody allowed, so Dyno stopped it.";
            if (SqlMessagePolicy.RefuseChange(request, change.Operation, change.Table) is { } refusal) return refusal;
            if (change.Settled >= change.Rows) return "The query tried to change more rows than the statement covers, so Dyno stopped it.";
            // A stop that comes after this line finds the row in flight and waits for it.
            if (guard.Reason is { } reason) return reason.Message;
            _inFlight = true;
            return null;
        }
    }

    public void End(SqlRowOutcome outcome)
    {
        var tooOften = false;
        lock (_gate)
        {
            // The run has given up on this row and reported it as unknown.
            if (!_inFlight || _open is not { } change) return;
            _inFlight = false;
            Monitor.PulseAll(_gate);
            switch (outcome)
            {
                case SqlRowOutcome.Changed:
                    change.Changed++;
                    break;
                case SqlRowOutcome.Missing:
                    change.Missing++;
                    break;
                case SqlRowOutcome.Refused:
                    change.Refused = true;
                    break;
                case SqlRowOutcome.Unknown:
                    change.Unknown++;
                    break;
                case SqlRowOutcome.Collided:
                    tooOften = ++_collisions > MostCollisions;
                    break;
            }

            if (outcome is not (SqlRowOutcome.NotTaken or SqlRowOutcome.Collided)) _collisions = 0;
        }

        if (tooOften) guard.TryStop(SqlStopKind.Limit, "Dataverse could not change a row, because other requests kept changing the same data. Dyno stopped the query. Try again later.");
        if (outcome == SqlRowOutcome.Refused) Close();
    }

    /// <summary>Gives the row in flight time to end after a stop, so that the counts are exact.</summary>
    public void WaitForRow()
    {
        var start = clock.GetTimestamp();
        lock (_gate)
        {
            while (_inFlight && clock.GetElapsedTime(start) < guard.Limits.WriteWait) Monitor.Wait(_gate, 50);
        }
    }

    /// <summary>
    /// Ends the statement that is open and reports its counts. No more rows are sent for it. A row still in
    /// flight counts as unknown.
    /// </summary>
    public void Close()
    {
        Change? ended;
        var (kind, text) = ("", "");
        lock (_gate)
        {
            ended = _open;
            _open = null;
            if (_inFlight && ended is not null) ended.Unknown++;
            _inFlight = false;
            // Kept after a failure, whose count the engine reports next.
            if (ended is null) _ownCount = false;
            else
            {
                ended.Ended = true;
                (kind, text) = Describe(ended);
                // A script can hold thousands of statements, and every poll carries this list.
                if (_changes.Find(change => change != ended && change.Operation == ended.Operation && change.Table == ended.Table) is { } before)
                {
                    before.Add(ended);
                    _changes.Remove(ended);
                }
            }
        }

        if (ended is null) return;
        guard.PauseLimits(false);
        Report?.Invoke(kind, text);
    }

    public SqlConfirmationDto? Confirmation
    {
        get
        {
            lock (_gate)
            {
                return _asking is (var id, var change) && _answer is null && !guard.IsStopped
                    ? new SqlConfirmationDto(id, change.Operation, change.Table, change.DisplayName, change.Rows, change.Line, environmentUrl, OthersThan(change), planned.Any(other => other.CanRepeat))
                    : null;
            }
        }
    }

    private List<SqlOtherChangeDto> OthersThan(Change change) =>
        [.. planned
            .GroupBy(other => (other.Operation, Table: other.Table.ToLowerInvariant()))
            .Select(group => new SqlOtherChangeDto(group.Key.Operation, group.Key.Table, group.Count() - (group.Key.Operation == change.Operation && Same(group.Key.Table, change.Table) ? 1 : 0)))
            .Where(other => other.Statements > 0)];

    /// <summary>Ends a statement that ran to its end. True when <see cref="Report"/> gave its count.</summary>
    public bool Complete()
    {
        var reported = ReportsCount;
        Close();
        lock (_gate) _ownCount = false;
        return reported;
    }

    public IReadOnlyList<SqlChangeDto> ToDto()
    {
        lock (_gate)
        {
            return [.. _changes.Select(change => new SqlChangeDto(change.Operation, change.Table, change.DisplayName, change.Rows, change.Changed, change.Missing, change.Unknown, change.Ended))];
        }
    }

    private bool WaitForAnswer(Change change)
    {
        var start = clock.GetTimestamp();
        bool? answer;
        guard.PauseClock(true);
        try
        {
            lock (_gate)
            {
                _asking = (Guid.NewGuid(), change);
                _answer = null;
                while (_answer is null && !guard.IsStopped && clock.GetElapsedTime(start) < guard.Limits.AnswerWait) Monitor.Wait(_gate, 50);
                answer = _answer;
                _asking = null;
                _answer = null;
            }
        }
        finally
        {
            guard.PauseClock(false);
        }

        if (guard.IsStopped) return false;
        return answer switch
        {
            true => true,
            false => Stop(SqlStopKind.Cancelled, "Refused.", $"You did not allow {change.Operation} on {change.Name}. Dyno stopped the query before it changed anything."),
            _ => Stop(SqlStopKind.Limit, $"Nobody answered for {guard.Limits.AnswerWait.TotalMinutes:0.#} minutes whether {change.Operation} on {change.Name} may run. Dyno stopped the query before it changed anything."),
        };
    }

    private bool Stop(SqlStopKind kind, string reason, string? report = null)
    {
        if (guard.TryStop(kind, reason) && report is not null) Report?.Invoke(SqlMessageKind.Info, report);
        return false;
    }

    private static (string Kind, string Text) Describe(Change change)
    {
        var (verb, done, place) = change.Operation switch
        {
            SqlChangeRules.Insert => ("Inserted", "inserted", "into"),
            SqlChangeRules.Update => ("Updated", "updated", "in"),
            _ => ("Deleted", "deleted", "from"),
        };
        var rows = change.Rows == 1 ? "row" : "rows";
        var left = change.Rows - change.Changed - change.Missing - change.Unknown;
        var whole = change.Changed == change.Rows;
        var text = whole
            ? $"{verb} {change.Changed:N0} {rows} {place} {change.Name}."
            : $"{verb} {change.Changed:N0} of {change.Rows:N0} {rows} {place} {change.Name}.";
        if (left > 0) text += $" {left:N0} {(left == 1 ? "was" : "were")} not {done}.";
        if (change.Missing > 0) text += $" {change.Missing:N0} no longer existed.";
        if (change.Unknown > 0) text += $" For {change.Unknown:N0} Dataverse did not answer, so it may or may not be {done}.";
        return (whole ? SqlMessageKind.Info : SqlMessageKind.Warning, text);
    }

    private static bool Same(string left, string right) => left.Equals(right, StringComparison.OrdinalIgnoreCase);
}
