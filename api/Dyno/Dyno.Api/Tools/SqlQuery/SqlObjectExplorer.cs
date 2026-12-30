using System.ComponentModel;
using System.Reflection;
using MarkMpn.Sql4Cds.Engine;
using Microsoft.SqlServer.TransactSql.ScriptDom;
using Microsoft.Xrm.Sdk.Metadata;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>Lists what a query can use, for the tree next to the editor. Nothing that would be refused is listed.</summary>
public static class SqlObjectExplorer
{
    public const string RecycleBinSchema = "bin";
    public const string MetadataSchema = "metadata";

    /// <summary>The functions only the engine knows, such as lastxdays. They take the place of a value after "=".</summary>
    private static readonly SqlExplorerFunctionDto[] Functions = typeof(FetchXmlConditionMethods)
        .GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly)
        .Select(method => new SqlExplorerFunctionDto(
            method.Name.ToLowerInvariant(),
            method.GetCustomAttribute<DescriptionAttribute>()?.Description,
            // The first one stands for the column on the other side of the "=".
            method.GetParameters().Skip(1).Select(parameter => parameter.Name!).ToList(),
            Quote(method.Name.ToLowerInvariant())))
        .OrderBy(function => function.Name, StringComparer.Ordinal)
        .ToArray();

    private static readonly SqlExplorerTableDto[] MetadataTables = MetaMetadataCache.GetMetadata()
        .Select(table => new SqlExplorerTableDto(table.LogicalName, null, $"{MetadataSchema}.{Quote(table.LogicalName)}"))
        .OrderBy(table => table.Name, StringComparer.Ordinal)
        .ToArray();

    public static SqlExplorerDto Objects(SqlEnvironment environment)
    {
        environment.Metadata.LoadTables();
        var tables = ((IAttributeMetadataCache)environment.Metadata).GetAllEntities()
            .Select(table => new SqlExplorerTableDto(table.LogicalName, LabelOf(table.DisplayName), Quote(table.LogicalName)))
            .OrderBy(table => table.Name, StringComparer.Ordinal)
            .ToList();
        var labels = tables.ToDictionary(table => table.Name, table => table.DisplayName);
        var deleted = environment.Metadata.ReadRecycleBin()
            .Select(name => new SqlExplorerTableDto(name, labels.GetValueOrDefault(name), $"{RecycleBinSchema}.{Quote(name)}"))
            .OrderBy(table => table.Name, StringComparer.Ordinal)
            .ToList();
        return new SqlExplorerDto(tables, deleted, MetadataTables, Functions);
    }

    public static IReadOnlyList<SqlExplorerColumnDto> Columns(SqlEnvironment environment, string? schema, string table)
    {
        var definition = schema == MetadataSchema
            ? MetaMetadataCache.GetMetadata().FirstOrDefault(known => known.LogicalName == table)
                ?? throw new InvalidOperationException($"There is no table {MetadataSchema}.{table}.")
            : ((IAttributeMetadataCache)environment.Metadata)[table];
        return definition.Attributes
            .Where(column => column.AttributeOf is null && column.IsValidForRead != false)
            .OrderBy(column => column.LogicalName, StringComparer.Ordinal)
            .SelectMany(column => ColumnsOf(column, schema == MetadataSchema))
            .ToList();
    }

    /// <summary>The column, and the ones the engine adds for its label and for the table a lookup points to.</summary>
    private static IEnumerable<SqlExplorerColumnDto> ColumnsOf(AttributeMetadata column, bool isMetadata)
    {
        var label = LabelOf(column.DisplayName);
        var type = column.AttributeTypeName?.Value is { } name ? name.EndsWith("Type", StringComparison.Ordinal) ? name[..^4] : name : column.AttributeType?.ToString();
        yield return Column(column.LogicalName, label, type);
        if (isMetadata) yield break;

        if (column.AttributeType is AttributeTypeCode.Boolean or AttributeTypeCode.Picklist or AttributeTypeCode.State or AttributeTypeCode.Status
            or AttributeTypeCode.Lookup or AttributeTypeCode.Owner or AttributeTypeCode.Customer)
            yield return Column(column.LogicalName + "name", label is null ? null : $"{label} (name)", "String");
        if (column is LookupAttributeMetadata { Targets.Length: > 1 })
            yield return Column(column.LogicalName + "type", label is null ? null : $"{label} (table)", "EntityName");

        static SqlExplorerColumnDto Column(string name, string? label, string? type) => new(name, label, type, Quote(name));
    }

    private static string? LabelOf(Microsoft.Xrm.Sdk.Label? label) =>
        label?.UserLocalizedLabel?.Label is { Length: > 0 } text ? text : null;

    /// <summary>The name as SQL reads it. Some are called what SQL uses as a word, such as the column "key" and the function "on".</summary>
    private static string Quote(string name)
    {
        var tokens = new TSql160Parser(true).GetTokenStream(new StringReader(name), out _);
        return tokens is [{ TokenType: TSqlTokenType.Identifier }, { TokenType: TSqlTokenType.EndOfFile }] ? name : $"[{name.Replace("]", "]]")}]";
    }
}
