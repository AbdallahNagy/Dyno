using Microsoft.Xrm.Sdk;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.Fetch;

public sealed record FetchProjection(
    IReadOnlyList<Dictionary<string, object?>> Records,
    IReadOnlyList<string> Columns,
    IReadOnlyDictionary<string, string> ColumnTypes,
    string? EntityLogicalName,
    IReadOnlyList<string?> RecordIds);

public static class FetchResultProjector
{
    /// <param name="only">Columns to return, in this order; null returns every column, sorted by name.</param>
    public static FetchProjection Project(
        IEnumerable<Entity> entities,
        string valueMode,
        IReadOnlyList<string>? only = null)
    {
        var list = entities as IList<Entity> ?? entities.ToList();
        var columns = only ?? list
            .SelectMany(entity => entity.Attributes.Keys)
            .Distinct()
            .OrderBy(key => key, StringComparer.Ordinal)
            .ToList();

        var columnTypes = columns.ToDictionary(
            column => column,
            column =>
            {
                var firstNonNull = list
                    .Select(entity => entity.Attributes.TryGetValue(column, out var value) ? value : null)
                    .FirstOrDefault(value => value != null);
                return DataverseValueFormatter.GetTypeTag(firstNonNull);
            });

        var records = list
            .Select(entity => only is null ? MapRecord(entity, valueMode) : MapColumns(entity, only, valueMode))
            .ToList();

        // Top-level so the record shape stays the same in every value mode.
        var entityLogicalName = list.Count > 0 ? list[0].LogicalName : null;
        var recordIds = list
            .Select(entity => entity.Id == Guid.Empty ? null : entity.Id.ToString())
            .ToList();

        return new FetchProjection(records, columns, columnTypes, entityLogicalName, recordIds);
    }

    private static Dictionary<string, object?> MapRecord(Entity entity, string valueMode)
    {
        if (valueMode == FetchValueModes.Builder)
        {
            var builderRecord = new Dictionary<string, object?> { ["id"] = entity.Id.ToString() };
            foreach (var key in entity.Attributes.Keys)
            {
                if (entity[key] is OptionSetValue or bool
                    && entity.FormattedValues.TryGetValue(key, out var label))
                {
                    builderRecord[key] = label;
                }
                else
                {
                    builderRecord[key] = DataverseValueFormatter.Format(entity[key]);
                }
            }

            return builderRecord;
        }

        var record = new Dictionary<string, object?>();
        foreach (var key in entity.Attributes.Keys)
            record[key] = MapTesterValue(entity, key, valueMode);
        return record;
    }

    private static Dictionary<string, object?> MapColumns(Entity entity, IReadOnlyList<string> columns, string valueMode) =>
        columns.ToDictionary(column => column, column => MapTesterValue(entity, column, valueMode));

    private static object? MapTesterValue(Entity entity, string key, string valueMode)
    {
        entity.Attributes.TryGetValue(key, out var value);
        if (valueMode == FetchValueModes.Formatted
            && entity.FormattedValues.TryGetValue(key, out var formatted))
        {
            return formatted;
        }

        return MapRaw(value);
    }

    private static object? MapRaw(object? value) => value switch
    {
        null => null,
        AliasedValue aliased => MapRaw(aliased.Value),
        EntityReference reference => reference.Id.ToString(),
        OptionSetValue option => option.Value,
        Money money => money.Value,
        OptionSetValueCollection options => string.Join(",", options.Select(option => option.Value)),
        string or bool or DateTime or int or long or decimal or double or float or Guid => value,
        _ => value.ToString()
    };
}
