using System.Text.Json.Nodes;
using System.Xml.Linq;
using Dyno.Api.Tools.Agent.Components.Processes;

namespace Dyno.Api.Tools.Agent.Components.BusinessProcessFlows;

/// <summary>
/// One stage of a business process flow, with the ids that keep records at it when the flow changes.
/// <see cref="Next"/> is the stage a record goes to when no branch matches (null ends the flow); the branches are
/// checked in order.
/// </summary>
public sealed record BpfStageModel(
    Guid Id, string Name, string? Category, IReadOnlyList<BpfStepModel> Steps, Guid? Next, IReadOnlyList<BpfBranchModel> Branches, IReadOnlyList<BpfWorkflowModel> Workflows);

/// <summary>
/// A branch: when the column compares to the value this way, the record goes to <see cref="Stage"/>. The value has no
/// trailing zeros (see <see cref="BpfXaml.Plain"/>), so equal values are written and compared the same.
/// </summary>
public sealed record BpfBranchModel(string Column, BpfOperator Operator, decimal Value, BpfValueKind Kind, Guid Stage);

/// <summary>The column types a branch can test.</summary>
public enum BpfValueKind
{
    Choice,
    Integer,
    Decimal,
    Float,
    Money,
}

/// <summary>
/// A classic workflow that runs when a record enters or leaves the stage. The name is only shown. The link says whether
/// the workflow runs in the background or in real time.
/// </summary>
public sealed record BpfWorkflowModel(Guid Id, Guid Workflow, string Name, BpfStageEvent On, bool Background);

/// <summary>
/// One data step: a column users fill in at a stage. <see cref="ControlId"/> is unique in the flow (the designer
/// adds 1, 2, … when a column appears in more than one stage) and <see cref="ClassId"/> is the control of the
/// column's type.
/// </summary>
public sealed record BpfStepModel(Guid Id, string Column, string Label, bool Required, string ControlId, string ClassId, string DisplayName);

/// <summary>What <see cref="BpfXaml.Read"/> found: the stages in order, and what bpf_apply cannot write back.</summary>
public sealed class BpfReading
{
    public string? Table { get; set; }

    public List<BpfStageModel> Stages { get; } = [];

    public List<string> Problems { get; } = [];
}

/// <summary>
/// Reads and writes the XAML and client data of a business process flow in the layout the designer saves (see
/// api/Dyno/Dyno.Api.Tests/Tools/Agent/TestFixtures/BusinessProcessFlows): one EntityComposite per stage holding one
/// StageComposite, whose StepComposites each wrap a Control on a column. A stage goes on through NextStageId, unless
/// one of its branches matches: a ConditionSequence after the steps whose ConditionBranches each compare one choice or
/// number column with one value and SetNextStage to their stage. An ActionComposite runs a classic workflow when a
/// record enters or leaves the stage. Other conditions and activities, and stages on other tables, are reported as
/// problems.
/// </summary>
public static class BpfXaml
{
    private const string Version = "Version=9.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35";
    private static readonly XNamespace Mcwb = $"clr-namespace:Microsoft.Crm.Workflow.BusinessProcessFlowActivities;assembly=Microsoft.Crm.Workflow, {Version}";
    private static readonly XNamespace Mcwc = $"clr-namespace:Microsoft.Crm.Workflow.ClientActivities;assembly=Microsoft.Crm.Workflow, {Version}";
    private static readonly XNamespace Mcwo = $"clr-namespace:Microsoft.Crm.Workflow.ObjectModel;assembly=Microsoft.Crm, {Version}";
    private const string ObjectModel = ":#Microsoft.Crm.Workflow.ObjectModel";

    /// <summary>How each operator is written: the XAML's ConditionOperator, the client data's code, the script's operator.</summary>
    private static readonly Dictionary<BpfOperator, (string Xaml, string Code, string Script)> Operators = new()
    {
        [BpfOperator.Equals] = ("Equal", "6", "==="),
        [BpfOperator.NotEquals] = ("NotEqual", "7", "!="),
        [BpfOperator.GreaterThan] = ("GreaterThan", "14", ">"),
        [BpfOperator.GreaterOrEqual] = ("GreaterEqual", "15", ">="),
        [BpfOperator.LessThan] = ("LessThan", "16", "<"),
        [BpfOperator.LessOrEqual] = ("LessEqual", "17", "<="),
    };

    /// <summary>How each column type is written: the literal's WorkflowPropertyType and .NET type, and the client data's type code.</summary>
    private static readonly Dictionary<BpfValueKind, (string Property, string Target, string Code)> Kinds = new()
    {
        [BpfValueKind.Choice] = ("OptionSetValue", "mxs:OptionSetValue", "10"),
        [BpfValueKind.Integer] = ("Integer", "x:Int32", "5"),
        [BpfValueKind.Decimal] = ("Decimal", "x:Decimal", "3"),
        [BpfValueKind.Float] = ("Float", "x:Double", "4"),
        [BpfValueKind.Money] = ("Money", "mxs:Money", "7"),
    };

    /// <summary>
    /// The trigger of a stage workflow: its event name and the pipeline stage the workflow runs in (before the record
    /// leaves a stage, after it enters one).
    /// </summary>
    private static readonly Dictionary<BpfStageEvent, (string Event, string Pipeline)> Triggers = new()
    {
        [BpfStageEvent.Enter] = ("STAGEENTER", "40"),
        [BpfStageEvent.Exit] = ("STAGEEXIT", "20"),
    };

    /// <summary>The action types of a stage workflow; custom actions and cloud flows have others.</summary>
    private const string RealtimeWorkflow = "2";
    private const string BackgroundWorkflow = "3";

    private static string ActionType(BpfWorkflowModel workflow) => workflow.Background ? BackgroundWorkflow : RealtimeWorkflow;

    /// <summary>The value without trailing zeros, so 100000 and 100000.00 are the same branch.</summary>
    internal static decimal Plain(decimal value) => value / 1.0000000000000000000000000000m;

    private static string Text(decimal value) => Plain(value).ToString(System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>
    /// The stages of a flow. Elements are matched by local name and activity class, so XAML saved by older versions
    /// (Version=7.0.0.0 namespaces) reads the same.
    /// </summary>
    public static BpfReading Read(string xaml)
    {
        var reading = new BpfReading();
        XElement root;
        try
        {
            root = XElement.Parse(xaml);
        }
        catch (System.Xml.XmlException e)
        {
            reading.Problems.Add($"The XAML could not be read: {e.Message}");
            return reading;
        }

        var workflow = root.Elements().FirstOrDefault(e => e.Name.LocalName == "Workflow");
        if (workflow is null)
        {
            reading.Problems.Add("The XAML has no workflow body.");
            return reading;
        }

        foreach (var element in workflow.Elements())
        {
            switch (Activity(element))
            {
                case "StageRelationshipCollectionComposite":
                    if (Activities(element).Any()) reading.Problems.Add("It links stages through relationships, which bpf_apply cannot write yet.");
                    break;
                case "EntityComposite":
                    ReadEntity(element, reading);
                    break;
                default:
                    reading.Problems.Add($"It has a {Activity(element) ?? element.Name.LocalName} at the top level, which bpf_apply cannot write.");
                    break;
            }
        }

        if (reading.Stages.Count == 0) reading.Problems.Add("It has no stages.");
        var ids = reading.Stages.Select(s => s.Id).ToHashSet();
        foreach (var stage in reading.Stages)
        {
            if ((stage.Next is { } next && !ids.Contains(next)) || stage.Branches.Any(b => !ids.Contains(b.Stage)))
                reading.Problems.Add($"Stage {stage.Name} goes on to a stage that is not in the flow.");
        }

        return reading;
    }

    private static void ReadEntity(XElement entity, BpfReading reading)
    {
        var table = (string?)entity.Attribute("DisplayName") is { } display && display.IndexOf(':') is var colon and >= 0
            ? display[(colon + 1)..].Trim()
            : null;
        reading.Table ??= table;
        if (table is not null && !string.Equals(table, reading.Table, StringComparison.OrdinalIgnoreCase)
            && !reading.Problems.Any(p => p.Contains("more than one table", StringComparison.Ordinal)))
            reading.Problems.Add("Its stages are on more than one table, which bpf_apply cannot write yet.");

        var stages = Activities(entity).ToList();
        foreach (var stage in stages)
        {
            if (Activity(stage) != "StageComposite")
            {
                reading.Problems.Add($"A table step holds a {Activity(stage) ?? stage.Name.LocalName}, which bpf_apply cannot write.");
                continue;
            }

            var id = Guid.TryParse(Property(stage, "StageId"), out var stageId) ? stageId : Guid.Empty;
            var name = Labels(stage).FirstOrDefault() ?? DisplayName(stage) ?? "";
            var steps = new List<BpfStepModel>();
            var branches = new List<BpfBranchModel>();
            var workflows = new List<BpfWorkflowModel>();
            foreach (var child in Activities(stage))
            {
                switch (Activity(child))
                {
                    case "StepComposite":
                        if (ReadStep(child, name, reading) is { } step) steps.Add(step);
                        break;
                    case "ConditionSequence":
                        if (branches.Count > 0) reading.Problems.Add($"Stage {name} has more than one condition, which bpf_apply cannot write yet.");
                        else branches.AddRange(ReadBranches(child, name, reading));
                        break;
                    case "ActionComposite":
                        if (ReadWorkflow(child, id) is { } workflow) workflows.Add(workflow);
                        else reading.Problems.Add($"Stage {name} has an action other than a classic workflow that runs when a record enters or leaves the stage, which bpf_apply cannot write yet.");
                        break;
                    default:
                        reading.Problems.Add($"Stage {name} has a {Activity(child) ?? child.Name.LocalName}, which bpf_apply cannot write yet.");
                        break;
                }
            }

            if (branches.Select(b => b.Column).Distinct().Count() > 1)
                reading.Problems.Add($"Stage {name} branches on more than one column, which bpf_apply cannot write yet.");
            reading.Stages.Add(new BpfStageModel(id, name, Property(stage, "StageCategory"), steps,
                Guid.TryParse(Property(stage, "NextStageId"), out var next) ? next : null, branches, workflows));
        }
    }

    /// <summary>
    /// The classic workflow an ActionComposite runs when its one trigger is the entry or exit of this stage; null for
    /// anything else, such as a custom action or a workflow that runs when the whole process finishes.
    /// </summary>
    private static BpfWorkflowModel? ReadWorkflow(XElement action, Guid stage)
    {
        var type = Property(action, "ActionType");
        if (type is not (RealtimeWorkflow or BackgroundWorkflow) || Activities(action).Any()) return null;
        if (!Guid.TryParse(Property(action, "ProcessId"), out var workflow)) return null;
        if (Keyed(action, "ActionControl") is { Name.LocalName: not "Null" }) return null;
        if (Keyed(action, "TriggerEvents")?.Elements().ToList() is not [{ Name.LocalName: "ProcessTriggerData" } trigger]) return null;
        if (!Guid.TryParse((string?)trigger.Attribute("FilterId"), out var filter) || filter != stage) return null;
        var matches = Triggers.Where(t => t.Value.Event == (string?)trigger.Attribute("Event")).Select(t => t.Key).ToList();
        if (matches.Count == 0) return null;
        var id = Guid.TryParse(Property(action, "ActionId"), out var actionId) ? actionId : Guid.Empty;
        return new BpfWorkflowModel(id, workflow, Property(action, "UniqueName") ?? "", matches[0], type == BackgroundWorkflow);
    }

    private static readonly System.Text.RegularExpressions.Regex Literal =
        new(@"^\[New Object\(\) \{ Microsoft\.Xrm\.Sdk\.Workflow\.WorkflowPropertyType\.(\w+), ""([^""]*)""(?:, ""(\w+)"")? \}\]$");

    /// <summary>The number of a typed literal and its type; null for text, dates and anything else a branch cannot test.</summary>
    private static (BpfValueKind Kind, decimal Value)? ReadLiteral(string? parameters)
    {
        if (Literal.Match(parameters ?? "") is not { Success: true } match) return null;
        var kinds = Kinds.Where(k => k.Value.Property == match.Groups[1].Value).Select(k => k.Key).ToList();
        if (kinds.Count == 0) return null;
        // A status reason is an option value too, but of type Status.
        if (kinds[0] == BpfValueKind.Choice && match.Groups[3].Value != "Picklist") return null;
        const System.Globalization.NumberStyles style = System.Globalization.NumberStyles.AllowLeadingSign | System.Globalization.NumberStyles.AllowDecimalPoint;
        if (!decimal.TryParse(match.Groups[2].Value, style, System.Globalization.CultureInfo.InvariantCulture, out var value)) return null;
        return (kinds[0], Plain(value));
    }

    /// <summary>
    /// The branches of a stage's ConditionSequence, as the designer writes them: for each branch a GetEntityProperty of
    /// a column, an EvaluateExpression making a typed value, an EvaluateCondition comparing the two, and a
    /// ConditionBranch whose Then holds one SetNextStage and whose Else is empty. Anything else is a problem.
    /// </summary>
    private static List<BpfBranchModel> ReadBranches(XElement sequence, string stage, BpfReading reading)
    {
        var branches = new List<BpfBranchModel>();
        string? column = null;
        (BpfValueKind Kind, decimal Value)? value = null;
        BpfOperator? comparison = null;
        var unsupported = false;
        foreach (var activity in Activities(sequence))
        {
            var kind = activity.Name.LocalName == "GetEntityProperty" ? "GetEntityProperty" : Activity(activity);
            switch (kind)
            {
                case "GetEntityProperty" when column is null:
                    column = ((string?)activity.Attribute("Attribute"))?.ToLowerInvariant();
                    break;
                case "EvaluateExpression" when column is not null && value is null
                    && Argument(activity, "ExpressionOperator") == "CreateCrmType"
                    && ReadLiteral(Argument(activity, "Parameters")) is { } literal:
                    value = literal;
                    break;
                case "EvaluateCondition" when value is { } compared && comparison is null
                    && ReadOperator(Argument(activity, "ConditionOperator")) is { } found
                    && (found == BpfOperator.Equals || compared.Kind != BpfValueKind.Choice):
                    comparison = found;
                    break;
                case "ConditionBranch" when comparison is { } by && value is { } tested && BranchTarget(activity) is { } target:
                    branches.Add(new BpfBranchModel(column!, by, tested.Value, tested.Kind, target));
                    (column, value, comparison) = (null, null, null);
                    break;
                default:
                    unsupported = true;
                    break;
            }
        }

        if (unsupported || column is not null)
        {
            reading.Problems.Add($"Stage {stage} has a condition other than a choice column equal to one value or a number column compared with one, which bpf_apply cannot write yet.");
            return [];
        }

        return branches;
    }

    private static BpfOperator? ReadOperator(string? name)
    {
        foreach (var (key, written) in Operators)
        {
            if (written.Xaml == name) return key;
        }

        return null;
    }

    /// <summary>The stage a ConditionBranch sends records to, when its Then is one SetNextStage and it has no Else.</summary>
    private static Guid? BranchTarget(XElement branch)
    {
        if (Keyed(branch, "Else") is not { Name.LocalName: "Null" }) return null;
        var then = Keyed(branch, "Then");
        var sets = then?.Descendants().Where(e => e.Name.LocalName == "SetNextStage").ToList() ?? [];
        var others = then is null ? [] : Activities(then).Where(a => a.Name.LocalName != "Sequence" || a.Elements().Any(e => e.Name.LocalName != "SetNextStage")).ToList();
        return sets.Count == 1 && others.Count == 0 && Guid.TryParse((string?)sets[0].Attribute("StageId"), out var id) ? id : null;
    }

    /// <summary>A keyed argument's text, such as the operator of an EvaluateCondition.</summary>
    private static string? Argument(XElement activity, string key) =>
        activity.Elements().FirstOrDefault(e => e.Name.LocalName == "ActivityReference.Arguments")?.Elements()
            .FirstOrDefault(e => (string?)e.Attribute(Xns.X + "Key") == key) is { } found
            ? (found.HasElements ? null : found.Value.Trim())
            : null;

    private static BpfStepModel? ReadStep(XElement step, string stage, BpfReading reading)
    {
        var control = step.Descendants().FirstOrDefault(e => e.Name.LocalName == "Control");
        var column = control is null ? null : ControlValue(control, "DataFieldName");
        if (control is null || string.IsNullOrEmpty(column))
        {
            reading.Problems.Add($"Stage {stage} has a step with no column, which bpf_apply cannot write.");
            return null;
        }

        var id = Guid.TryParse(Property(step, "ProcessStepId"), out var stepId) ? stepId : Guid.Empty;
        var required = string.Equals(Property(step, "IsProcessRequired"), "True", StringComparison.OrdinalIgnoreCase);
        var label = Labels(step).FirstOrDefault() ?? column;
        return new BpfStepModel(
            id,
            column.ToLowerInvariant(),
            label,
            required,
            ControlValue(control, "ControlId") ?? column,
            ControlValue(control, "ClassId") ?? "",
            ControlValue(control, "ControlDisplayName") ?? label);
    }

    /// <summary>A Control value, as an attribute or (as some tools write it) a child holding a Literal.</summary>
    private static string? ControlValue(XElement control, string name)
    {
        if ((string?)control.Attribute(name) is { } value) return value;
        var child = control.Elements().FirstOrDefault(e => e.Name.LocalName == $"Control.{name}");
        return (string?)child?.Descendants().FirstOrDefault(e => e.Name.LocalName == "Literal")?.Attribute("Value");
    }

    /// <summary>The class name of an ActivityReference, for example StageComposite.</summary>
    private static string? Activity(XElement element)
    {
        var name = (string?)element.Attribute("AssemblyQualifiedName");
        if (name is null) return null;
        var end = name.IndexOf(',');
        var full = end < 0 ? name : name[..end];
        return full[(full.LastIndexOf('.') + 1)..];
    }

    private static IEnumerable<XElement> Properties(XElement element) =>
        element.Elements().FirstOrDefault(e => e.Name.LocalName == "ActivityReference.Properties")?.Elements() ?? [];

    private static XElement? Keyed(XElement element, string key) =>
        Properties(element).FirstOrDefault(e => (string?)e.Attribute(Xns.X + "Key") == key);

    private static IEnumerable<XElement> Activities(XElement element) => Keyed(element, "Activities")?.Elements() ?? [];

    /// <summary>A keyed string property; null for x:Null.</summary>
    private static string? Property(XElement element, string key) =>
        Keyed(element, key) is { } found && found.Name.LocalName != "Null" ? found.Value.Trim() : null;

    private static IEnumerable<string> Labels(XElement element) =>
        Keyed(element, "StepLabels")?.Elements().Select(l => (string?)l.Attribute("Description")).OfType<string>() ?? [];

    private static string? DisplayName(XElement element) =>
        (string?)element.Attribute("DisplayName") is { } display && display.IndexOf(':') is var colon and >= 0 ? display[(colon + 1)..].Trim() : null;

    /// <summary>The XAML of a linear flow on one table, numbered as the designer numbers its steps.</summary>
    public static string Write(Guid workflowId, string table, IReadOnlyList<BpfStageModel> stages, int language)
    {
        var className = $"XrmWorkflow{workflowId:N}";
        var numbers = new Numbers();
        var body = new XElement(Xns.Mxswa + "Workflow",
            Reference("Microsoft.Crm.Workflow.BusinessProcessFlowActivities.StageRelationshipCollectionComposite", $"RelationshipCollectionStep{numbers.Next()}", []));

        for (var i = 0; i < stages.Count; i++)
        {
            var stage = stages[i];
            var entityNumber = numbers.Next();
            var stageNumber = numbers.Next();
            var steps = stage.Steps.Select(step =>
            {
                var n = numbers.Next(2);
                return Reference(Crm("StepComposite"), $"StepStep{n}: {step.Label}",
                    [new XElement(Xns.A + "Sequence", new XAttribute("DisplayName", $"ControlStep{n + 1}"), Control(step))],
                    StepLabels(step.Id, step.Label, language),
                    new XElement(Xns.X + "String", new XAttribute(Xns.X + "Key", "ProcessStepId"), step.Id.ToString("D")),
                    new XElement(Xns.X + "Boolean", new XAttribute(Xns.X + "Key", "IsProcessRequired"), step.Required ? "True" : "False"));
            }).ToList();
            steps.AddRange(stage.Workflows.Select(workflow => StageWorkflow(stage, workflow, numbers.Next())));
            if (stage.Branches.Count > 0) steps.Add(Condition(stage, table, numbers));
            var stageElement = Reference(Crm("StageComposite"), $"StageStep{stageNumber}: {stage.Name}", steps,
                StepLabels(stage.Id, stage.Name, language),
                new XElement(Xns.X + "String", new XAttribute(Xns.X + "Key", "StageId"), stage.Id.ToString("D")),
                KeyedString("StageCategory", stage.Category),
                KeyedString("NextStageId", stage.Next?.ToString("D")));
            body.Add(Reference(Crm("EntityComposite"), $"EntityStep{entityNumber}: {table}", [stageElement],
                KeyedString("RelationshipName", null),
                KeyedString("AttributeName", null),
                new XElement(Xns.X + "Boolean", new XAttribute(Xns.X + "Key", "IsClosedLoop"), "False")));
        }

        var dictionary = "scg:IDictionary(x:String, mxs:Entity)";
        var root = new XElement(Xns.A + "Activity",
            new XAttribute(Xns.X + "Class", className),
            Declarations(),
            new XElement(Xns.X + "Members",
                new XElement(Xns.X + "Property", new XAttribute("Name", "InputEntities"), new XAttribute("Type", $"InArgument({dictionary})")),
                new XElement(Xns.X + "Property", new XAttribute("Name", "CreatedEntities"), new XAttribute("Type", $"InArgument({dictionary})"))),
            new XElement(Xns.This + $"{className}.InputEntities", new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", dictionary))),
            new XElement(Xns.This + $"{className}.CreatedEntities", new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", dictionary))),
            new XElement(Xns.Mva + "VisualBasic.Settings", "Assembly references and imported namespaces for internal implementation"),
            body);
        return root.ToString(SaveOptions.DisableFormatting);
    }

    /// <summary>The client data the designer loads, matching <see cref="Write"/> step for step.</summary>
    public static string ClientData(Guid workflowId, string name, string? description, string table, IReadOnlyList<BpfStageModel> stages, int language)
    {
        var numbers = new Numbers();
        var relationship = numbers.Next();
        var list = new JsonArray
        {
            Step("RelationshipCollectionStep", relationship, "", $"Step_{relationship}", [], []),
        };
        for (var i = 0; i < stages.Count; i++)
        {
            var stage = stages[i];
            var entityNumber = numbers.Next();
            var stageNumber = numbers.Next();
            var steps = new List<JsonNode>();
            foreach (var step in stage.Steps)
            {
                var n = numbers.Next(2);
                var control = Step("ControlStep", n + 1, "", $"Step_{n + 1}", [], []);
                control.Remove("steps");
                control["controlId"] = step.ControlId;
                control["classId"] = step.ClassId;
                control["dataFieldName"] = step.Column;
                control["systemStepType"] = "IdentifyContact";
                control["isSystemControl"] = false;
                control["parameters"] = "";
                control["controlDisplayName"] = step.DisplayName;
                control["isUnbound"] = false;
                control["controlType"] = "0";
                var stepNode = Step("StepStep", n, step.Label, null, [Label(step.Id, step.Label, language)], [control]);
                stepNode["stepStepId"] = step.Id.ToString("D");
                stepNode["isProcessRequired"] = step.Required;
                stepNode["isHidden"] = false;
                steps.Add(stepNode);
            }

            foreach (var workflow in stage.Workflows)
            {
                var number = numbers.Next();
                var (trigger, pipeline) = Triggers[workflow.On];
                var action = Step("ActionStep", number, $"Step_{number}", $"Step_{number}", [], []);
                action["actionId"] = workflow.Id.ToString("D");
                action["actionType"] = ActionType(workflow);
                action["processId"] = workflow.Workflow.ToString("D");
                action["uniqueName"] = workflow.Name;
                action["triggerEvents"] = new JsonArray(new JsonObject
                {
                    ["eventName"] = trigger,
                    ["filterId"] = stage.Id.ToString("D"),
                    ["pipelineStageId"] = pipeline,
                });
                steps.Add(action);
            }

            if (stage.Branches.Count > 0)
            {
                var conditionNumber = numbers.Next();
                var branches = stage.Branches.Select(branch =>
                {
                    var branchNumber = numbers.Next();
                    var setNumber = numbers.Next();
                    var set = Step("SetNextStageStep", setNumber, "", $"Step_{setNumber}", [], []);
                    set.Remove("steps");
                    set["stageId"] = branch.Stage.ToString("D");
                    set["parentStageId"] = stage.Id.ToString("D");
                    var node = Step("ConditionBranchStep", branchNumber, null, $"Step_{branchNumber}", [], [set]);
                    node["conditionExpression"] = ConditionExpression(table, branch);
                    return (JsonNode)node;
                }).ToList();
                var condition = Step("ConditionStep", conditionNumber, "", $"Step_{conditionNumber}", [], branches);
                condition["containsElsebranch"] = false;
                steps.Add(condition);
                var scriptNumber = numbers.Next();
                var script = Step("CustomJavascriptStep", scriptNumber, null, $"Step_{scriptNumber}", [], []);
                script.Remove("steps");
                script["javascript"] = EscapeScript(BranchScript(stage));
                steps.Add(script);
            }

            var stageNode = Step("StageStep", stageNumber, stage.Name, $"Step_{stageNumber}", [Label(stage.Id, stage.Name, language)], steps);
            stageNode["stageId"] = stage.Id.ToString("D");
            stageNode["nextStageId"] = stage.Next?.ToString("D");
            stageNode["stageCategory"] = stage.Category;
            var entityNode = Step("EntityStep", entityNumber, table, $"Step_{entityNumber}", [], [stageNode]);
            entityNode["relationshipName"] = null;
            entityNode["attributeName"] = null;
            entityNode["isClosedLoop"] = false;
            list.Add(entityNode);
        }

        var root = new JsonObject
        {
            ["__class"] = "WorkflowStep" + ObjectModel,
            ["id"] = "WorkflowStep0",
            ["description"] = description ?? "",
            ["name"] = "Step_0",
            ["stepLabels"] = new JsonObject { ["list"] = new JsonArray() },
            ["steps"] = new JsonObject { ["list"] = list },
            ["primaryEntityName"] = table,
            ["nextStepIndex"] = numbers.Peek().ToString(System.Globalization.CultureInfo.InvariantCulture),
            ["isCrmUIWorkflow"] = true,
            ["category"] = "4",
            ["businessProcessType"] = "0",
            ["mode"] = "0",
            ["title"] = name,
            ["workflowEntityId"] = workflowId.ToString("D"),
            ["formId"] = null,
            ["argumentsArray"] = new JsonArray(),
            ["variables"] = new JsonArray(),
            ["inputs"] = new JsonArray(),
        };
        return root.ToJsonString();
    }

    /// <summary>The ActionComposite that runs a classic workflow when a record enters or leaves the stage.</summary>
    private static XElement StageWorkflow(BpfStageModel stage, BpfWorkflowModel workflow, int number)
    {
        var (trigger, pipeline) = Triggers[workflow.On];
        return Reference(Xns.Crm("ActionComposite"), $"ActionStep{number}: Step_{number}", [],
            KeyedString("ActionId", workflow.Id.ToString("D")),
            new XElement(Xns.X + "Int32", new XAttribute(Xns.X + "Key", "ActionType"), ActionType(workflow)),
            new XElement(Xns.S + "Guid", new XAttribute(Xns.X + "Key", "ProcessId"), workflow.Workflow.ToString("D")),
            KeyedString("UniqueName", workflow.Name),
            new XElement(Xns.X + "Array", new XAttribute(Xns.X + "Key", "TriggerEvents"), new XAttribute("Type", "mcwo:ProcessTriggerData"),
                new XElement(Mcwo + "ProcessTriggerData", new XAttribute("Event", trigger), new XAttribute("FilterId", stage.Id.ToString("D")), new XAttribute("PipelineStageId", pipeline))),
            KeyedString("ActionControl", null));
    }

    /// <summary>The ConditionSequence of a stage's branches, laid out as the designer saves it.</summary>
    private static XElement Condition(BpfStageModel stage, string table, Numbers numbers)
    {
        var number = numbers.Next();
        var variables = new XElement(Xns.Sco + "Collection", new XAttribute(Xns.X + "TypeArguments", "Variable"), new XAttribute(Xns.X + "Key", "Variables"));
        var activities = new XElement(Xns.Sco + "Collection", new XAttribute(Xns.X + "TypeArguments", "Activity"), new XAttribute(Xns.X + "Key", "Activities"));
        foreach (var branch in stage.Branches)
        {
            var name = $"ConditionBranchStep{numbers.Next()}";
            var (property, target, _) = Kinds[branch.Kind];
            var type = branch.Kind == BpfValueKind.Choice ? ", \"Picklist\"" : "";
            var setNumber = numbers.Next();
            variables.Add(
                new XElement(Xns.A + "Variable", new XAttribute(Xns.X + "TypeArguments", "x:Boolean"), new XAttribute("Default", "False"), new XAttribute("Name", $"{name}_condition")),
                new XElement(Xns.A + "Variable", new XAttribute(Xns.X + "TypeArguments", "x:Object"), new XAttribute("Name", $"{name}_1")),
                new XElement(Xns.A + "Variable", new XAttribute(Xns.X + "TypeArguments", "x:Object"), new XAttribute("Name", $"{name}_2")));
            activities.Add(
                new XElement(Xns.Mxswa + "GetEntityProperty",
                    new XAttribute("Attribute", branch.Column),
                    new XAttribute("Entity", "[InputEntities(\"primaryEntity\")]"),
                    new XAttribute("EntityName", table),
                    new XAttribute("Value", $"[{name}_1]"),
                    new XElement(Xns.Mxswa + "GetEntityProperty.TargetType",
                        new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "s:Type"),
                            new XElement(Xns.Mxswa + "ReferenceLiteral", new XAttribute(Xns.X + "TypeArguments", "s:Type"), new XElement(Xns.X + "Null"))))),
                ArgumentsOnly("EvaluateExpression",
                    InArgument("x:String", "ExpressionOperator", "CreateCrmType"),
                    InArgument("s:Object[]", "Parameters", $"[New Object() {{ Microsoft.Xrm.Sdk.Workflow.WorkflowPropertyType.{property}, \"{Text(branch.Value)}\"{type} }}]"),
                    new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "s:Type"), new XAttribute(Xns.X + "Key", "TargetType"),
                        new XElement(Xns.Mxswa + "ReferenceLiteral", new XAttribute(Xns.X + "TypeArguments", "s:Type"), new XAttribute("Value", target))),
                    OutArgument("x:Object", "Result", $"[{name}_2]")),
                ArgumentsOnly("EvaluateCondition",
                    InArgument("mxsq:ConditionOperator", "ConditionOperator", Operators[branch.Operator].Xaml),
                    InArgument("s:Object[]", "Parameters", $"[New Object() {{ {name}_2 }}]"),
                    InArgument("x:Object", "Operand", $"[{name}_1]"),
                    OutArgument("x:Boolean", "Result", $"[{name}_condition]")),
                new XElement(Xns.Mxswa + "ActivityReference", new XAttribute("AssemblyQualifiedName", $"Microsoft.Crm.Workflow.Activities.ConditionBranch, Microsoft.Crm.Workflow, {Version}"), new XAttribute("DisplayName", name),
                    new XElement(Xns.Mxswa + "ActivityReference.Arguments", InArgument("x:Boolean", "Condition", $"[{name}_condition]")),
                    new XElement(Xns.Mxswa + "ActivityReference.Properties",
                        new XElement(Xns.Mxswa + "ActivityReference", new XAttribute(Xns.X + "Key", "Then"),
                            new XAttribute("AssemblyQualifiedName", $"Microsoft.Crm.Workflow.Activities.Composite, Microsoft.Crm.Workflow, {Version}"), new XAttribute("DisplayName", name),
                            new XElement(Xns.Mxswa + "ActivityReference.Properties",
                                new XElement(Xns.Sco + "Collection", new XAttribute(Xns.X + "TypeArguments", "Variable"), new XAttribute(Xns.X + "Key", "Variables")),
                                new XElement(Xns.Sco + "Collection", new XAttribute(Xns.X + "TypeArguments", "Activity"), new XAttribute(Xns.X + "Key", "Activities"),
                                    new XElement(Xns.A + "Sequence", new XAttribute("DisplayName", $"SetNextStageStep{setNumber}"),
                                        new XElement(Mcwc + "SetNextStage", new XAttribute("ParentStageId", stage.Id.ToString("D")), new XAttribute("StageId", branch.Stage.ToString("D"))))))),
                        new XElement(Xns.X + "Null", new XAttribute(Xns.X + "Key", "Else")))));
        }

        return new XElement(Xns.Mxswa + "ActivityReference",
            new XAttribute("AssemblyQualifiedName", $"Microsoft.Crm.Workflow.Activities.ConditionSequence, Microsoft.Crm.Workflow, {Version}"),
            new XAttribute("DisplayName", $"ConditionStep{number}"),
            new XElement(Xns.Mxswa + "ActivityReference.Arguments", InArgument("x:Boolean", "Wait", "False")),
            new XElement(Xns.Mxswa + "ActivityReference.Properties", variables, activities));
    }

    private static XElement ArgumentsOnly(string activity, params XElement[] arguments) =>
        new(Xns.Mxswa + "ActivityReference",
            new XAttribute("AssemblyQualifiedName", $"Microsoft.Crm.Workflow.Activities.{activity}, Microsoft.Crm.Workflow, {Version}"),
            new XAttribute("DisplayName", activity),
            new XElement(Xns.Mxswa + "ActivityReference.Arguments", arguments));

    private static XElement InArgument(string type, string key, string value) =>
        new(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", type), new XAttribute(Xns.X + "Key", key), value);

    private static XElement OutArgument(string type, string key, string value) =>
        new(Xns.A + "OutArgument", new XAttribute(Xns.X + "TypeArguments", type), new XAttribute(Xns.X + "Key", key), value);

    private static JsonObject ConditionExpression(string table, BpfBranchModel branch) => new()
    {
        ["__class"] = "BinaryExpression:#Microsoft.Crm.Workflow.Expressions",
        ["type"] = "0",
        ["typeSet"] = false,
        ["behavior"] = 0,
        ["conditionOperatoroperator"] = Operators[branch.Operator].Code,
        ["left"] = new JsonObject
        {
            ["__class"] = "EntityAttributeExpression:#Microsoft.Crm.Workflow.Expressions",
            ["type"] = Kinds[branch.Kind].Code,
            ["typeSet"] = false,
            ["behavior"] = 0,
            ["entity"] = new JsonObject
            {
                ["__class"] = "PrimaryEntity:#Microsoft.Crm.Workflow.Expressions",
                ["parameterName"] = "primaryEntity",
                ["entityName"] = table,
            },
            ["attributeName"] = branch.Column,
        },
        ["right"] = new JsonArray(new JsonObject
        {
            ["__class"] = "PrimitiveExpression:#Microsoft.Crm.Workflow.Expressions",
            ["type"] = Kinds[branch.Kind].Code,
            ["typeSet"] = false,
            ["behavior"] = 0,
            ["primitiveValue"] = Text(branch.Value),
        }),
    };

    /// <summary>
    /// The form script the designer saves with a branching stage: it moves the form's process to the stage of the first
    /// branch that matches the column, or back to the default path. All branches of a stage test one column.
    /// Dataverse writes this script again from the XAML when the flow is saved, so nothing can be added to it here: a
    /// check for an empty column is dropped (see <see cref="MatchesEmptyOnForm"/>).
    /// </summary>
    internal static string BranchScript(BpfStageModel stage)
    {
        var parent = stage.Id.ToString("D");
        var reflow = (string target) => $"{{if (Xrm.Page.ui.process != null) {{Xrm.Page.ui.process.reflow(true,'{parent}','{target}')}};}}";
        var text = new System.Text.StringBuilder();
        text.Append($"function bpf_{stage.Id:N}(eventContext){{try{{var v0=(!Mscrm.BusinessRules.Utility.isNull(eventContext) && typeof eventContext.getFormContext === \"function\") ? eventContext.getFormContext().data.entity : Xrm.Page.data.entity;");
        text.Append($"var v1=v0.attributes.get('{stage.Branches[0].Column}');if (((v1) == undefined || (v1) == null || (v1) === \"\")){{return;}}var v2=(v1) ? v1.getValue() : null;");
        for (var i = 0; i < stage.Branches.Count; i++)
        {
            var branch = stage.Branches[i];
            text.Append(i == 0 ? "if" : "else if");
            text.Append($"((v2) {Operators[branch.Operator].Script} ({Text(branch.Value)})){reflow(branch.Stage.ToString("D"))}");
        }

        text.Append($"else{reflow("")}}}catch (e){{Mscrm.BusinessRules.ErrorHandlerFactory.getHandler(e, arguments.callee).handleError();}}}}");
        return text.ToString();
    }

    /// <summary>
    /// Whether the form script sends a record with an empty column down the branch: JavaScript compares null as 0. The
    /// server does so for notEquals only.
    /// </summary>
    internal static bool MatchesEmptyOnForm(BpfBranchModel branch) => branch.Operator switch
    {
        BpfOperator.NotEquals => true,
        BpfOperator.GreaterThan => 0 > branch.Value,
        BpfOperator.GreaterOrEqual => 0 >= branch.Value,
        BpfOperator.LessThan => 0 < branch.Value,
        BpfOperator.LessOrEqual => 0 <= branch.Value,
        _ => false,
    };

    /// <summary>Percent-escapes a script as the designer stores it: letters, digits, '-', '.' and '_' stay, the rest is %xx in lower case.</summary>
    internal static string EscapeScript(string script)
    {
        var text = new System.Text.StringBuilder(script.Length * 2);
        foreach (var b in System.Text.Encoding.UTF8.GetBytes(script))
        {
            var c = (char)b;
            if (b < 0x80 && (char.IsAsciiLetterOrDigit(c) || c is '-' or '.' or '_')) text.Append(c);
            else text.Append('%').Append(b.ToString("x2", System.Globalization.CultureInfo.InvariantCulture));
        }

        return text.ToString();
    }

    private static JsonObject Step(string kind, int number, string? description, string? name, IEnumerable<JsonNode> labels, IEnumerable<JsonNode> steps) => new()
    {
        ["__class"] = kind + ObjectModel,
        ["id"] = $"{kind}{number}",
        ["description"] = description,
        ["name"] = name,
        ["stepLabels"] = new JsonObject { ["list"] = new JsonArray([.. labels]) },
        ["steps"] = new JsonObject { ["list"] = new JsonArray([.. steps]) },
    };

    private static JsonObject Label(Guid id, string text, int language) => new()
    {
        ["labelId"] = id.ToString("D"),
        ["languageCode"] = language,
        ["description"] = text,
    };

    private static XElement Control(BpfStepModel step) =>
        new(Mcwb + "Control",
            new XAttribute("ClassId", step.ClassId),
            new XAttribute("ControlDisplayName", step.DisplayName),
            new XAttribute("ControlId", step.ControlId),
            new XAttribute("DataFieldName", step.Column),
            new XAttribute("IsSystemControl", "False"),
            new XAttribute("SystemStepType", "0"),
            new XElement(Mcwb + "Control.Parameters",
                new XElement(Xns.A + "InArgument", new XAttribute(Xns.X + "TypeArguments", "x:String"),
                    new XElement(Xns.A + "Literal", new XAttribute(Xns.X + "TypeArguments", "x:String"), new XAttribute("Value", "")))));

    private static XElement Reference(string activity, string displayName, IEnumerable<XElement> activities, params XElement[] properties)
    {
        var collection = new XElement(Xns.Sco + "Collection", new XAttribute(Xns.X + "TypeArguments", "Activity"), new XAttribute(Xns.X + "Key", "Activities"), activities);
        return new XElement(Xns.Mxswa + "ActivityReference",
            new XAttribute("AssemblyQualifiedName", activity.Contains(',') ? activity : $"{activity}, Microsoft.Crm.Workflow, {Version}"),
            new XAttribute("DisplayName", displayName),
            new XElement(Xns.Mxswa + "ActivityReference.Properties",
                new XElement(Xns.Sco + "Collection", new XAttribute(Xns.X + "TypeArguments", "Variable"), new XAttribute(Xns.X + "Key", "Variables")),
                collection,
                properties));
    }

    private static XElement StepLabels(Guid id, string text, int language) =>
        new(Xns.Sco + "Collection", new XAttribute(Xns.X + "TypeArguments", "mcwo:StepLabel"), new XAttribute(Xns.X + "Key", "StepLabels"),
            new XElement(Mcwo + "StepLabel", new XAttribute("Description", text), new XAttribute("LabelId", id.ToString("D")), new XAttribute("LanguageCode", language)));

    private static XElement KeyedString(string key, string? value) =>
        value is null
            ? new XElement(Xns.X + "Null", new XAttribute(Xns.X + "Key", key))
            : new XElement(Xns.X + "String", new XAttribute(Xns.X + "Key", key), value);

    private static string Crm(string activity) => Xns.Crm(activity);

    private static IEnumerable<XAttribute> Declarations() =>
    [
        new("xmlns", Xns.A.NamespaceName),
        new(XNamespace.Xmlns + "mcwb", Mcwb.NamespaceName),
        new(XNamespace.Xmlns + "mcwc", Mcwc.NamespaceName),
        new(XNamespace.Xmlns + "mcwo", Mcwo.NamespaceName),
        new(XNamespace.Xmlns + "mva", Xns.Mva.NamespaceName),
        new(XNamespace.Xmlns + "mxs", Xns.Mxs.NamespaceName),
        new(XNamespace.Xmlns + "mxsq", Xns.Mxsq.NamespaceName),
        new(XNamespace.Xmlns + "mxswa", Xns.Mxswa.NamespaceName),
        new(XNamespace.Xmlns + "s", Xns.S.NamespaceName),
        new(XNamespace.Xmlns + "scg", Xns.Scg.NamespaceName),
        new(XNamespace.Xmlns + "sco", Xns.Sco.NamespaceName),
        new(XNamespace.Xmlns + "srs", Xns.Srs.NamespaceName),
        new(XNamespace.Xmlns + "this", Xns.This.NamespaceName),
        new(XNamespace.Xmlns + "x", Xns.X.NamespaceName),
    ];

    /// <summary>Step numbers, unique across the flow and given out in the designer's order.</summary>
    private sealed class Numbers
    {
        private int next = 1;

        public int Next(int count = 1)
        {
            var value = next;
            next += count;
            return value;
        }

        public int Peek() => next;
    }
}
