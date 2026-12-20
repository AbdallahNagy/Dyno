using System.Reflection;
using System.ServiceModel;
using System.Xml.Linq;
using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Metadata.Query;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.ManyToManyMigration;

namespace Dyno.Api.Tests.Tools.ManyToManyMigration.Support;

/// <summary>
/// One Dataverse environment in memory. It answers the requests Many-to-Many Migration sends:
/// relationship metadata, table metadata, paged intersect reads, id lookups, and associate/disassociate.
/// User filters are applied as equality conditions on the linked tables when present.
/// </summary>
public sealed class FakeManyToManyDataverse : IManyToManyClient
{
    private readonly Dictionary<string, FakeTable> _tables = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, ManyToManyRelationshipMetadata> _relationships = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<FakeLink> _links = [];

    public string Environment { get; init; } = "the target";

    public HashSet<(Guid Id1, Guid Id2)> FailingPairs { get; } = [];

    public HashSet<(Guid Id1, Guid Id2)> DuplicatePairs { get; } = [];

    public Exception? FailDispose { get; set; }

    public Exception? FailEverything { get; set; }

    public int Closes { get; private set; }

    public List<string> Fetches { get; } = [];

    public List<OrganizationRequest> Writes { get; } = [];

    public List<AssociateRequest> Associates { get; } = [];

    public List<DisassociateRequest> Disassociates { get; } = [];

    public FakeManyToManyDataverse AddTable(string logicalName, string primaryId, string? primaryName, string? displayName = null)
    {
        _tables[logicalName] = new FakeTable(logicalName, primaryId, primaryName, displayName ?? logicalName);
        return this;
    }

    public FakeManyToManyDataverse AddRecord(string table, Guid id, string? name = null, params (string Attribute, object? Value)[] values)
    {
        var row = Table(table);
        var entity = new Entity(table, id) { [row.PrimaryId] = id };
        if (row.PrimaryName is not null && name is not null) entity[row.PrimaryName] = name;
        foreach (var (attribute, value) in values) entity[attribute] = value;
        row.Rows.Add(entity);
        return this;
    }

    public FakeManyToManyDataverse AddRelationship(
        string schemaName,
        string entity1,
        string entity2,
        string intersect,
        string attr1,
        string attr2,
        bool isCustom = false,
        bool isManaged = false)
    {
        var metadata = new ManyToManyRelationshipMetadata
        {
            SchemaName = schemaName,
            Entity1LogicalName = entity1,
            Entity2LogicalName = entity2,
            IntersectEntityName = intersect,
            Entity1IntersectAttribute = attr1,
            Entity2IntersectAttribute = attr2,
            IsCustomRelationship = isCustom,
        };
        SetProperty(metadata, nameof(RelationshipMetadataBase.IsManaged), isManaged);
        SetProperty(metadata, nameof(RelationshipMetadataBase.RelationshipType), RelationshipType.ManyToManyRelationship);
        _relationships[schemaName] = metadata;
        return this;
    }

    public FakeManyToManyDataverse AddLink(string schemaName, Guid id1, Guid id2)
    {
        _links.Add(new FakeLink(schemaName, id1, id2));
        return this;
    }

    public bool HasLink(string schemaName, Guid id1, Guid id2, bool selfReferential = false) =>
        _links.Any(l => l.SchemaName.Equals(schemaName, StringComparison.OrdinalIgnoreCase) &&
                        Matches(l, id1, id2, selfReferential));

    public IReadOnlyList<FakeLink> Links => _links;

    public IOrganizationServiceAsync2 AsService() => ServiceProxy.Create(this);

    public Task<EntityCollection> RetrieveMultipleAsync(QueryBase query, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        ThrowIfFailing();
        var fetchXml = ((FetchExpression)query).Query;
        Fetches.Add(fetchXml);
        var fetch = XElement.Parse(fetchXml);
        var entity = fetch.Element("entity")!;
        var entityName = (string)entity.Attribute("name")!;

        if (_tables.TryGetValue(entityName, out var table))
            return Task.FromResult(QueryTable(table, entity, fetch));

        var relationship = _relationships.Values.FirstOrDefault(r =>
            string.Equals(r.IntersectEntityName, entityName, StringComparison.OrdinalIgnoreCase));
        if (relationship is null)
            throw Fault($"Could not find entity '{entityName}'.");

        return Task.FromResult(QueryIntersect(relationship, entity, fetch));
    }

    public Task<OrganizationResponse> ExecuteAsync(OrganizationRequest request, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        ThrowIfFailing();
        return Task.FromResult(request switch
        {
            RetrieveMetadataChangesRequest metadata => MetadataChanges(metadata),
            RetrieveRelationshipRequest retrieve => RetrieveRelationship(retrieve),
            RetrieveEntityRequest entity => RetrieveEntity(entity),
            ExecuteMultipleRequest multiple => ExecuteMultiple(multiple),
            AssociateRequest associate => ApplyAssociate(associate),
            DisassociateRequest disassociate => ApplyDisassociate(disassociate),
            _ => throw new NotSupportedException(request.GetType().Name),
        });
    }

    private EntityCollection QueryTable(FakeTable table, XElement entity, XElement fetch)
    {
        var rows = table.Rows.AsEnumerable();
        var lookup = entity.Descendants("condition").FirstOrDefault(c => (string?)c.Attribute("operator") == "in");
        if (lookup is not null)
        {
            var ids = lookup.Elements("value").Select(v => Guid.Parse(v.Value)).ToHashSet();
            rows = rows.Where(r => ids.Contains(r.Id));
        }

        var page = (int?)fetch.Attribute("page") ?? 1;
        var size = (int?)fetch.Attribute("count") ?? 5000;
        var list = rows.ToList();
        var slice = list.Skip((page - 1) * size).Take(size).ToList();
        return new EntityCollection(slice)
        {
            MoreRecords = list.Count > page * size,
            PagingCookie = $"<cookie page=\"{page}\" />",
        };
    }

    private EntityCollection QueryIntersect(ManyToManyRelationshipMetadata relationship, XElement entity, XElement fetch)
    {
        IEnumerable<FakeLink> links = _links.Where(l =>
            l.SchemaName.Equals(relationship.SchemaName, StringComparison.OrdinalIgnoreCase));

        foreach (var condition in entity.Elements("filter").Descendants("condition")
                     .Where(c => (string?)c.Attribute("operator") == "in"))
        {
            var attribute = (string)condition.Attribute("attribute")!;
            var ids = condition.Elements("value").Select(v => Guid.Parse(v.Value)).ToHashSet();
            links = links.Where(l => ids.Contains(IdOf(l, relationship, attribute)));
        }

        foreach (var link in entity.Elements("link-entity"))
            links = links.Where(l => MatchesLink(l, relationship, link));

        var page = (int?)fetch.Attribute("page") ?? 1;
        var size = (int?)fetch.Attribute("count") ?? 5000;
        var list = links.ToList();
        var slice = list.Skip((page - 1) * size).Take(size)
            .Select(l => ProjectLink(l, relationship, entity))
            .ToList();
        return new EntityCollection(slice)
        {
            MoreRecords = list.Count > page * size,
            PagingCookie = $"<cookie page=\"{page}\" />",
        };
    }

    private bool MatchesLink(FakeLink link, ManyToManyRelationshipMetadata relationship, XElement linkEntity)
    {
        var alias = (string?)linkEntity.Attribute("alias");
        var to = (string?)linkEntity.Attribute("to");
        var tableName = (string?)linkEntity.Attribute("name");
        if (tableName is null || to is null) return true;
        var id = IdOf(link, relationship, to);
        if (!_tables.TryGetValue(tableName, out var table)) return false;
        var record = table.Rows.FirstOrDefault(r => r.Id == id);
        if (record is null) return false;

        foreach (var condition in linkEntity.Elements("filter").Descendants("condition"))
        {
            var attribute = (string?)condition.Attribute("attribute");
            var value = (string?)condition.Attribute("value");
            if (attribute is null) continue;
            var actual = record.Contains(attribute) ? record[attribute]?.ToString() : null;
            if (!string.Equals(actual, value, StringComparison.OrdinalIgnoreCase))
                return false;
        }

        _ = alias;
        return true;
    }

    private Entity ProjectLink(FakeLink link, ManyToManyRelationshipMetadata relationship, XElement entity)
    {
        var row = new Entity(relationship.IntersectEntityName!)
        {
            [relationship.Entity1IntersectAttribute!] = link.Id1,
            [relationship.Entity2IntersectAttribute!] = link.Id2,
        };

        foreach (var linkEntity in entity.Elements("link-entity"))
        {
            var alias = (string?)linkEntity.Attribute("alias") ?? "";
            var to = (string?)linkEntity.Attribute("to");
            var tableName = (string?)linkEntity.Attribute("name");
            if (to is null || tableName is null || !_tables.TryGetValue(tableName, out var table)) continue;
            var id = IdOf(link, relationship, to);
            var record = table.Rows.FirstOrDefault(r => r.Id == id);
            foreach (var attribute in linkEntity.Elements("attribute"))
            {
                var name = (string)attribute.Attribute("name")!;
                var attrAlias = (string?)attribute.Attribute("alias") ?? $"{alias}.{name}";
                object? value = record is null
                    ? null
                    : record.Contains(name) ? record[name] : name == table.PrimaryId ? id : null;
                row[attrAlias] = new AliasedValue(tableName, name, value);
            }
        }

        return row;
    }

    private static Guid IdOf(FakeLink link, ManyToManyRelationshipMetadata relationship, string attribute) =>
        string.Equals(attribute, relationship.Entity2IntersectAttribute, StringComparison.OrdinalIgnoreCase)
            ? link.Id2
            : link.Id1;

    private OrganizationResponse MetadataChanges(RetrieveMetadataChangesRequest request)
    {
        var collection = new EntityMetadataCollection();
        foreach (var table in _tables.Values)
        {
            var metadata = TableMetadata(table);
            var relationships = _relationships.Values
                .Where(r =>
                    string.Equals(r.Entity1LogicalName, table.LogicalName, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(r.Entity2LogicalName, table.LogicalName, StringComparison.OrdinalIgnoreCase))
                .ToArray();
            SetProperty(metadata, nameof(EntityMetadata.ManyToManyRelationships), relationships);
            collection.Add(metadata);
        }

        var response = new RetrieveMetadataChangesResponse();
        response.Results["EntityMetadata"] = collection;
        _ = request;
        return response;
    }

    private OrganizationResponse RetrieveRelationship(RetrieveRelationshipRequest request)
    {
        if (request.Name is null || !_relationships.TryGetValue(request.Name, out var metadata))
            throw Fault($"Could not find relationship '{request.Name}'.", unchecked((int)0x80040217));
        var response = new RetrieveRelationshipResponse();
        response.Results["RelationshipMetadata"] = metadata;
        return response;
    }

    private OrganizationResponse RetrieveEntity(RetrieveEntityRequest request)
    {
        if (!_tables.TryGetValue(request.LogicalName, out var table))
            throw Fault($"Could not find entity '{request.LogicalName}'.", unchecked((int)0x80040217));
        var response = new RetrieveEntityResponse();
        response.Results["EntityMetadata"] = TableMetadata(table);
        return response;
    }

    private ExecuteMultipleResponse ExecuteMultiple(ExecuteMultipleRequest multiple)
    {
        var items = new ExecuteMultipleResponseItemCollection();
        for (var i = 0; i < multiple.Requests.Count; i++)
        {
            var request = multiple.Requests[i];
            Writes.Add(request);
            OrganizationServiceFault? fault = null;
            try
            {
                switch (request)
                {
                    case AssociateRequest associate:
                        ApplyAssociate(associate);
                        break;
                    case DisassociateRequest disassociate:
                        ApplyDisassociate(disassociate);
                        break;
                    default:
                        fault = new OrganizationServiceFault { Message = $"Unsupported request {request.GetType().Name}." };
                        break;
                }
            }
            catch (FaultException<OrganizationServiceFault> ex)
            {
                fault = ex.Detail;
            }

            items.Add(new ExecuteMultipleResponseItem { RequestIndex = i, Fault = fault });
        }

        var response = new ExecuteMultipleResponse();
        response.Results["Responses"] = items;
        response.Results["IsFaulted"] = items.Any(item => item.Fault is not null);
        return response;
    }

    private OrganizationResponse ApplyAssociate(AssociateRequest request)
    {
        Associates.Add(request);
        var schema = request.Relationship.SchemaName;
        var id1 = request.Target.Id;
        var id2 = request.RelatedEntities[0].Id;
        if (FailingPairs.Contains((id1, id2)))
            throw Fault("Association rejected.");
        var self = IsSelf(schema);
        if (DuplicatePairs.Contains((id1, id2)) || HasLink(schema, id1, id2, self))
            throw Fault("Cannot insert duplicate key.", unchecked((int)0x80040237));
        _links.Add(new FakeLink(schema, id1, id2));
        return new AssociateResponse();
    }

    private OrganizationResponse ApplyDisassociate(DisassociateRequest request)
    {
        Disassociates.Add(request);
        var schema = request.Relationship.SchemaName;
        var id1 = request.Target.Id;
        var id2 = request.RelatedEntities[0].Id;
        if (FailingPairs.Contains((id1, id2)))
            throw Fault("Disassociation rejected.");
        var self = IsSelf(schema);
        _links.RemoveAll(l => l.SchemaName.Equals(schema, StringComparison.OrdinalIgnoreCase) && Matches(l, id1, id2, self));
        return new DisassociateResponse();
    }

    private bool IsSelf(string schema) =>
        _relationships.TryGetValue(schema, out var relationship) &&
        string.Equals(relationship.Entity1LogicalName, relationship.Entity2LogicalName, StringComparison.OrdinalIgnoreCase);

    private static bool Matches(FakeLink link, Guid id1, Guid id2, bool selfReferential) =>
        (link.Id1 == id1 && link.Id2 == id2) ||
        (selfReferential && link.Id1 == id2 && link.Id2 == id1);

    private FakeTable Table(string logicalName) =>
        _tables.TryGetValue(logicalName, out var table)
            ? table
            : throw new InvalidOperationException($"Unknown table {logicalName}");

    private static EntityMetadata TableMetadata(FakeTable table)
    {
        var metadata = new EntityMetadata { LogicalName = table.LogicalName };
        SetProperty(metadata, nameof(EntityMetadata.PrimaryIdAttribute), table.PrimaryId);
        SetProperty(metadata, nameof(EntityMetadata.PrimaryNameAttribute), table.PrimaryName);
        metadata.DisplayName = new Label(table.DisplayName, 1033);
        return metadata;
    }

    private void ThrowIfFailing()
    {
        if (FailEverything is not null) throw FailEverything;
    }

    private static FaultException<OrganizationServiceFault> Fault(string message, int code = 0) =>
        new(new OrganizationServiceFault { Message = message, ErrorCode = code }, message);

    private static void SetProperty(object target, string name, object? value) =>
        target.GetType().GetProperty(name, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)!
            .SetValue(target, value);

    public void NoteClosed()
    {
        Closes++;
        if (FailDispose is not null) throw FailDispose;
    }

    public interface IDisposableService : IOrganizationServiceAsync2, IDisposable;

    public class ServiceProxy : DispatchProxy
    {
        private FakeManyToManyDataverse _fake = null!;

        public static IOrganizationServiceAsync2 Create(FakeManyToManyDataverse fake)
        {
            var proxy = DispatchProxy.Create<IDisposableService, ServiceProxy>();
            ((ServiceProxy)(object)proxy)._fake = fake;
            return proxy;
        }

        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            var ct = args?.OfType<CancellationToken>().FirstOrDefault() ?? default;
            if (method!.Name == nameof(IDisposable.Dispose))
            {
                _fake.NoteClosed();
                return null;
            }

            return method.Name switch
            {
                "RetrieveMultipleAsync" => _fake.RetrieveMultipleAsync((QueryBase)args![0]!, ct),
                "ExecuteAsync" => _fake.ExecuteAsync((OrganizationRequest)args![0]!, ct),
                "RetrieveMultiple" => _fake.RetrieveMultipleAsync((QueryBase)args![0]!, ct).GetAwaiter().GetResult(),
                "Execute" => _fake.ExecuteAsync((OrganizationRequest)args![0]!, ct).GetAwaiter().GetResult(),
                _ => throw new NotSupportedException(method.Name),
            };
        }
    }

    private sealed class FakeTable(string logicalName, string primaryId, string? primaryName, string displayName)
    {
        public string LogicalName { get; } = logicalName;
        public string PrimaryId { get; } = primaryId;
        public string? PrimaryName { get; } = primaryName;
        public string DisplayName { get; } = displayName;
        public List<Entity> Rows { get; } = [];
    }
}

public sealed record FakeLink(string SchemaName, Guid Id1, Guid Id2);
