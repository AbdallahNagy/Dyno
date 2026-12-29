using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Dyno.Api.Tools.ClassicWorkflows;

/// <summary>
/// Reads a definition as XML. Types are matched by class name only, because the assembly version differs between
/// Dataverse versions (5.0.0.0, 9.0.0.0). Nothing is loaded through a XAML service, which would create objects.
/// </summary>
internal static partial class ClassicXaml
{
    public const string Activities = "http://schemas.microsoft.com/netfx/2009/xaml/activities";
    private const string Xaml = "http://schemas.microsoft.com/winfx/2006/xaml";
    private const string Clr = "clr-namespace:";
    private const string CrmActivities = "Microsoft.Crm.Workflow.Activities.";
    private const string SdkActivities = "Microsoft.Xrm.Sdk.Workflow.Activities.";

    /// <summary>Deeper than any process a person made, and shallow enough to walk safely.</summary>
    public const int MaxDepth = 1_000;

    private const long MaxCharacters = 50_000_000;

    // Elements that hold activities without being one.
    private static readonly HashSet<string> Structural = new(StringComparer.Ordinal)
    {
        "ActivityAction", "ActivityFunc", "Catch", "FlowStep", "FlowDecision", "FlowSwitch", "PickBranch", "State", "Transition",
        "CompensationExtensibleReference",
    };

    // Elements that hold values, never activities.
    private static readonly HashSet<string> Data = new(StringComparer.Ordinal)
    {
        "Variable", "InArgument", "OutArgument", "InOutArgument", "ReferenceLiteral", "Literal", "VisualBasicValue", "VisualBasicReference",
        "VisualBasic.Settings", "DelegateInArgument", "DelegateOutArgument",
    };

    [GeneratedRegex(@"^\s*([A-Za-z]+Step\d+)\s*(?::\s*(.*?))?\s*$", RegexOptions.Singleline)]
    private static partial Regex DesignerNamePattern();

    /// <summary>Parses the text, or throws <see cref="XmlException"/> with a reason a person can read.</summary>
    public static XElement Parse(string xaml)
    {
        var settings = new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            MaxCharactersInDocument = MaxCharacters,
        };
        // From the string, because the declaration says utf-16 whatever the bytes are.
        using (var depth = XmlReader.Create(new StringReader(xaml), settings))
        {
            while (depth.Read())
                if (depth.Depth > MaxDepth)
                    throw new XmlException("The definition is nested too deeply.");
        }

        using var reader = XmlReader.Create(new StringReader(xaml), settings);
        return XDocument.Load(reader, LoadOptions.SetLineInfo).Root ?? throw new XmlException("The definition is empty.");
    }

    /// <summary>The full class name of an element, or of the activity an ActivityReference points to.</summary>
    public static string TypeName(XElement element)
    {
        if (element.Name.LocalName == "ActivityReference" && element.Attribute("AssemblyQualifiedName")?.Value is { Length: > 0 } qualified)
            return qualified.Split(',')[0].Trim();
        var ns = element.Name.NamespaceName;
        if (!ns.StartsWith(Clr, StringComparison.Ordinal)) return element.Name.LocalName;
        var name = ns[Clr.Length..].Split(';')[0];
        return name.Length == 0 ? element.Name.LocalName : $"{name}.{element.Name.LocalName}";
    }

    /// <summary>The short name of an activity the designer uses, or null for any other type.</summary>
    public static string? BuiltIn(XElement element)
    {
        if (element.Name.NamespaceName == Activities) return element.Name.LocalName;
        var type = TypeName(element);
        foreach (var prefix in new[] { CrmActivities, SdkActivities })
            if (type.StartsWith(prefix, StringComparison.Ordinal))
                return type[prefix.Length..];
        return null;
    }

    public static bool IsActivityReference(XElement element) => element.Name.LocalName == "ActivityReference";

    public static bool IsNull(XElement element) => element.Name.LocalName == "Null" && element.Name.NamespaceName == Xaml;

    public static bool IsPropertyElement(XElement element) => element.Name.LocalName.Contains('.');

    public static bool IsActivity(XElement element)
    {
        var ns = element.Name.NamespaceName;
        if (IsPropertyElement(element) || Data.Contains(element.Name.LocalName) || ns == Xaml) return false;
        if (ns == Activities) return !Structural.Contains(element.Name.LocalName);
        if (!ns.StartsWith(Clr, StringComparison.Ordinal)) return false;
        var name = ns[Clr.Length..].Split(';')[0];
        // Values and collections live here; activities live in ...Workflow.Activities or in a custom assembly.
        return !name.StartsWith("System", StringComparison.Ordinal)
            && name is not ("Microsoft.Xrm.Sdk" or "Microsoft.Xrm.Sdk.Query" or "Microsoft.Xrm.Sdk.Workflow" or "Microsoft.VisualBasic.Activities");
    }

    /// <summary>The nearest activities below an element, whatever holds them.</summary>
    public static IEnumerable<XElement> ActivitiesBelow(XElement element)
    {
        foreach (var child in element.Elements())
        {
            if (Data.Contains(child.Name.LocalName) || child.Name.NamespaceName == Xaml) continue;
            if (IsActivity(child))
            {
                yield return child;
                continue;
            }

            foreach (var inner in ActivitiesBelow(child)) yield return inner;
        }
    }

    /// <summary>The element under <paramref name="parent"/> whose x:Key is <paramref name="key"/>.</summary>
    public static XElement? Keyed(XElement? parent, string key) =>
        parent?.Elements().FirstOrDefault(e => Key(e) == key);

    public static string? Key(XElement element) => element.Attribute(XName.Get("Key", Xaml))?.Value;

    public static string? TypeArguments(XElement element) => element.Attribute(XName.Get("TypeArguments", Xaml))?.Value;

    /// <summary>The value of a property written as an element, <c>Type.Name</c>.</summary>
    public static XElement? Property(XElement element, string name) =>
        element.Elements().FirstOrDefault(e => e.Name.LocalName.EndsWith($".{name}", StringComparison.Ordinal));

    /// <summary>The variables an activity declares.</summary>
    public static IEnumerable<XElement> Variables(XElement element) =>
        (Property(element, "Variables")?.Elements() ?? [])
            .Concat(Keyed(Property(element, "Properties"), "Variables")?.Elements() ?? [])
            .Where(e => e.Name.LocalName == "Variable");

    /// <summary>The designer's step id and the author's description in a DisplayName.</summary>
    public static (string? Id, string? Label) Names(XElement element)
    {
        var display = element.Attribute("DisplayName")?.Value;
        if (string.IsNullOrWhiteSpace(display)) return (null, null);
        if (DesignerNamePattern().Match(display) is { Success: true } match)
            return (match.Groups[1].Value, match.Groups[2].Value.Trim() is { Length: > 0 } label ? label : null);
        var type = TypeName(element);
        var generic = display == element.Name.LocalName || display == type || type.EndsWith($".{display}", StringComparison.Ordinal);
        return (null, generic ? null : display.Trim());
    }
}
