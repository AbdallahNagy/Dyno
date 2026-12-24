using System.ServiceModel;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Metadata.Query;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.ManyToManyMigration;

/// <summary>One table of an N:N relationship, with the attributes later queries need.</summary>
public sealed record SideInfo(string LogicalName, string DisplayName, string PrimaryIdAttribute, string? PrimaryNameAttribute);

/// <summary>One N:N relationship on one connection, with both tables' metadata.</summary>
public sealed record ManyToManyRelationshipInfo(
    string SchemaName,
    SideInfo Entity1,
    SideInfo Entity2,
    string IntersectEntity,
    string Entity1IntersectAttribute,
    string Entity2IntersectAttribute,
    bool IsCustom,
    bool IsManaged)
{
    public bool IsSelfReferential =>
        string.Equals(Entity1.LogicalName, Entity2.LogicalName, StringComparison.OrdinalIgnoreCase);

    public bool LinksSameTables(ManyToManyRelationshipInfo other) =>
        string.Equals(Entity1.LogicalName, other.Entity1.LogicalName, StringComparison.OrdinalIgnoreCase) &&
        string.Equals(Entity2.LogicalName, other.Entity2.LogicalName, StringComparison.OrdinalIgnoreCase);
}

/// <summary>The relationship is missing on this connection.</summary>
public sealed class RelationshipNotFoundException(string schemaName, string environment) : Exception(
    $"The relationship {schemaName} does not exist in {environment}. Import the solution that contains it first.");

public static class ManyToManyRelationship
{
    private const int ObjectDoesNotExist = unchecked((int)0x80040217);

    /// <summary>
    /// Every N:N relationship in the environment, de-duplicated by schema name and sorted by it.
    /// Each relationship appears on both of its tables.
    /// </summary>
    public static async Task<IReadOnlyList<ManyToManyRelationshipInfo>> ListAsync(
        IManyToManyClient client,
        CancellationToken ct = default)
    {
        var request = new RetrieveMetadataChangesRequest
        {
            Query = new EntityQueryExpression
            {
                Properties = Properties("LogicalName", "DisplayName", "PrimaryIdAttribute", "PrimaryNameAttribute", "ManyToManyRelationships"),
                RelationshipQuery = new RelationshipQueryExpression
                {
                    Criteria = Criteria("RelationshipType", MetadataConditionOperator.Equals, RelationshipType.ManyToManyRelationship),
                    Properties = Properties(
                        "SchemaName",
                        "Entity1LogicalName",
                        "Entity2LogicalName",
                        "IntersectEntityName",
                        "Entity1IntersectAttribute",
                        "Entity2IntersectAttribute",
                        "IsCustomRelationship",
                        "IsManaged",
                        "RelationshipType"),
                },
            },
        };

        var response = (RetrieveMetadataChangesResponse)await client.ExecuteAsync(request, ct);
        var tables = (response.EntityMetadata ?? [])
            .Where(e => !string.IsNullOrEmpty(e.LogicalName))
            .ToDictionary(e => e.LogicalName!, SideFrom, StringComparer.OrdinalIgnoreCase);

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var list = new List<ManyToManyRelationshipInfo>();
        foreach (var table in response.EntityMetadata ?? [])
        {
            foreach (var relationship in table.ManyToManyRelationships ?? [])
            {
                if (string.IsNullOrEmpty(relationship.SchemaName) || !seen.Add(relationship.SchemaName))
                    continue;
                if (!TryMap(relationship, tables, out var info)) continue;
                list.Add(info);
            }
        }

        return list.OrderBy(r => r.SchemaName, StringComparer.OrdinalIgnoreCase).ToList();
    }

    /// <summary>
    /// One relationship on this connection. Throws <see cref="RelationshipNotFoundException"/> when it is missing.
    /// </summary>
    public static async Task<ManyToManyRelationshipInfo> GetAsync(
        IManyToManyClient client,
        string schemaName,
        string environment,
        CancellationToken ct = default)
    {
        ManyToManyRelationshipMetadata metadata;
        try
        {
            var response = (RetrieveRelationshipResponse)await client.ExecuteAsync(
                new RetrieveRelationshipRequest { Name = schemaName }, ct);
            if (response.RelationshipMetadata is not ManyToManyRelationshipMetadata many)
                throw new RelationshipNotFoundException(schemaName, environment);
            metadata = many;
        }
        catch (Exception ex) when (IsMissing(ex))
        {
            throw new RelationshipNotFoundException(schemaName, environment);
        }

        var entity1 = await OpenSideAsync(client, metadata.Entity1LogicalName!, ct);
        var entity2 = string.Equals(metadata.Entity1LogicalName, metadata.Entity2LogicalName, StringComparison.OrdinalIgnoreCase)
            ? entity1
            : await OpenSideAsync(client, metadata.Entity2LogicalName!, ct);

        return new ManyToManyRelationshipInfo(
            metadata.SchemaName ?? schemaName,
            entity1,
            entity2,
            metadata.IntersectEntityName ?? "",
            metadata.Entity1IntersectAttribute ?? "",
            metadata.Entity2IntersectAttribute ?? "",
            metadata.IsCustomRelationship == true,
            metadata.IsManaged == true);
    }

    private static async Task<SideInfo> OpenSideAsync(IManyToManyClient client, string logicalName, CancellationToken ct)
    {
        var response = (RetrieveEntityResponse)await client.ExecuteAsync(new RetrieveEntityRequest
        {
            LogicalName = logicalName,
            EntityFilters = EntityFilters.Entity,
        }, ct);
        return SideFrom(response.EntityMetadata);
    }

    private static bool TryMap(
        ManyToManyRelationshipMetadata relationship,
        IReadOnlyDictionary<string, SideInfo> tables,
        out ManyToManyRelationshipInfo info)
    {
        info = null!;
        if (string.IsNullOrEmpty(relationship.Entity1LogicalName) ||
            string.IsNullOrEmpty(relationship.Entity2LogicalName) ||
            string.IsNullOrEmpty(relationship.IntersectEntityName) ||
            string.IsNullOrEmpty(relationship.Entity1IntersectAttribute) ||
            string.IsNullOrEmpty(relationship.Entity2IntersectAttribute))
            return false;
        if (!tables.TryGetValue(relationship.Entity1LogicalName, out var entity1) ||
            !tables.TryGetValue(relationship.Entity2LogicalName, out var entity2))
            return false;

        info = new ManyToManyRelationshipInfo(
            relationship.SchemaName!,
            entity1,
            entity2,
            relationship.IntersectEntityName,
            relationship.Entity1IntersectAttribute,
            relationship.Entity2IntersectAttribute,
            relationship.IsCustomRelationship == true,
            relationship.IsManaged == true);
        return true;
    }

    private static SideInfo SideFrom(EntityMetadata metadata) => new(
        metadata.LogicalName ?? "",
        Label(metadata.DisplayName, metadata.LogicalName),
        metadata.PrimaryIdAttribute ?? "",
        string.IsNullOrEmpty(metadata.PrimaryNameAttribute) ? null : metadata.PrimaryNameAttribute);

    private static string Label(Label? label, string? fallback) =>
        label?.UserLocalizedLabel?.Label
        ?? label?.LocalizedLabels?.FirstOrDefault()?.Label
        ?? fallback
        ?? "";

    private static bool IsMissing(Exception ex)
    {
        for (var current = ex; current is not null; current = current.InnerException)
        {
            if (current is FaultException<OrganizationServiceFault> fault &&
                (fault.Detail.ErrorCode == ObjectDoesNotExist ||
                 ContainsNotFound(fault.Detail.Message) ||
                 ContainsNotFound(fault.Message)))
                return true;
            if (ContainsNotFound(current.Message)) return true;
        }
        return false;
    }

    private static bool ContainsNotFound(string? message) =>
        !string.IsNullOrEmpty(message) &&
        (message.Contains("does not exist", StringComparison.OrdinalIgnoreCase) ||
         message.Contains("Could not find", StringComparison.OrdinalIgnoreCase) ||
         message.Contains("ObjectNotFound", StringComparison.OrdinalIgnoreCase));

    private static MetadataPropertiesExpression Properties(params string[] names)
    {
        var expression = new MetadataPropertiesExpression { AllProperties = false };
        foreach (var name in names) expression.PropertyNames.Add(name);
        return expression;
    }

    private static MetadataFilterExpression Criteria(string property, MetadataConditionOperator op, object value)
    {
        var filter = new MetadataFilterExpression(LogicalOperator.And);
        filter.Conditions.Add(new MetadataConditionExpression(property, op, value));
        return filter;
    }
}
