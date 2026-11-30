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

[Description("A business process flow on one table: its stages in order, each with the columns users fill in, and branches that pick the next stage from a choice column. Written with SDK messages, so it works online and on-premises. The stages replace the flow's stages. See the guide dyno://guides/business-process-flows.")]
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

    [Description("The data steps, in order. A stage may have none.")]
    public List<BpfStep>? Steps { get; init; }

    [Description("Branches, checked in order: the first whose value the choice column has sends the record to its stage. All branches of a stage test one choice column that is a step of this stage.")]
    public List<BpfBranch>? Branches { get; init; }

    [Description("The stage that comes next when no branch matches. Default: the stage after this one in the list.")]
    public string? Next { get; init; }

    [Description("true ends the flow after this stage when no branch matches, for the last stage of a branch that does not join the others.")]
    public bool? End { get; init; }
}

public sealed class BpfBranch
{
    [Description("Logical name of a choice column that is a step of this stage.")]
    public required string Column { get; init; }

    [Description("The option value that sends the record down this branch.")]
    public required int Value { get; init; }

    [Description("Name of the stage the record goes to.")]
    public required string Stage { get; init; }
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
