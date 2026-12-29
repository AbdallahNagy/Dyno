namespace Dyno.Api.Tools.ClassicWorkflows;

/// <summary>What starts a workflow by itself. A stage is before or after, and only a real-time workflow has one.</summary>
public sealed record ClassicTriggersDto(
    bool OnCreate,
    string? CreateStage,
    IReadOnlyList<string> UpdateColumns,
    string? UpdateStage,
    bool OnDelete,
    string? DeleteStage);

/// <summary>
/// A process and its settings. Mode, scope, run-as and starts are null for an action: Dataverse stores values there,
/// but they are leftovers, because an action runs when its message is called.
/// </summary>
public sealed record ClassicProcessDto(
    string Id,
    string Name,
    string Kind,
    string? Table,
    string Status,
    string? Mode,
    string? Scope,
    string? RunAs,
    bool? OnDemand,
    bool? ChildProcess,
    ClassicTriggersDto? Triggers,
    bool? EnableRollback,
    string? MessageName,
    bool IsManaged,
    string? Owner,
    string? ModifiedOn,
    string? ModifiedBy,
    string? Description);

public sealed record ClassicProcessListResponse(IReadOnlyList<ClassicProcessDto> Items, bool Truncated);

/// <summary>
/// One process, read. <c>Definition</c> is read, unreadable (then <c>Problem</c> says why) or missing. Missing means
/// Dataverse returned no definition, which is not the same as a process without steps.
/// </summary>
public sealed record ClassicProcessResponse(
    ClassicProcessDto Process,
    string Definition,
    string? Problem,
    bool MadeInDesigner,
    IReadOnlyList<ClassicArgument> Arguments,
    IReadOnlyList<ClassicStep> Steps,
    IReadOnlyList<string> Notes);

public sealed record ClassicDefinitionResponse(string? Xaml);
