using System.Runtime.CompilerServices;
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
    public const string Xaml = "http://schemas.microsoft.com/winfx/2006/xaml";
    private const string Clr = "clr-namespace:";
    private const string CrmActivities = "Microsoft.Crm.Workflow.Activities.";
    private const string SdkActivities = "Microsoft.Xrm.Sdk.Workflow.Activities.";
    private const string SystemActivities = "System.Activities.Statements.";

    /// <summary>
    /// Deeper than any process a person made: the deepest one Dyno has seen has 23 levels, and a condition inside a
    /// condition takes 8. The reader also stops when the stack runs low, whatever the depth.
    /// </summary>
    public const int MaxDepth = 400;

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

    // Where a drawing tool keeps the layout of an activity, and nothing that runs.
    private static readonly HashSet<string> Layout = new(StringComparer.Ordinal)
    {
        "http://schemas.microsoft.com/netfx/2009/xaml/activities/presentation",
        "http://schemas.microsoft.com/netfx/2010/xaml/activities/presentation",
        "http://schemas.microsoft.com/winfx/2006/xaml/presentation",
        "http://schemas.microsoft.com/2010/xaml/activities/debugger",
        "http://schemas.openxmlformats.org/markup-compatibility/2006",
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
        if (IsActivityReference(element) && element.Attribute("AssemblyQualifiedName")?.Value is { Length: > 0 } qualified)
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
        foreach (var prefix in new[] { CrmActivities, SdkActivities, SystemActivities })
            if (type.StartsWith(prefix, StringComparison.Ordinal))
                return type[prefix.Length..];
        return null;
    }

    public static bool IsActivityReference(XElement element) =>
        element.Name.LocalName == "ActivityReference" && ClrNamespace(element) is { } name && ($"{name}." is SdkActivities or CrmActivities);

    /// <summary>The .NET namespace an element's XML namespace names, or null when it names none.</summary>
    private static string? ClrNamespace(XElement element) =>
        element.Name.NamespaceName.StartsWith(Clr, StringComparison.Ordinal) ? element.Name.NamespaceName[Clr.Length..].Split(';')[0] : null;

    public static bool IsNull(XElement element) => element.Name.LocalName == "Null" && element.Name.NamespaceName == Xaml;

    public static bool IsPropertyElement(XElement element) => element.Name.LocalName.Contains('.');

    /// <summary>
    /// Whether an element where an activity can stand is one. It is, unless it is known to be a value or a collection:
    /// an activity can come from any namespace, and one Dyno does not know must still be seen.
    /// </summary>
    public static bool IsActivity(XElement element)
    {
        var ns = element.Name.NamespaceName;
        if (IsPropertyElement(element) || IsData(element) || Layout.Contains(ns)) return false;
        if (ns == Activities) return !Structural.Contains(element.Name.LocalName);
        return ClrNamespace(element) is not { } name
            || (name is not ("Microsoft.Xrm.Sdk" or "Microsoft.Xrm.Sdk.Query" or "Microsoft.Xrm.Sdk.Workflow" or "Microsoft.VisualBasic.Activities")
                && (name.StartsWith("System.Activities", StringComparison.Ordinal) || (name != "System" && !name.StartsWith("System.", StringComparison.Ordinal))));
    }

    /// <summary>Whether an element is a value or a variable. An element of a custom assembly never is, whatever its name.</summary>
    private static bool IsData(XElement element) =>
        element.Name.NamespaceName == Xaml
        || (Data.Contains(element.Name.LocalName)
            && (element.Name.NamespaceName == Activities
                || ClrNamespace(element) is "Microsoft.VisualBasic.Activities" or "Microsoft.Xrm.Sdk.Workflow.Activities" or "Microsoft.Crm.Workflow.Activities" or "System.Activities" or "System.Activities.Expressions"));

    /// <summary>The nearest activities below an element, whatever holds them.</summary>
    public static IEnumerable<XElement> ActivitiesBelow(XElement element)
    {
        RuntimeHelpers.EnsureSufficientExecutionStack();
        foreach (var child in element.Elements())
        {
            if (IsData(child) || Layout.Contains(child.Name.NamespaceName)) continue;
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
