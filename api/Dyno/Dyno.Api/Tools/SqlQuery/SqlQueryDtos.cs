namespace Dyno.Api.Tools.SqlQuery;

public sealed record StartQueryBody(string? Sql, int? MaxRows, bool AllowChanges = false);
public sealed record ConfirmChangeBody(Guid ConfirmationId, bool Allow);
public sealed record SqlTextBody(string? Sql);
public sealed record FetchXmlTextBody(string? FetchXml);
public sealed record CompleteBody(string? Sql, int Position, bool AllowChanges = false);

public static class SqlRunStatus
{
    public const string Running = "running";
    public const string Cancelling = "cancelling";
    public const string Completed = "completed";
    public const string Cancelled = "cancelled";
    public const string Failed = "failed";
}

/// <summary>What kind of problem ended a query, so the tool can say what to do about it.</summary>
public static class SqlProblemCode
{
    /// <summary>The SQL is wrong, or Dataverse refused the query.</summary>
    public const string Sql = "sql";
    /// <summary>The SQL changes data, and changes are off for this query. <see cref="SqlProblemDto.Statement"/> names it.</summary>
    public const string ChangesOff = "changesOff";
    /// <summary>The SQL does something the tool never does. <see cref="SqlProblemDto.Statement"/> names it.</summary>
    public const string NotAllowed = "notAllowed";
    /// <summary>The query reached one of Dyno's limits.</summary>
    public const string Limit = "limit";
    /// <summary>The network, the server or the sign-in failed. Trying again can work.</summary>
    public const string Connection = "connection";
}

public sealed record SqlProblemDto(string Code, string Message, int? Line = null, string? Statement = null);

/// <summary>
/// The one question of a run: whether it may change data. It names the first change with its exact rows. The rows of the
/// others are not known yet, because they can depend on the first.
/// </summary>
/// <param name="Line">Null when more than one statement of the script does the same to the same table.</param>
/// <param name="Others">The other statements of the script that change data. The answer is for them too.</param>
/// <param name="CanRepeat">Whether the statements may run more than once, because the script has a loop.</param>
public sealed record SqlConfirmationDto(
    Guid Id, string Operation, string Table, string? DisplayName, int Rows, int? Line, string EnvironmentUrl, IReadOnlyList<SqlOtherChangeDto> Others, bool CanRepeat);

/// <summary>How many more statements of the script do this to this table.</summary>
public sealed record SqlOtherChangeDto(string Operation, string Table, int Statements);

/// <summary>
/// What became of the rows of the statement that runs now, or of all statements that have ended and did the same to the
/// same table.
/// </summary>
/// <param name="Missing">Records that were gone before their turn.</param>
/// <param name="Unknown">Rows that were sent and never answered.</param>
public sealed record SqlChangeDto(string Operation, string Table, string? DisplayName, int Rows, int Changed, int Missing, int Unknown, bool Ended);

public sealed record SqlProgressDto(string? Table, int Records, int? WaitSeconds);

public static class SqlMessageKind
{
    public const string Info = "info";
    public const string Warning = "warning";
    public const string Error = "error";
}

public sealed record SqlMessageDto(string Kind, string Text, int? Line = null);

/// <param name="Type">T-SQL type name. "entityreference" for primary keys and lookups.</param>
public sealed record SqlColumnDto(string Name, string Type);

public sealed record SqlResultSetDto(IReadOnlyList<SqlColumnDto> Columns, int RowCount, bool Truncated);

/// <summary>A cell that identifies a record. Every other cell is a string, or null for NULL.</summary>
public sealed record SqlRecordCellDto(string Id, string? Table);

public sealed record SqlRowsDto(int Set, int After, IReadOnlyList<object?[]> Rows);

public sealed record SqlRunDto(
    string Status,
    long ElapsedMs,
    SqlProgressDto? Progress,
    int MessageOffset,
    IReadOnlyList<SqlMessageDto> Messages,
    IReadOnlyList<SqlResultSetDto> ResultSets,
    SqlProblemDto? Error,
    SqlRowsDto? Page,
    SqlConfirmationDto? Confirmation,
    IReadOnlyList<SqlChangeDto> Changes);

public sealed record SqlFetchXmlDto(string Table, string FetchXml);

/// <param name="Complete">False when the FetchXML covers only part of the query.</param>
public sealed record SqlToFetchXmlDto(IReadOnlyList<SqlFetchXmlDto> Queries, bool Complete);

public sealed record FetchXmlToSqlDto(string Sql, IReadOnlyList<string> Warnings);

/// <param name="Kind">"Table", "Column", "Join" or "Function".</param>
public sealed record SqlSuggestionDto(string Text, string Label, string? Detail, string Kind);

/// <param name="ReplaceLength">How many characters before the cursor an accepted suggestion replaces.</param>
public sealed record SqlSuggestionsDto(IReadOnlyList<SqlSuggestionDto> Items, int ReplaceLength);

/// <param name="Sql">The name as it goes into a query, such as "bin.account".</param>
public sealed record SqlExplorerTableDto(string Name, string? DisplayName, string Sql);

public sealed record SqlExplorerColumnDto(string Name, string? DisplayName, string? Type, string Sql);

public sealed record SqlExplorerFunctionDto(string Name, string? Description, IReadOnlyList<string> Parameters, string Sql);

/// <param name="RecycleBin">Tables that keep deleted records. Empty when the environment has none, or no recycle bin.</param>
public sealed record SqlExplorerDto(
    IReadOnlyList<SqlExplorerTableDto> Tables,
    IReadOnlyList<SqlExplorerTableDto> RecycleBin,
    IReadOnlyList<SqlExplorerTableDto> Metadata,
    IReadOnlyList<SqlExplorerFunctionDto> Functions);
