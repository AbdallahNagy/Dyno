using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.ManyToManyMigration;

/// <summary>One association pair, with display names when the query asked for them.</summary>
public sealed record NamedPair(Guid Id1, string? Name1, Guid Id2, string? Name2);

public sealed record PairPage(IReadOnlyList<NamedPair> Pairs, string? PagingCookie, bool MoreRecords);

/// <summary>Reads association pairs and the target lookups the plan and the run share.</summary>
public static class ManyToManyReader
{
    public const int RunPageSize = 5000;
    public const int IdLookupChunkSize = 200;

    public static async Task<PairPage> PreviewPageAsync(
        IManyToManyClient client,
        ManyToManyRelationshipInfo relationship,
        string? filter1,
        string? filter2,
        int page,
        int pageSize,
        string? pagingCookie,
        CancellationToken ct = default)
    {
        var fetch = ManyToManyFetchXml.BuildPairs(
            relationship, filter1, filter2, page, pageSize, pagingCookie, includeNames: true);
        var result = await client.RetrieveMultipleAsync(new FetchExpression(fetch), ct);
        return new PairPage(
            result.Entities.Select(e => ReadPair(e, relationship, includeNames: true)).ToList(),
            result.PagingCookie,
            result.MoreRecords);
    }

    public static async IAsyncEnumerable<IReadOnlyList<NamedPair>> PagesAsync(
        IManyToManyClient client,
        ManyToManyRelationshipInfo relationship,
        string? filter1,
        string? filter2,
        int pageSize,
        bool includeNames,
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct = default)
    {
        var page = 1;
        string? pagingCookie = null;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            var fetch = ManyToManyFetchXml.BuildPairs(
                relationship, filter1, filter2, page, pageSize, pagingCookie, includeNames);
            var result = await client.RetrieveMultipleAsync(new FetchExpression(fetch), ct);
            yield return result.Entities.Select(e => ReadPair(e, relationship, includeNames)).ToList();
            if (!result.MoreRecords) yield break;
            pagingCookie = result.PagingCookie;
            page++;
        }
    }

    public static async Task<int> CountAsync(
        IManyToManyClient client,
        ManyToManyRelationshipInfo relationship,
        string? filter1,
        string? filter2,
        CancellationToken ct = default)
    {
        var count = 0;
        await foreach (var page in PagesAsync(client, relationship, filter1, filter2, RunPageSize, includeNames: false, ct))
            count += page.Count;
        return count;
    }

    public static async Task<HashSet<Guid>> ExistingIdsAsync(
        IManyToManyClient client,
        SideInfo table,
        IReadOnlyCollection<Guid> ids,
        CancellationToken ct = default)
    {
        var existing = new HashSet<Guid>();
        foreach (var chunk in ids.Distinct().Chunk(IdLookupChunkSize))
        {
            var fetch = ManyToManyFetchXml.BuildExistingIds(table.LogicalName, table.PrimaryIdAttribute, chunk);
            var result = await client.RetrieveMultipleAsync(new FetchExpression(fetch), ct);
            existing.UnionWith(result.Entities.Select(e => e.Id));
        }
        return existing;
    }

    public static async Task<HashSet<AssociationPair>> ExistingLinksAsync(
        IManyToManyClient client,
        ManyToManyRelationshipInfo relationship,
        IReadOnlyCollection<Guid> ids1,
        IReadOnlyCollection<Guid> ids2,
        CancellationToken ct = default)
    {
        var links = new HashSet<AssociationPair>();
        await AddLinksAsync(client, relationship, ids1, ids2, links, ct);
        if (relationship.IsSelfReferential)
            await AddLinksAsync(client, relationship, ids2, ids1, links, ct);
        return links;
    }

    /// <summary>
    /// What a run would do with each pair in the target: associate it, skip it as already linked, or skip it
    /// because a record is missing. Pairs are checked in chunks, so any number can be passed.
    /// </summary>
    public static async Task<Dictionary<AssociationPair, PairClassification>> ClassifyAsync(
        IManyToManyClient target,
        ManyToManyRelationshipInfo relationship,
        IReadOnlyCollection<AssociationPair> pairs,
        CancellationToken ct = default)
    {
        var result = new Dictionary<AssociationPair, PairClassification>();
        foreach (var chunk in pairs.Distinct().Chunk(IdLookupChunkSize))
        {
            var ids1 = chunk.Select(p => p.Id1).ToList();
            var ids2 = chunk.Select(p => p.Id2).ToList();
            HashSet<Guid> existing1;
            HashSet<Guid> existing2;
            if (relationship.IsSelfReferential)
            {
                existing1 = await ExistingIdsAsync(target, relationship.Entity1, ids1.Concat(ids2).Distinct().ToList(), ct);
                existing2 = existing1;
            }
            else
            {
                existing1 = await ExistingIdsAsync(target, relationship.Entity1, ids1, ct);
                existing2 = await ExistingIdsAsync(target, relationship.Entity2, ids2, ct);
            }

            var existingLinks = await ExistingLinksAsync(target, relationship, ids1, ids2, ct);
            foreach (var pair in chunk)
                result[pair] = ManyToManyPlan.Classify(pair, existing1, existing2, existingLinks, relationship.IsSelfReferential);
        }
        return result;
    }

    public static async Task<HashSet<AssociationPair>> AllPairKeysAsync(
        IManyToManyClient client,
        ManyToManyRelationshipInfo relationship,
        string? filter1,
        string? filter2,
        CancellationToken ct = default)
    {
        var keys = new HashSet<AssociationPair>();
        await foreach (var page in PagesAsync(client, relationship, filter1, filter2, RunPageSize, includeNames: false, ct))
        {
            foreach (var pair in page)
                keys.Add(new AssociationPair(pair.Id1, pair.Id2).Key(relationship.IsSelfReferential));
        }
        return keys;
    }

    public static async Task<List<NamedPair>> AllPairsAsync(
        IManyToManyClient client,
        ManyToManyRelationshipInfo relationship,
        string? filter1,
        string? filter2,
        bool includeNames,
        CancellationToken ct = default)
    {
        var pairs = new List<NamedPair>();
        await foreach (var page in PagesAsync(client, relationship, filter1, filter2, RunPageSize, includeNames, ct))
            pairs.AddRange(page);
        return pairs;
    }

    public static async Task<Dictionary<Guid, string?>> NamesAsync(
        IManyToManyClient client,
        SideInfo table,
        IReadOnlyCollection<Guid> ids,
        CancellationToken ct = default)
    {
        var names = new Dictionary<Guid, string?>();
        if (ids.Count == 0) return names;
        var nameAttribute = table.PrimaryNameAttribute ?? table.PrimaryIdAttribute;
        foreach (var chunk in ids.Distinct().Chunk(IdLookupChunkSize))
        {
            var condition = string.Join("", chunk.Select(id => $"<value>{id}</value>"));
            var fetch =
                $"<fetch><entity name=\"{table.LogicalName}\">" +
                $"<attribute name=\"{table.PrimaryIdAttribute}\" />" +
                $"<attribute name=\"{nameAttribute}\" />" +
                $"<filter><condition attribute=\"{table.PrimaryIdAttribute}\" operator=\"in\">{condition}</condition></filter>" +
                $"</entity></fetch>";
            var result = await client.RetrieveMultipleAsync(new FetchExpression(fetch), ct);
            foreach (var row in result.Entities)
            {
                names[row.Id] = table.PrimaryNameAttribute is null
                    ? row.Id.ToString()
                    : row.GetAttributeValue<object>(table.PrimaryNameAttribute)?.ToString();
            }
        }
        return names;
    }

    private static async Task AddLinksAsync(
        IManyToManyClient client,
        ManyToManyRelationshipInfo relationship,
        IReadOnlyCollection<Guid> ids1,
        IReadOnlyCollection<Guid> ids2,
        HashSet<AssociationPair> links,
        CancellationToken ct)
    {
        if (ids1.Count == 0 || ids2.Count == 0) return;
        foreach (var chunk1 in ids1.Distinct().Chunk(IdLookupChunkSize))
        {
            foreach (var chunk2 in ids2.Distinct().Chunk(IdLookupChunkSize))
            {
                var fetch = ManyToManyFetchXml.BuildExistingLinks(relationship, chunk1, chunk2);
                var result = await client.RetrieveMultipleAsync(new FetchExpression(fetch), ct);
                foreach (var row in result.Entities)
                {
                    var pair = ReadIds(row, relationship);
                    links.Add(pair.Key(relationship.IsSelfReferential));
                }
            }
        }
    }

    internal static NamedPair ReadPair(Entity row, ManyToManyRelationshipInfo relationship, bool includeNames)
    {
        var ids = ReadIds(row, relationship);
        if (!includeNames) return new NamedPair(ids.Id1, null, ids.Id2, null);
        return new NamedPair(
            ids.Id1,
            Name(row, ManyToManyFetchXml.Name1Alias, ids.Id1, relationship.Entity1),
            ids.Id2,
            Name(row, ManyToManyFetchXml.Name2Alias, ids.Id2, relationship.Entity2));
    }

    internal static AssociationPair ReadIds(Entity row, ManyToManyRelationshipInfo relationship) =>
        new(ReadId(row, relationship.Entity1IntersectAttribute), ReadId(row, relationship.Entity2IntersectAttribute));

    private static Guid ReadId(Entity row, string attribute)
    {
        if (!row.Contains(attribute)) return Guid.Empty;
        return row[attribute] switch
        {
            Guid guid => guid,
            EntityReference reference => reference.Id,
            AliasedValue { Value: Guid guid } => guid,
            AliasedValue { Value: EntityReference reference } => reference.Id,
            string text when Guid.TryParse(text, out var parsed) => parsed,
            _ => Guid.Empty,
        };
    }

    private static string? Name(Entity row, string alias, Guid id, SideInfo table)
    {
        if (table.PrimaryNameAttribute is null) return id.ToString();
        var value = row.GetAttributeValue<AliasedValue>(alias)?.Value ?? row.GetAttributeValue<object>(alias);
        return value?.ToString() ?? id.ToString();
    }
}
