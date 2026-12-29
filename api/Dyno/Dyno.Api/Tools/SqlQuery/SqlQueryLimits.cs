namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// What one query may use. The engine sorts, joins and groups in memory, so a row limit on the result alone does
/// not stop a query from reading a whole table or filling the sidecar's memory.
/// </summary>
public sealed record SqlQueryLimits
{
    public const int DefaultMaxRows = 1_000;
    public const int HighestMaxRows = 100_000;

    public static SqlQueryLimits Default { get; } = new();

    /// <summary>
    /// Records read from Dataverse. One page of 5,000 more than the highest row limit, because only the next page shows
    /// that a table has more rows than that.
    /// </summary>
    public int RecordsRead { get; init; } = HighestMaxRows + 5_000;
    public int Requests { get; init; } = 500;
    public TimeSpan RunTime { get; init; } = TimeSpan.FromMinutes(5);
    /// <summary>A loop can return any number of result sets.</summary>
    public int ResultSets { get; init; } = 100;
    public int Messages { get; init; } = 1_000;
    /// <summary>Characters kept of one message, and of all messages of a run together.</summary>
    public int MessageCharacters { get; init; } = 10_000;
    public int AllMessageCharacters { get; init; } = 1_000_000;
    /// <summary>Memory the results of one run may take. See <see cref="SqlValues.BytesOf"/>.</summary>
    public long KeptBytes { get; init; } = 200_000_000;
    /// <summary>Memory all finished runs may take together before the ones not read for longest are dropped.</summary>
    public long FinishedBytes { get; init; } = 400_000_000;
    /// <summary>Managed memory of the whole sidecar, which other tools share.</summary>
    public long MemoryBytes { get; init; } = 2L * 1024 * 1024 * 1024;
    /// <summary>How often a request that hit a service protection limit is sent again.</summary>
    public int ThrottleRetries { get; init; } = 10;
    /// <summary>How long a request that failed sign-in waits for the app to send a newer token.</summary>
    public TimeSpan TokenWait { get; init; } = TimeSpan.FromSeconds(10);
    /// <summary>How long the engine gets to end after a stop. Then the run ends without it.</summary>
    public TimeSpan StopWait { get; init; } = TimeSpan.FromSeconds(3);
    /// <summary>Rows one statement may change. Each is a request of its own, so more would take the better part of an hour.</summary>
    public int ChangedRows { get; init; } = 10_000;
    /// <summary>How long a question whether a statement may change data stays open.</summary>
    public TimeSpan AnswerWait { get; init; } = TimeSpan.FromMinutes(10);
    /// <summary>How long a stop waits for the row that was already sent, so that the run can say what became of it.</summary>
    public TimeSpan WriteWait { get; init; } = TimeSpan.FromSeconds(30);
}
