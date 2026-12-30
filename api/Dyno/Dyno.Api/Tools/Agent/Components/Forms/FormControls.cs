using System.Text.Json.Serialization;
using System.Xml.Linq;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.Agent.Kernel;

namespace Dyno.Api.Tools.Agent.Components.Forms;

[JsonConverter(typeof(JsonStringEnumConverter<FormFactor>))]
public enum FormFactor
{
    [JsonStringEnumMemberName("web")] Web,
    [JsonStringEnumMemberName("tablet")] Tablet,
    [JsonStringEnumMemberName("phone")] Phone,
}

/// <summary>A property in a custom control's manifest.</summary>
public sealed record ControlProperty(string Name, string? OfType, IReadOnlyList<string> TypeGroup, bool Bound, bool Required, bool HasDefault);

/// <summary>A custom control (a code component or a built-in one such as the toggle) and its properties, from its manifest.</summary>
public sealed record CustomControlInfo(string Name, IReadOnlyList<ControlProperty> Properties)
{
    /// <summary>The property bound to the field: the first required bound property, else the first bound one.</summary>
    public ControlProperty? Primary =>
        Properties.FirstOrDefault(p => p.Bound && p.Required) ?? Properties.FirstOrDefault(p => p.Bound);

    /// <summary>Reads a ControlManifest.Input.xml as the customcontrol table stores it.</summary>
    public static CustomControlInfo Parse(string name, string? manifest)
    {
        if (string.IsNullOrWhiteSpace(manifest)) return new CustomControlInfo(name, []);
        XDocument doc;
        try
        {
            doc = XDocument.Parse(manifest);
        }
        catch (System.Xml.XmlException)
        {
            return new CustomControlInfo(name, []);
        }

        var control = doc.Descendants().FirstOrDefault(e => e.Name.LocalName == "control");
        if (control is null) return new CustomControlInfo(name, []);
        var groups = control.Elements().Where(e => e.Name.LocalName == "type-group")
            .ToDictionary(
                g => (string?)g.Attribute("name") ?? "",
                g => (IReadOnlyList<string>)g.Elements().Where(t => t.Name.LocalName == "type").Select(t => t.Value.Trim()).ToList(),
                StringComparer.OrdinalIgnoreCase);
        var properties = control.Elements().Where(e => e.Name.LocalName == "property").Select(p =>
        {
            var group = (string?)p.Attribute("of-type-group");
            return new ControlProperty(
                (string?)p.Attribute("name") ?? "",
                (string?)p.Attribute("of-type"),
                group is not null && groups.TryGetValue(group, out var types) ? types : [],
                string.Equals((string?)p.Attribute("usage"), "bound", StringComparison.OrdinalIgnoreCase),
                string.Equals((string?)p.Attribute("required"), "true", StringComparison.OrdinalIgnoreCase),
                p.Attribute("default-value") is not null);
        }).Where(p => p.Name.Length > 0).ToList();
        return new CustomControlInfo(name, properties);
    }
}

/// <summary>
/// Custom controls on form fields. A field's control gets a uniqueid, and a controlDescription for that id lists the
/// field's default control and, per form factor, the custom control with its parameters, the way the form designer
/// writes it.
/// </summary>
public static class FormControls
{
    public static int Code(FormFactor factor) => factor switch
    {
        FormFactor.Tablet => 1,
        FormFactor.Phone => 2,
        _ => 0,
    };

    public static IReadOnlyList<int> Codes(IReadOnlyList<FormFactor>? factors) =>
        factors is { Count: > 0 } ? factors.Select(Code).Distinct().Order().ToList() : [0, 1, 2];

    /// <summary>The custom control by name, with its manifest.</summary>
    public static async Task<CustomControlInfo> FindAsync(IAgentClient client, string name, string what, CancellationToken ct)
    {
        var query = new QueryExpression("customcontrol") { NoLock = true, TopCount = 1, ColumnSet = new ColumnSet("name", "manifest") };
        query.Criteria.AddCondition("name", ConditionOperator.Equal, name);
        var row = (await client.RetrieveMultipleAsync(query, ct)).Entities.FirstOrDefault()
            ?? throw FormEditor.Invalid($"{what}: there is no custom control named {name}. Import the solution that holds the code component first.");
        return CustomControlInfo.Parse(row.GetAttributeValue<string>("name") ?? name, row.GetAttributeValue<string>("manifest"));
    }

    /// <summary>The PCF type of a column, as a manifest names it, or null when there is none.</summary>
    public static string? TypeOf(AttributeMetadata attribute) => attribute switch
    {
        MultiSelectPicklistAttributeMetadata => "MultiSelectOptionSet",
        ImageAttributeMetadata => "Image",
        FileAttributeMetadata => "File",
        StringAttributeMetadata s => (s.FormatName?.Value ?? s.Format?.ToString()) switch
        {
            "Email" => "SingleLine.Email",
            "Phone" => "SingleLine.Phone",
            "Url" => "SingleLine.URL",
            "TickerSymbol" => "SingleLine.Ticker",
            "TextArea" => "SingleLine.TextArea",
            _ => "SingleLine.Text",
        },
        IntegerAttributeMetadata i => i.Format switch
        {
            IntegerFormat.Duration => "Whole.Duration",
            IntegerFormat.TimeZone => "Whole.TimeZone",
            IntegerFormat.Language => "Whole.Language",
            _ => "Whole.None",
        },
        DateTimeAttributeMetadata d => d.Format == DateTimeFormat.DateOnly ? "DateAndTime.DateOnly" : "DateAndTime.DateAndTime",
        _ => attribute.AttributeType switch
        {
            AttributeTypeCode.Memo => "Multiple",
            AttributeTypeCode.BigInt => "Whole.None",
            AttributeTypeCode.Decimal => "Decimal",
            AttributeTypeCode.Double => "FloatingPoint.Number",
            AttributeTypeCode.Money => "Currency",
            AttributeTypeCode.Boolean => "TwoOptions",
            AttributeTypeCode.Picklist or AttributeTypeCode.State or AttributeTypeCode.Status => "OptionSet",
            AttributeTypeCode.Lookup => "Lookup.Simple",
            AttributeTypeCode.Customer => "Lookup.Customer",
            AttributeTypeCode.Owner => "Lookup.Owner",
            AttributeTypeCode.PartyList => "Lookup.PartyList",
            _ => null,
        },
    };

    /// <summary>The type to write for a bound property on the column; throws when the column does not fit it.</summary>
    public static string BoundType(ControlProperty property, string control, string column, string? columnType)
    {
        if (property.OfType is { } ofType)
        {
            if (columnType is not null && !Fits(ofType, columnType))
                throw FormEditor.Invalid($"setControl: {control} binds {property.Name} to {ofType}, but {column} is {columnType}.");
            return ofType;
        }

        if (property.TypeGroup.Count > 0)
        {
            if (columnType is null || !property.TypeGroup.Any(t => Fits(t, columnType)))
                throw FormEditor.Invalid($"setControl: {control} binds {property.Name} to {string.Join(", ", property.TypeGroup)}, but {column} is {columnType ?? "another type"}.");
            return columnType;
        }

        return columnType ?? throw FormEditor.Invalid($"setControl: the type of {column} cannot be bound to {control}.");
    }

    /// <summary>A single line of text of any format binds where another single line format is asked for.</summary>
    private static bool Fits(string wanted, string actual) =>
        string.Equals(wanted, actual, StringComparison.OrdinalIgnoreCase)
        || (wanted.StartsWith("SingleLine.", StringComparison.OrdinalIgnoreCase) && actual.StartsWith("SingleLine.", StringComparison.OrdinalIgnoreCase));

    /// <summary>The controls bound to the column in the tabs and the header.</summary>
    public static List<XElement> Controls(XDocument form, string column) =>
        new[] { form.Root?.Element("tabs"), form.Root?.Element("header") }
            .OfType<XElement>()
            .SelectMany(e => e.Descendants("control"))
            .Where(c => string.Equals((string?)c.Attribute("datafieldname"), column, StringComparison.OrdinalIgnoreCase))
            .ToList();

    public static XElement? Description(XDocument form, XElement control) =>
        (string?)control.Attribute("uniqueid") is { Length: > 0 } id
            ? form.Root?.Element("controlDescriptions")?.Elements("controlDescription")
                .FirstOrDefault(d => string.Equals((string?)d.Attribute("forControl"), id, StringComparison.OrdinalIgnoreCase))
            : null;

    /// <summary>The custom control a field shows on the web, or null when it shows the default control.</summary>
    public static string? WebControl(XDocument form, XElement control) =>
        Description(form, control)?.Elements("customControl")
            .FirstOrDefault(c => (string?)c.Attribute("formFactor") == "0")?.Attribute("name")?.Value;

    /// <summary>
    /// Shows the custom control on the field's control for each form factor. Form factors not named keep what they
    /// had. Answers false when the control already shows it with these parameters.
    /// </summary>
    public static bool Set(XDocument form, XElement control, string name, XElement parameters, IReadOnlyList<int> factors)
    {
        var column = (string?)control.Attribute("datafieldname") ?? "";
        var description = Description(form, control);
        if (description is not null && Satisfied(description, name, parameters, factors)) return false;

        if (description is null)
        {
            var id = (string?)control.Attribute("uniqueid");
            if (string.IsNullOrEmpty(id))
            {
                id = $"{{{Guid.NewGuid():D}}}";
                control.SetAttributeValue("uniqueid", id);
            }

            description = new XElement("controlDescription", new XAttribute("forControl", id));
            Descriptions(form).Add(description);
        }

        if (!description.Elements("customControl").Any(c => c.Attribute("formFactor") is null))
            description.AddFirst(new XElement("customControl",
                new XAttribute("id", (string?)control.Attribute("classid") ?? ""),
                new XElement("parameters", new XElement("datafieldname", column))));

        description.Elements("customControl").Where(c => factors.Contains(FactorOf(c))).Remove();
        foreach (var factor in factors)
            description.Add(new XElement("customControl",
                new XAttribute("formFactor", factor),
                new XAttribute("name", name),
                new XElement(parameters)));
        return true;
    }

    /// <summary>Takes the custom control off the field's control for these form factors; false when it had none.</summary>
    public static bool Remove(XDocument form, XElement control, IReadOnlyList<int> factors)
    {
        var description = Description(form, control);
        if (description is null) return false;
        var custom = description.Elements("customControl").Where(c => factors.Contains(FactorOf(c))).ToList();
        if (custom.Count == 0) return false;
        custom.ForEach(c => c.Remove());
        if (!description.Elements("customControl").Any(c => c.Attribute("formFactor") is not null)) Drop(description);
        return true;
    }

    /// <summary>Takes the field's control description off the form, as when the field leaves it.</summary>
    public static void Forget(XDocument form, XElement control)
    {
        if (Description(form, control) is { } description) Drop(description);
    }

    private static void Drop(XElement description)
    {
        var descriptions = description.Parent;
        description.Remove();
        if (descriptions is not null && !descriptions.HasElements) descriptions.Remove();
    }

    private static bool Satisfied(XElement description, string name, XElement parameters, IReadOnlyList<int> factors) =>
        description.Elements("customControl").Any(c => c.Attribute("formFactor") is null)
        && factors.All(factor =>
            description.Elements("customControl").Where(c => c.Attribute("formFactor") is not null && FactorOf(c) == factor).ToList() is [var only]
            && string.Equals((string?)only.Attribute("name"), name, StringComparison.OrdinalIgnoreCase)
            && XNode.DeepEquals(only.Element("parameters"), parameters));

    private static int FactorOf(XElement customControl) =>
        int.TryParse((string?)customControl.Attribute("formFactor"), out var factor) ? factor : -1;

    private static XElement Descriptions(XDocument form)
    {
        var root = form.Root!;
        if (root.Element("controlDescriptions") is { } found) return found;
        var created = new XElement("controlDescriptions");
        FormEvents.Place(root, created, "tabs", "header", "footer", "events", "DisplayConditions", "formLibraries", "Navigation");
        return created;
    }
}
