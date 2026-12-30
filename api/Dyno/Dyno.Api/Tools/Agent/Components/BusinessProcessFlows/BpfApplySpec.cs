using System.ComponentModel;
using System.Text.Json.Serialization;
using Dyno.Api.Tools.Agent.Kernel;

namespace Dyno.Api.Tools.Agent.Components.BusinessProcessFlows;

[JsonConverter(typeof(JsonStringEnumConverter<BpfState>))]
public enum BpfState
{
    [JsonStringEnumMemberName("active")] Active,
    [JsonStringEnumMemberName("draft")] Draft,
}

/// <summary>How a branch compares its column, named as table_apply names business rule operators.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<BpfOperator>))]
public enum BpfOperator
{
    [JsonStringEnumMemberName("equals")] Equals,
    [JsonStringEnumMemberName("notEquals")] NotEquals,
    [JsonStringEnumMemberName("greaterThan")] GreaterThan,
    [JsonStringEnumMemberName("greaterOrEqual")] GreaterOrEqual,
    [JsonStringEnumMemberName("lessThan")] LessThan,
    [JsonStringEnumMemberName("lessOrEqual")] LessOrEqual,
}

[JsonConverter(typeof(JsonStringEnumConverter<BpfStageEvent>))]
public enum BpfStageEvent
{
    [JsonStringEnumMemberName("enter")] Enter,
    [JsonStringEnumMemberName("exit")] Exit,
}

[Description("A business process flow on one table: its stages in order, each with the columns users fill in, branches that pick the next stage from a choice, number or currency column, and classic workflows that run on entry or exit. Written with SDK messages, so it works online and on-premises. The stages replace the flow's stages. See the guide dyno://guides/business-process-flows.")]
public sealed class BpfApplySpec : IApplySpec
{
    [Description("Unique name of the unmanaged solution the flow, and the table that holds its progress, go into.")]
    public required string Solution { get; init; }

    [Description("The flow's name; an existing business process flow matches by name.")]
    public required string Name { get; init; }

    [Description("Logical name of the table the flow runs on. Cannot change. Business process flows are turned on for the table if they are not yet; that cannot be undone.")]
    public required string Table { get; init; }

    public string? Description { get; init; }

    [Description("The stages, in the order a record moves through them. Needed for a new flow. A stage keeps its id (and the records at it) when its name stays the same.")]
    public List<BpfStage>? Stages { get; init; }

    [Description("active or draft. Default: a new flow is active, an existing one keeps its state.")]
    public BpfState? State { get; init; }

    [Description("The flow's place among the table's business process flows, from 1. New records get the first flow the user can use. Default: unchanged; a new flow goes last.")]
    public int? Order { get; init; }
}

public sealed class BpfStage
{
    [Description("The stage name, unique in the flow.")]
    public required string Name { get; init; }

    [Description("The data steps, in order. An active flow needs at least one in every stage.")]
    public List<BpfStep>? Steps { get; init; }

    [Description("Branches, checked in order: the first that matches sends the record to its stage. All branches of a stage test one column that is a step of this stage.")]
    public List<BpfBranch>? Branches { get; init; }

    [Description("Classic workflows to run when a record enters or leaves the stage. Default: the stage's current ones; an empty list removes them.")]
    public List<BpfStageWorkflow>? Workflows { get; init; }

    [Description("The stage that comes next when no branch matches. Default: the stage after this one in the list.")]
    public string? Next { get; init; }

    [Description("true ends the flow after this stage when no branch matches, for the last stage of a branch that does not join the others.")]
    public bool? End { get; init; }
}

public sealed class BpfBranch
{
    [Description("Logical name of a choice, whole number, decimal, float or currency column that is a step of this stage.")]
    public required string Column { get; init; }

    [Description("Default equals, the only one for a choice column.")]
    public BpfOperator? Operator { get; init; }

    [Description("The number to compare with, or the option value of a choice column.")]
    public required decimal Value { get; init; }

    [Description("Name of the stage the record goes to.")]
    public required string Stage { get; init; }
}

public sealed class BpfStageWorkflow
{
    [Description("Name of an activated classic workflow on the flow's table that can run on demand.")]
    public required string Name { get; init; }

    public required BpfStageEvent On { get; init; }
}

public sealed class BpfStep
{
    [Description("Logical name of a column on the flow's table.")]
    public required string Column { get; init; }

    [Description("Text shown for the step. Default: the column's display name, or the current label.")]
    public string? Label { get; init; }

    [Description("The step must have a value before the record moves to the next stage. Default false, or the current setting.")]
    public bool? Required { get; init; }
}
