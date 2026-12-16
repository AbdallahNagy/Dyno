namespace Dyno.Api.Tools.EarlyBound;

public sealed record EarlyBoundTableSummary(
    string LogicalName,
    string SchemaName,
    string DisplayName,
    bool IsCustom);

public sealed record EarlyBoundTablesResponse(IReadOnlyList<EarlyBoundTableSummary> Tables);

public sealed record EarlyBoundFolderRequest(string? Folder);

/// <param name="Namespace">The namespace most generated files in the folder use, or null when there are none.</param>
/// <param name="Files">One entry per table that already has a generated file in the folder.</param>
public sealed record EarlyBoundFolderResponse(
    string Folder,
    string? Namespace,
    IReadOnlyList<EarlyBoundFolderFile> Files);

public sealed record EarlyBoundFolderFile(string Table, string FileName);

public sealed record EarlyBoundGenerateRequest(string? Folder, string? Namespace, IReadOnlyList<string>? Tables);

/// <param name="MissingTables">Requested tables that this environment does not have. Their files are left alone.</param>
public sealed record EarlyBoundGenerateResponse(
    string Folder,
    IReadOnlyList<EarlyBoundWrittenFile> Files,
    IReadOnlyList<string> MissingTables);

/// <param name="Status">One of <see cref="EarlyBoundFileStatus"/>.</param>
public sealed record EarlyBoundWrittenFile(string Table, string FileName, string Status);

public static class EarlyBoundFileStatus
{
    public const string Created = "created";
    public const string Updated = "updated";
    public const string Unchanged = "unchanged";
}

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
