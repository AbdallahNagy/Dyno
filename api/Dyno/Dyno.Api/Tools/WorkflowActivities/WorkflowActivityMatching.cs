using System.Xml;

namespace Dyno.Api.Tools.WorkflowActivities;

public static class WorkflowActivityMatching
{
    public static string ClrTypeIdentity(string? typeName)
    {
        if (string.IsNullOrWhiteSpace(typeName))
            return "";

        var comma = typeName.IndexOf(',');
        var identity = comma >= 0 ? typeName[..comma] : typeName;
        return identity.Trim();
    }

    // A custom step is written as <mxswa:ActivityReference AssemblyQualifiedName="Type, Assembly, Version=..., ...">.
    // Match the type name (ordinal) and the assembly simple name (ignore case); ignore version, culture and key.
    public static bool XamlCallsActivity(string? xaml, string? typeName, string? assemblyName)
    {
        var identity = ClrTypeIdentity(typeName);
        if (identity.Length == 0 || string.IsNullOrEmpty(xaml))
            return false;

        var assembly = assemblyName?.Trim() ?? "";
        var settings = new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            IgnoreComments = true,
            IgnoreProcessingInstructions = true,
        };

        try
        {
            using var reader = XmlReader.Create(new StringReader(xaml), settings);
            while (reader.Read())
            {
                if (reader.NodeType != XmlNodeType.Element || reader.LocalName != "ActivityReference")
                    continue;

                if (ReferenceMatches(reader.GetAttribute("AssemblyQualifiedName"), identity, assembly))
                    return true;
            }
        }
        catch (XmlException)
        {
            return false;
        }

        return false;
    }

    private static bool ReferenceMatches(string? assemblyQualifiedName, string identity, string assembly)
    {
        if (string.IsNullOrEmpty(assemblyQualifiedName))
            return false;

        var parts = assemblyQualifiedName.Split(',');
        if (!string.Equals(parts[0].Trim(), identity, StringComparison.Ordinal))
            return false;

        if (assembly.Length == 0)
            return true;

        return parts.Length > 1 && string.Equals(parts[1].Trim(), assembly, StringComparison.OrdinalIgnoreCase);
    }
}
