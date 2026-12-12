using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Metadata.Query;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.EarlyBound;

/// <summary>Reads only the table and column metadata the code writer needs.</summary>
public static class EarlyBoundMetadata
{
    /// <summary>
    /// Labels in generated code come from this language when the environment has it,
    /// so the file does not change with the user language of whoever generates it.
    /// </summary>
    public const int PreferredLanguage = 1033;

    public static async Task<IReadOnlyList<EarlyBoundTableSummary>> TablesAsync(
        IOrganizationServiceAsync2 service,
        CancellationToken cancellationToken)
    {
        var query = new EntityQueryExpression
        {
            Properties = new MetadataPropertiesExpression(
                "LogicalName", "SchemaName", "DisplayName", "IsCustomEntity", "IsPrivate"),
        };
        var entities = await RetrieveAsync(service, query, cancellationToken);
        return entities
            .Where(entity => entity.IsPrivate != true)
            .Select(entity => new EarlyBoundTableSummary(
                entity.LogicalName,
                entity.SchemaName ?? entity.LogicalName,
                UserLabel(entity.DisplayName) ?? entity.LogicalName,
                entity.IsCustomEntity == true))
            .OrderBy(table => table.DisplayName, StringComparer.OrdinalIgnoreCase)
            .ToList();
    }

    public static async Task<IReadOnlyList<EarlyBoundTable>> TablesWithColumnsAsync(
        IOrganizationServiceAsync2 service,
        IReadOnlyCollection<string> logicalNames,
        CancellationToken cancellationToken)
    {
        var criteria = new MetadataFilterExpression(LogicalOperator.And);
        criteria.Conditions.Add(new MetadataConditionExpression(
            "LogicalName", MetadataConditionOperator.In, logicalNames.ToArray()));
        var query = new EntityQueryExpression
        {
            Criteria = criteria,
            Properties = new MetadataPropertiesExpression(
                "LogicalName", "SchemaName", "DisplayName", "Attributes"),
            AttributeQuery = new AttributeQueryExpression
            {
                Properties = new MetadataPropertiesExpression(
                    "LogicalName", "SchemaName", "DisplayName", "AttributeOf", "OptionSet"),
            },
        };
        var entities = await RetrieveAsync(service, query, cancellationToken);
        return entities.Select(ToTable).ToList();
    }

    public static EarlyBoundTable ToTable(EntityMetadata entity) => new(
        entity.LogicalName,
        entity.SchemaName ?? entity.LogicalName,
        CodeLabel(entity.DisplayName) ?? entity.LogicalName,
        (entity.Attributes ?? [])
            .Select(ToColumn)
            .OfType<EarlyBoundColumn>()
            .ToList());

    /// <summary>
    /// Every column gets a constant, file and image columns included. Returns null only for
    /// helper columns that have AttributeOf set, such as the <c>*name</c> and <c>*yominame</c> columns.
    /// </summary>
    public static EarlyBoundColumn? ToColumn(AttributeMetadata attribute)
    {
        if (!string.IsNullOrEmpty(attribute.AttributeOf)) return null;
        if (string.IsNullOrEmpty(attribute.LogicalName)) return null;

        return new EarlyBoundColumn(
            attribute.LogicalName,
            attribute.SchemaName ?? attribute.LogicalName,
            CodeLabel(attribute.DisplayName) ?? attribute.LogicalName,
            Options(attribute));
    }

    private static IReadOnlyList<EarlyBoundOption>? Options(AttributeMetadata attribute)
    {
        // Choice, status, status reason, and multi-select choice all derive from EnumAttributeMetadata.
        if (attribute is not EnumAttributeMetadata choice) return null;
        var options = choice.OptionSet?.Options;
        if (options is null || options.Count == 0) return null;
        return options
            .Where(option => option.Value.HasValue)
            .Select(option => new EarlyBoundOption(option.Value!.Value, CodeLabel(option.Label) ?? ""))
            .ToList();
    }

    /// <summary>
    /// English when the environment has it, otherwise the language with the lowest code.
    /// Never the caller's user language, so every developer generates the same file.
    /// </summary>
    public static string? CodeLabel(Label? label)
    {
        var labels = (label?.LocalizedLabels ?? [])
            .Where(item => !string.IsNullOrWhiteSpace(item.Label))
            .ToList();
        var text = labels.FirstOrDefault(item => item.LanguageCode == PreferredLanguage)?.Label
            ?? labels.OrderBy(item => item.LanguageCode).FirstOrDefault()?.Label
            ?? label?.UserLocalizedLabel?.Label;
        return string.IsNullOrWhiteSpace(text) ? null : text.Trim();
    }

    private static string? UserLabel(Label? label)
    {
        var text = label?.UserLocalizedLabel?.Label
            ?? label?.LocalizedLabels?.FirstOrDefault(item => !string.IsNullOrWhiteSpace(item.Label))?.Label;
        return string.IsNullOrWhiteSpace(text) ? null : text;
    }

    private static async Task<EntityMetadataCollection> RetrieveAsync(
        IOrganizationServiceAsync2 service,
        EntityQueryExpression query,
        CancellationToken cancellationToken)
    {
        var request = new RetrieveMetadataChangesRequest { Query = query };
        var response = (RetrieveMetadataChangesResponse)await service.ExecuteAsync(request, cancellationToken);
        return response.EntityMetadata;
    }
}
