using System.Text.Json;
using Microsoft.Xrm.Sdk.Metadata;

namespace Dyno.Api.Tools.BulkDataUpdater;

public sealed class StateDto
{
    public int Value { get; init; }
    public string Label { get; init; } = "";
    /// <summary>True when the state needs a dedicated message this tool does not send.</summary>
    public bool Blocked { get; init; }
    public List<OptionDto> Reasons { get; init; } = [];
}

public sealed class CapabilitiesResponse
{
    public string Entity { get; init; } = "";
    public string PrimaryIdAttribute { get; init; } = "";
    public string? PrimaryNameAttribute { get; init; }
    /// <summary>The table has an UpdateMultiple message filter (online only).</summary>
    public bool UpdateMultiple { get; init; }
    /// <summary>Set when the tool does not update rows of this table, with the reason.</summary>
    public string? BlockedReason { get; init; }
    public List<ColumnDto> Columns { get; init; } = [];
    public List<StateDto> States { get; init; } = [];
}

public sealed class ChangeBody
{
    public string? Column { get; init; }
    /// <summary>set, clear, copy or template.</summary>
    public string? Action { get; init; }
    public JsonElement? Value { get; init; }
    public string? SourceColumn { get; init; }
    public string? Template { get; init; }
    public bool OnlyIfChanged { get; init; }
}

public sealed class StatusBody
{
    public int? Statecode { get; init; }
    public int? Statuscode { get; init; }
}

public sealed class RunOptionsBody
{
    public int? BatchSize { get; init; }
    public int? DelaySeconds { get; init; }
    public bool UseUpdateMultiple { get; init; }
    public bool StopOnFirstError { get; init; }
}

public sealed class StartRunBody
{
    public string? Entity { get; init; }
    /// <summary>The records picked in the grid. The run touches exactly these.</summary>
    public List<string>? Ids { get; init; }
    public List<ChangeBody>? Changes { get; init; }
    public StatusBody? Status { get; init; }
    public RunOptionsBody? Options { get; init; }
}

public static class RunResults
{
    public const string Updated = "updated";
    public const string Skipped = "skipped";
    public const string Failed = "failed";
}

public sealed class RunLogEntryDto
{
    public string Id { get; init; } = "";
    /// <summary>updated, skipped or failed.</summary>
    public string Result { get; init; } = "";
    public string Message { get; init; } = "";
}

public sealed class RunDto
{
    public string Status { get; init; } = "";
    public int Total { get; init; }
    public int Processed { get; init; }
    public int Succeeded { get; init; }
    public int Skipped { get; init; }
    public int Failed { get; init; }
    public string StartedAt { get; init; } = "";
    public int? EstimatedSecondsRemaining { get; init; }
    public double? SecondsPerRecord { get; init; }
    /// <summary>Seconds left in the pause between batches, while one is running.</summary>
    public int? PauseSecondsLeft { get; init; }
    public string? Message { get; init; }
    /// <summary>Index of the first entry in <see cref="Log"/>; the renderer asks for entries after the ones it has.</summary>
    public int LogOffset { get; init; }
    public int LogCount { get; init; }
    public List<RunLogEntryDto> Log { get; init; } = [];
}

public static class ChangeActions
{
    public const string Set = "set";
    public const string Clear = "clear";
    public const string Copy = "copy";
    public const string Template = "template";
}

/// <summary>A validated column change.</summary>
public sealed class PreparedChange
{
    public required AttributeMetadata Column { get; init; }
    public required string Action { get; init; }
    /// <summary>The typed value for set (and null for clear).</summary>
    public object? Value { get; init; }
    public AttributeMetadata? Source { get; init; }
    public string? Template { get; init; }
    public bool OnlyIfChanged { get; init; }
}

/// <summary>Everything a run needs once validation has passed.</summary>
public sealed class PreparedRun
{
    public required string Entity { get; init; }
    public required string PrimaryIdAttribute { get; init; }
    public required List<Guid> Ids { get; init; }
    public List<PreparedChange> Changes { get; init; } = [];
    public (int State, int Status)? Status { get; init; }
    /// <summary>Columns to read before writing: change targets for "only if changed", copy sources, template columns.</summary>
    public List<string> ReadColumns { get; init; } = [];
    public required int BatchSize { get; init; }
    public required int DelaySeconds { get; init; }
    public bool UseUpdateMultiple { get; init; }
    public bool StopOnFirstError { get; init; }
}
