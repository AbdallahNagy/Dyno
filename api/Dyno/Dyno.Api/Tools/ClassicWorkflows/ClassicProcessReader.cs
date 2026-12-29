using System.Xml;
using System.Xml.Linq;

namespace Dyno.Api.Tools.ClassicWorkflows;

/// <summary>
/// Reads a classic workflow or action to show it. ProcessXamlReader reads the same XAML to write it back, so it drops
/// a step it cannot reproduce. This one never does: a value it cannot read is marked unknown inside its step, and a
/// step it cannot read stays in its place with every step below it.
///
/// A step's values pass through variables, so the reader follows the activities in order and keeps what each variable
/// holds. The activities and their arguments are the ones the designer writes; the list in the MIT-licensed
/// XrmWorkflowCore project (docs/xaml-activities.md) helped to confirm the ones Dyno had no sample of.
/// </summary>
public static class ClassicProcessReader
{
    public static ClassicProcessReading Read(string xaml)
    {
        var reading = new ClassicProcessReading();
        XElement root;
        try
        {
            root = ClassicXaml.Parse(xaml);
        }
        catch (XmlException e)
        {
            reading.Problem = $"The definition is not XML Dyno can read: {e.Message}";
            return reading;
        }

        ReadArguments(root, reading);
        // The designer writes one Workflow. A process made elsewhere can hold its first activity directly.
        var body = root.Elements().Where(ClassicXaml.IsActivity).ToList();
        if (body.Count == 0)
        {
            reading.Problem = "The definition has no workflow body.";
            return reading;
        }

        try
        {
            reading.Steps.AddRange(new ClassicStepReader(reading.Arguments.Select(a => a.Name)).ReadRoot(body));
        }
        catch (InsufficientExecutionStackException)
        {
            reading.Problem = "The definition is nested too deeply.";
            return reading;
        }

        Number(reading);
        return reading;
    }

    private static void Number(ClassicProcessReading reading)
    {
        var number = 0;
        foreach (var step in reading.AllSteps())
            if (step.Type is not ("stage" or "group"))
                step.Number = ++number;
    }

    private static void ReadArguments(XElement root, ClassicProcessReading reading)
    {
        var members = root.Elements().FirstOrDefault(e => e.Name.LocalName == "Members")?.Elements() ?? [];
        foreach (var property in members)
        {
            var name = property.Attribute("Name")?.Value;
            if (string.IsNullOrEmpty(name) || name is "InputEntities" or "CreatedEntities") continue;
            var type = property.Attribute("Type")?.Value ?? "";
            var open = type.IndexOf('(');
            var wrapper = open < 0 ? "" : type[..open];
            var inner = open < 0 || !type.EndsWith(')') ? type : type[(open + 1)..^1];
            string? Attribute(string attribute) => ClassicXaml.Property(property, "Attributes")?.Elements()
                .FirstOrDefault(a => a.Name.LocalName == attribute)?.Attribute("Value")?.Value;
            bool IsTrue(string attribute) => string.Equals(Attribute(attribute), "True", StringComparison.OrdinalIgnoreCase);

            var direction = wrapper switch
            {
                "OutArgument" => "output",
                "InArgument" => "input",
                _ => string.Equals(Attribute("ArgumentDirectionAttribute"), "Output", StringComparison.OrdinalIgnoreCase) ? "output" : "input",
            };
            var table = Attribute("ArgumentEntityAttribute") is { Length: > 0 } t && t != "none" ? t : null;
            var isTarget = IsTrue("ArgumentTargetAttribute");
            // A global action still declares a Target that nobody passes.
            if (isTarget && table is null) continue;
            reading.Arguments.Add(new ClassicArgument(
                name,
                direction,
                ArgumentType(inner),
                table,
                IsTrue("ArgumentRequiredAttribute"),
                Attribute("ArgumentDescriptionAttribute") is { Length: > 0 } description ? description : null,
                isTarget));
        }
    }

    /// <summary>A short type key the renderer labels. A type Dyno does not know keeps the name the definition gives it.</summary>
    internal static string ArgumentType(string typeName) => typeName[(typeName.IndexOf(':') + 1)..] switch
    {
        "String" => "text",
        "Int32" or "Int64" => "integer",
        "Double" or "Single" => "float",
        "Decimal" => "decimal",
        "Boolean" => "boolean",
        "DateTime" => "date",
        "Money" => "money",
        "OptionSetValue" => "choice",
        "EntityReference" => "record",
        "Entity" => "entity",
        "EntityCollection" => "entities",
        "EntityReferenceCollection" => "records",
        "Guid" => "guid",
        _ => typeName,
    };
}
