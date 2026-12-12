namespace Dyno.Api.Tools.EarlyBound;

public sealed record EarlyBoundTableSummary(
    string LogicalName,
    string SchemaName,
    string DisplayName,
    bool IsCustom);

public sealed record EarlyBoundTablesResponse(IReadOnlyList<EarlyBoundTableSummary> Tables);

public sealed record EarlyBoundGenerateRequest(string? Namespace, IReadOnlyList<string>? Tables);

/// <param name="MissingTables">Requested tables that this environment does not have.</param>
public sealed record EarlyBoundGenerateResponse(
    string FileName,
    string Code,
    int TableCount,
    IReadOnlyList<string> MissingTables);

public sealed record EarlyBoundTable(
    string LogicalName,
    string SchemaName,
    string DisplayName,
    IReadOnlyList<EarlyBoundColumn> Columns);

/// <param name="Options">Choice values, for choice, status, and multi-select choice columns.</param>
public sealed record EarlyBoundColumn(
    string LogicalName,
    string SchemaName,
    string DisplayName,
    IReadOnlyList<EarlyBoundOption>? Options = null);

public sealed record EarlyBoundOption(int Value, string Label);
