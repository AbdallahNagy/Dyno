using System.Xml.Linq;

namespace Dyno.Api.Tools.ManyToManyMigration;

/// <summary>The entity-level filters and link-entity joins taken from a user's filter.</summary>
public sealed record ManyToManyFilter(IReadOnlyList<XElement> Filters, IReadOnlyList<XElement> LinkEntities)
{
    public XElement? CombinedFilter() => Filters.Count switch
    {
        0 => null,
        1 => new XElement(Filters[0]),
        _ => new XElement("filter", new XAttribute("type", "and"), Filters.Select(f => new XElement(f))),
    };
}

public static class ManyToManyFetchXml
{
    public const string Name1Alias = "e1name";
    public const string Name2Alias = "e2name";

    /// <summary>
    /// FetchXML that reads association pairs from the intersect entity. Filters on a side become inner
    /// link-entities. Preview also asks each side for its primary name.
    /// </summary>
    public static string BuildPairs(
        ManyToManyRelationshipInfo relationship,
        string? filter1,
        string? filter2,
        int? page = null,
        int? count = null,
        string? pagingCookie = null,
        bool includeNames = false)
    {
        var parsed1 = ParseFilter(filter1, relationship.Entity1.LogicalName);
        var parsed2 = ParseFilter(filter2, relationship.Entity2.LogicalName);

        var fetch = new XElement("fetch");
        if (page is not null) fetch.SetAttributeValue("page", page.Value);
        if (count is not null) fetch.SetAttributeValue("count", count.Value);
        if (pagingCookie is not null) fetch.SetAttributeValue("paging-cookie", pagingCookie);

        var entity = new XElement("entity", new XAttribute("name", relationship.IntersectEntity));
        entity.Add(new XElement("attribute", new XAttribute("name", relationship.Entity1IntersectAttribute)));
        entity.Add(new XElement("attribute", new XAttribute("name", relationship.Entity2IntersectAttribute)));

        AddSide(entity, relationship, side: 1, parsed1, includeNames);
        AddSide(entity, relationship, side: 2, parsed2, includeNames);

        fetch.Add(entity);
        return fetch.ToString(SaveOptions.DisableFormatting);
    }

    /// <summary>FetchXML that returns which of the given ids exist in the table.</summary>
    public static string BuildExistingIds(string table, string primaryId, IEnumerable<Guid> ids)
    {
        var condition = new XElement("condition",
            new XAttribute("attribute", primaryId),
            new XAttribute("operator", "in"));
        foreach (var id in ids)
            condition.Add(new XElement("value", id.ToString()));

        return new XElement("fetch",
            new XElement("entity",
                new XAttribute("name", table),
                new XElement("attribute", new XAttribute("name", primaryId)),
                new XElement("filter", condition)))
            .ToString(SaveOptions.DisableFormatting);
    }

    /// <summary>
    /// FetchXML that returns existing intersect rows whose two ids are in the given sets.
    /// Self-referential callers also query the reversed direction separately.
    /// </summary>
    public static string BuildExistingLinks(
        ManyToManyRelationshipInfo relationship,
        IEnumerable<Guid> ids1,
        IEnumerable<Guid> ids2)
    {
        var filter = new XElement("filter", new XAttribute("type", "and"),
            In(relationship.Entity1IntersectAttribute, ids1),
            In(relationship.Entity2IntersectAttribute, ids2));

        return new XElement("fetch",
            new XElement("entity",
                new XAttribute("name", relationship.IntersectEntity),
                new XElement("attribute", new XAttribute("name", relationship.Entity1IntersectAttribute)),
                new XElement("attribute", new XAttribute("name", relationship.Entity2IntersectAttribute)),
                filter))
            .ToString(SaveOptions.DisableFormatting);
    }

    /// <summary>
    /// Reads a filter given as &lt;filter&gt; and &lt;link-entity&gt; elements, or as full FetchXML for the entity.
    /// Columns and sort orders inside link-entities are dropped.
    /// </summary>
    public static ManyToManyFilter? ParseFilter(string? filterFragment, string entityLogicalName)
    {
        if (string.IsNullOrWhiteSpace(filterFragment))
            return null;

        var root = XElement.Parse($"<root>{filterFragment.Trim()}</root>");
        var children = root.Elements().ToList();

        if (children.Count == 1 && children[0].Name.LocalName == "fetch")
        {
            var entity = children[0]
                .Elements()
                .FirstOrDefault(e =>
                    e.Name.LocalName == "entity" &&
                    string.Equals((string?)e.Attribute("name"), entityLogicalName, StringComparison.OrdinalIgnoreCase));

            var fromFetch = entity is null ? null : FromElements(entity.Elements());
            if (fromFetch is null)
            {
                throw new ArgumentException(
                    $"The FetchXML filter must include a <filter> or <link-entity> for the '{entityLogicalName}' entity.");
            }

            return fromFetch;
        }

        if (children.Count > 0 && children.All(e => e.Name.LocalName is "filter" or "link-entity"))
            return FromElements(children);

        throw new ArgumentException(
            "Enter <filter> or <link-entity> elements, or paste full FetchXML that contains the matching entity.");
    }

    private static void AddSide(
        XElement entity,
        ManyToManyRelationshipInfo relationship,
        int side,
        ManyToManyFilter? filter,
        bool includeNames)
    {
        if (filter is null && !includeNames) return;

        var table = side == 1 ? relationship.Entity1 : relationship.Entity2;
        var to = side == 1 ? relationship.Entity1IntersectAttribute : relationship.Entity2IntersectAttribute;
        var alias = side == 1 ? "e1" : "e2";
        var link = new XElement("link-entity",
            new XAttribute("name", table.LogicalName),
            new XAttribute("from", table.PrimaryIdAttribute),
            new XAttribute("to", to),
            new XAttribute("link-type", "inner"),
            new XAttribute("alias", alias));

        if (includeNames)
        {
            var nameAttribute = table.PrimaryNameAttribute ?? table.PrimaryIdAttribute;
            link.Add(new XElement("attribute",
                new XAttribute("name", nameAttribute),
                new XAttribute("alias", side == 1 ? Name1Alias : Name2Alias)));
        }

        if (filter is not null)
        {
            var combined = filter.CombinedFilter();
            if (combined is not null) link.Add(combined);
            foreach (var nested in filter.LinkEntities)
                link.Add(new XElement(nested));
        }

        entity.Add(link);
    }

    private static XElement In(string attribute, IEnumerable<Guid> ids)
    {
        var condition = new XElement("condition",
            new XAttribute("attribute", attribute),
            new XAttribute("operator", "in"));
        foreach (var id in ids)
            condition.Add(new XElement("value", id.ToString()));
        return condition;
    }

    private static ManyToManyFilter? FromElements(IEnumerable<XElement> elements)
    {
        var list = elements.ToList();
        var filters = list.Where(e => e.Name.LocalName == "filter").Select(e => new XElement(e)).ToList();
        var links = list.Where(e => e.Name.LocalName == "link-entity").Select(CleanLink).ToList();
        return filters.Count == 0 && links.Count == 0 ? null : new ManyToManyFilter(filters, links);
    }

    private static XElement CleanLink(XElement link)
    {
        var copy = new XElement(link);
        copy.Descendants()
            .Where(e => e.Name.LocalName is "attribute" or "all-attributes" or "order")
            .ToList()
            .ForEach(e => e.Remove());
        return copy;
    }
}
