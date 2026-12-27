using System.ServiceModel;
using System.Xml.Linq;
using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.Fetch;

/// <param name="Total">Records that match the query.</param>
/// <param name="More">True when counting stopped at <paramref name="Total"/> and more records match.</param>
public sealed record FetchMatches(int Total, bool More);

/// <summary>
/// Counts every record a FetchXML query matches, whatever its top, count or page returns.
/// </summary>
public static class FetchMatchCount
{
    /// <summary>Dataverse does not aggregate more records than this, so counting stops here.</summary>
    public const int Limit = 50_000;

    private const int PageSize = 5_000;
    private const string Alias = "matches";
    private const int AggregateQueryRecordLimit = unchecked((int)0x8004E023);

    private static readonly string[] SelectionElements = ["attribute", "all-attributes", "no-attrs", "order"];

    /// <summary>The fetch options that affect which records match or how they are read. The rest is about the page.</summary>
    private static readonly string[] KeptOptions = ["version", "mapping", "no-lock", "datasource", "options"];

    /// <summary>The total when one page already holds every match, or null when it has to be counted.</summary>
    public static int? FromPage(string fetchXml, int rows, bool moreRecords)
    {
        var fetch = XElement.Parse(fetchXml);
        if (moreRecords || fetch.Attribute("paging-cookie") is not null) return null;
        if ((string?)fetch.Attribute("page") is { } page && page.Trim() != "1") return null;
        return fetch.Attribute("top") is { } top && !(int.TryParse(top.Value, out var limit) && rows < limit) ? null : rows;
    }

    public static async Task<FetchMatches> CountAsync(
        IOrganizationServiceAsync2 service, string fetchXml, string primaryId, CancellationToken ct)
    {
        if (BuildAggregate(fetchXml, primaryId) is { } aggregate)
        {
            try
            {
                var result = await service.RetrieveMultipleAsync(new FetchExpression(aggregate), ct);
                var value = result.Entities.FirstOrDefault()?.GetAttributeValue<AliasedValue>(Alias)?.Value;
                return new FetchMatches(Convert.ToInt32(value ?? 0), false);
            }
            catch (FaultException<OrganizationServiceFault> ex) when (ex.Detail?.ErrorCode == AggregateQueryRecordLimit)
            {
                return new FetchMatches(Limit, true);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Aggregates are off on some on-premises servers and unsupported by some tables.
                // Paging below reports any other error.
            }
        }

        var total = 0;
        string? cookie = null;
        for (var page = 1; ; page++)
        {
            var result = await service.RetrieveMultipleAsync(new FetchExpression(BuildPage(fetchXml, primaryId, page, cookie)), ct);
            total += result.Entities.Count;
            if (!result.MoreRecords) return new FetchMatches(total, false);
            if (total >= Limit) return new FetchMatches(total, true);
            cookie = result.PagingCookie;
        }
    }

    /// <summary>
    /// The query as a count, or null when a count would be wrong: a distinct query that also
    /// returns joined columns can return one record several times.
    /// </summary>
    public static string? BuildAggregate(string fetchXml, string primaryId)
    {
        var fetch = XElement.Parse(fetchXml);
        var distinct = FetchKeyColumns.IsTrue(fetch.Attribute("distinct"));
        if (distinct && SelectsJoinedColumns(fetch)) return null;

        KeepMatchingOnly(fetch);
        fetch.SetAttributeValue("aggregate", "true");
        var count = new XElement("attribute",
            new XAttribute("name", primaryId),
            new XAttribute("alias", Alias),
            new XAttribute("aggregate", distinct ? "countcolumn" : "count"));
        if (distinct) count.SetAttributeValue("distinct", "true");
        fetch.Element("entity")!.AddFirst(count);
        return fetch.ToString(SaveOptions.DisableFormatting);
    }

    /// <summary>One page of the matching records. A distinct query keeps its columns, which decide its rows.</summary>
    public static string BuildPage(string fetchXml, string primaryId, int page, string? cookie)
    {
        var fetch = XElement.Parse(fetchXml);
        if (FetchKeyColumns.IsTrue(fetch.Attribute("distinct")))
        {
            fetch.Attributes().Where(option => option.Name != "distinct" && !KeptOptions.Contains(option.Name.LocalName)).Remove();
        }
        else
        {
            KeepMatchingOnly(fetch);
            fetch.Element("entity")!.AddFirst(new XElement("attribute", new XAttribute("name", primaryId)));
        }
        fetch.SetAttributeValue("page", page);
        fetch.SetAttributeValue("count", PageSize);
        if (!string.IsNullOrEmpty(cookie)) fetch.SetAttributeValue("paging-cookie", cookie);
        return fetch.ToString(SaveOptions.DisableFormatting);
    }

    private static void KeepMatchingOnly(XElement fetch)
    {
        fetch.Attributes().Where(option => !KeptOptions.Contains(option.Name.LocalName)).Remove();
        fetch.Descendants().Where(element => SelectionElements.Contains(element.Name.LocalName)).Remove();
    }

    private static bool SelectsJoinedColumns(XElement fetch) => fetch.Descendants("link-entity")
        .Any(link => link.Elements().Any(element => element.Name.LocalName is "attribute" or "all-attributes"));
}
