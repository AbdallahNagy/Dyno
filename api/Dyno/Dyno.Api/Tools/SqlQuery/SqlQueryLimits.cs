namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// What one query may use. The engine sorts, joins and groups in memory, so a row limit on the result alone does
/// not stop a query from reading a whole table or filling the sidecar's memory.
/// </summary>
public sealed record SqlQueryLimits
{
    public const int DefaultMaxRows = 5_000;
    public const int HighestMaxRows = 10_000;

    public static SqlQueryLimits Default { get; } = new();

    /// <summary>Records read from Dataverse.</summary>
    public int RecordsRead { get; init; } = 100_000;
    public int Requests { get; init; } = 500;
    public TimeSpan RunTime { get; init; } = TimeSpan.FromMinutes(5);
    /// <summary>A loop can return any number of result sets.</summary>
    public int ResultSets { get; init; } = 100;
    public int Messages { get; init; } = 1_000;
    /// <summary>Characters kept over all result sets.</summary>
    public long KeptCharacters { get; init; } = 100_000_000;
    /// <summary>Managed memory of the whole sidecar, which other tools share.</summary>
    public long MemoryBytes { get; init; } = 2L * 1024 * 1024 * 1024;
    /// <summary>How often a request that hit a service protection limit is sent again.</summary>
    public int ThrottleRetries { get; init; } = 10;
    /// <summary>How long a request that failed sign-in waits for the app to send a newer token.</summary>
    public TimeSpan TokenWait { get; init; } = TimeSpan.FromSeconds(10);
}
