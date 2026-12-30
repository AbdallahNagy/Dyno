using System.Collections.Concurrent;
using MarkMpn.Sql4Cds.Engine;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Metadata.Query;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// The engine's cache, plus the names of every table. The engine only lists tables it has already loaded, so
/// without them nothing is suggested until a query has run.
/// </summary>
public sealed class SqlMetadataCache : AttributeMetadataCache, IAttributeMetadataCache
{
    private readonly IOrganizationService _service;
    private readonly ConcurrentQueue<Task> _loads = new();
    private readonly object _tablesGate = new();
    private EntityMetadata[]? _tables;

    public SqlMetadataCache(IOrganizationService service) : base(service)
    {
        _service = service;
        MetadataLoading += (_, e) => _loads.Enqueue(e.Task);
    }

    /// <summary>Every read of a table's columns that was started in the background, ended or not.</summary>
    public IReadOnlyCollection<Task> Loads => _loads.ToArray();

    /// <summary>Reads the names of every table, once.</summary>
    public void LoadTables()
    {
        lock (_tablesGate)
        {
            if (_tables is not null) return;
            var response = (RetrieveMetadataChangesResponse)_service.Execute(new RetrieveMetadataChangesRequest
            {
                Query = new EntityQueryExpression
                {
                    Criteria = new MetadataFilterExpression
                    {
                        Conditions = { new MetadataConditionExpression(nameof(EntityMetadata.IsPrivate), MetadataConditionOperator.Equals, false) },
                    },
                    Properties = new MetadataPropertiesExpression(
                        nameof(EntityMetadata.LogicalName),
                        nameof(EntityMetadata.DisplayName),
                        nameof(EntityMetadata.DataProviderId),
                        nameof(EntityMetadata.ObjectTypeCode)),
                },
            });
            _tables = [.. response.EntityMetadata];
        }
    }

    /// <summary>The tables that keep deleted records. Waits for the answer, unlike the engine's own suggestions.</summary>
    public string[] ReadRecycleBin()
    {
        try
        {
            return RecycleBinEntities ?? [];
        }
        catch (Exception)
        {
            // Older servers have none, and not everyone may read which tables it covers.
            ThrowIfStopped();
            return [];
        }
    }

    // The engine cannot be cancelled while it plans, but it asks for definitions all the time. Saying no here, before
    // its own cache sees the question, ends the planning and does not leave a table marked as unknown.

    EntityMetadata IAttributeMetadataCache.this[string name]
    {
        get
        {
            ThrowIfStopped();
            return this[name];
        }
    }

    EntityMetadata IAttributeMetadataCache.this[int otc]
    {
        get
        {
            ThrowIfStopped();
            return this[otc];
        }
    }

    bool IAttributeMetadataCache.TryGetValue(string logicalName, out EntityMetadata metadata)
    {
        ThrowIfStopped();
        return TryGetValue(logicalName, out metadata);
    }

    bool IAttributeMetadataCache.TryGetMinimalData(string logicalName, out EntityMetadata metadata)
    {
        ThrowIfStopped();
        return TryGetMinimalData(logicalName, out metadata);
    }

    IEnumerable<EntityMetadata> IAttributeMetadataCache.GetAllEntities()
    {
        ThrowIfStopped();
        return _tables ?? GetAllEntities();
    }

    private static void ThrowIfStopped() => SqlRunGuard.Current?.ThrowIfStopped();

    /// <summary>Which tables keep deleted records is only a suggestion; not being allowed to read it is not an error.</summary>
    string[] IAttributeMetadataCache.TryGetRecycleBinEntities()
    {
        try
        {
            return TryGetRecycleBinEntities();
        }
        catch (Exception)
        {
            return [];
        }
    }
}
