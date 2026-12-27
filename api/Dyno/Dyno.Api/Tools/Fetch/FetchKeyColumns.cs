using System.Xml.Linq;
using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Metadata.Query;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.Fetch;

/// <summary>A table's key columns, and the display name of each column the user can read.</summary>
public sealed record FetchTable(string? PrimaryId, string? PrimaryName, IReadOnlyDictionary<string, string> Labels);

/// <param name="FetchXml">The query to run.</param>
/// <param name="Columns">Result keys to show, in order; null shows every column the query returns, whose rows are not records.</param>
/// <param name="Labels">Column headers by result key. A key without one has no display name.</param>
public sealed record FetchKeyColumnsPlan(
    string FetchXml,
    IReadOnlyList<string>? Columns,
    IReadOnlyDictionary<string, string> Labels);

/// <summary>
/// FetchXML Tester shows three columns for a record: its primary column, its ID and Created On.
/// The query keeps its own columns, so a wrong column name still fails, and gets the missing ones added.
/// </summary>
public static class FetchKeyColumns
{
    private const string CreatedOn = "createdon";

    public static FetchKeyColumnsPlan Apply(string fetchXml, FetchTable table)
    {
        var fetch = XElement.Parse(fetchXml);
        var entity = fetch.Element("entity")!;
        if (!ReturnsRecords(fetch, entity, table))
            return new FetchKeyColumnsPlan(fetchXml, null, table.Labels);

        var columns = new List<string>();
        var labels = new Dictionary<string, string>();
        var added = false;
        foreach (var name in new[] { table.PrimaryName, table.PrimaryId, CreatedOn })
        {
            if (name is null || !table.Labels.TryGetValue(name, out var label)) continue;
            var selected = Selected(entity, name);
            var key = (string?)selected?.Attribute("alias") ?? name;
            if (columns.Contains(key)) continue;
            if (selected is null && entity.Element("all-attributes") is null)
            {
                entity.Add(new XElement("attribute", new XAttribute("name", name)));
                added = true;
            }
            columns.Add(key);
            labels[key] = label;
        }

        if (columns.Count == 0) return new FetchKeyColumnsPlan(fetchXml, null, table.Labels);
        if (!added) return new FetchKeyColumnsPlan(fetchXml, columns, labels);
        entity.Elements("no-attrs").Remove();
        return new FetchKeyColumnsPlan(fetch.ToString(SaveOptions.DisableFormatting), columns, labels);
    }

    /// <summary>Reads the table's metadata, or null when it does not exist. The query then reports that itself.</summary>
    public static async Task<FetchTable?> LoadAsync(IOrganizationServiceAsync2 service, string fetchXml, CancellationToken ct)
    {
        var name = (string?)XElement.Parse(fetchXml).Element("entity")?.Attribute("name");
        if (string.IsNullOrWhiteSpace(name)) return null;

        var criteria = new MetadataFilterExpression(LogicalOperator.And);
        criteria.Conditions.Add(new MetadataConditionExpression("LogicalName", MetadataConditionOperator.Equals, name));
        var response = (RetrieveMetadataChangesResponse)await service.ExecuteAsync(new RetrieveMetadataChangesRequest
        {
            Query = new EntityQueryExpression
            {
                Criteria = criteria,
                Properties = new MetadataPropertiesExpression("PrimaryIdAttribute", "PrimaryNameAttribute", "Attributes"),
                AttributeQuery = new AttributeQueryExpression
                {
                    Properties = new MetadataPropertiesExpression("LogicalName", "DisplayName", "IsValidForRead"),
                },
            },
        }, ct);
        return response.EntityMetadata.Count == 0 ? null : FromMetadata(response.EntityMetadata[0]);
    }

    public static FetchTable FromMetadata(EntityMetadata metadata) => new(
        metadata.PrimaryIdAttribute,
        metadata.PrimaryNameAttribute,
        (metadata.Attributes ?? [])
            .Where(attribute => attribute.IsValidForRead != false)
            .ToDictionary(attribute => attribute.LogicalName, Label));

    /// <summary>
    /// Totals and distinct values are not records. Adding the ID to a distinct query would also
    /// change which rows it returns, unless the query already asks for it.
    /// </summary>
    private static bool ReturnsRecords(XElement fetch, XElement entity, FetchTable table)
    {
        if (IsTrue(fetch.Attribute("aggregate"))) return false;
        return !IsTrue(fetch.Attribute("distinct"))
            || entity.Element("all-attributes") is not null
            || (table.PrimaryId is not null && Selected(entity, table.PrimaryId) is not null);
    }

    private static XElement? Selected(XElement entity, string name) => entity.Elements("attribute").FirstOrDefault(
        attribute => string.Equals((string?)attribute.Attribute("name"), name, StringComparison.OrdinalIgnoreCase));

    internal static bool IsTrue(XAttribute? attribute) =>
        attribute is not null && (attribute.Value == "1" || attribute.Value.Equals("true", StringComparison.OrdinalIgnoreCase));

    private static string Label(AttributeMetadata attribute) =>
        attribute.DisplayName?.UserLocalizedLabel?.Label is { Length: > 0 } label ? label : attribute.LogicalName;
}
