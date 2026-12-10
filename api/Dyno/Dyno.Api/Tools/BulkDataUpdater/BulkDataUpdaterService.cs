using System.Text.RegularExpressions;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.BulkDataUpdater;

public static class BulkDataUpdaterLimits
{
    public const int MinBatchSize = 1;
    public const int MaxBatchSize = 1000;
    public const int DefaultBatchSize = 100;
    public const int MaxDelaySeconds = 300;
    /// <summary>Ids per <c>In</c> condition when reading current values.</summary>
    public const int ReadChunkSize = 500;
}

public sealed partial class BulkDataUpdaterService(IBulkDataUpdaterClient client)
{
    public async Task<BulkDataUpdaterResult<CapabilitiesResponse>> GetCapabilitiesAsync(
        string? entity,
        CancellationToken cancellationToken)
    {
        var name = entity?.Trim().ToLowerInvariant() ?? "";
        if (!LogicalName().IsMatch(name))
            return BulkDataUpdaterResult<CapabilitiesResponse>.Fail(BulkDataUpdaterFaults.Local("InvalidEntity", "Choose a table."));

        try
        {
            var metadata = await EntityMetadataAsync(name, cancellationToken);
            var updateMultiple = await SupportsUpdateMultipleAsync(name, cancellationToken);
            var attributes = BulkDataUpdaterColumns.Readable(metadata.Attributes ?? []).ToList();
            return BulkDataUpdaterResult<CapabilitiesResponse>.Ok(new CapabilitiesResponse
            {
                Entity = name,
                PrimaryIdAttribute = metadata.PrimaryIdAttribute ?? "",
                PrimaryNameAttribute = metadata.PrimaryNameAttribute,
                UpdateMultiple = updateMultiple,
                BlockedReason = BlockedReason(metadata),
                Columns = attributes
                    .OrderBy(a => BulkDataUpdaterColumns.Label(a.DisplayName) ?? a.LogicalName, StringComparer.CurrentCultureIgnoreCase)
                    .Select(BulkDataUpdaterColumns.ToDto)
                    .ToList(),
                States = BulkDataUpdaterStatus.States(name, attributes),
            });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return BulkDataUpdaterResult<CapabilitiesResponse>.Fail(BulkDataUpdaterFaults.From(ex));
        }
    }

    public async Task<BulkDataUpdaterResult<PreparedRun>> PrepareRunAsync(StartRunBody body, CancellationToken cancellationToken)
    {
        var entity = body.Entity?.Trim().ToLowerInvariant() ?? "";
        if (!LogicalName().IsMatch(entity)) return Fail("InvalidEntity", "Choose a table.");

        var ids = new List<Guid>();
        var seen = new HashSet<Guid>();
        foreach (var text in body.Ids ?? [])
        {
            if (!Guid.TryParse(text, out var id) || id == Guid.Empty)
                return Fail("InvalidIds", $"'{text}' is not a record ID.");
            if (seen.Add(id)) ids.Add(id);
        }

        if (ids.Count == 0) return Fail("NoRecords", "Pick at least one record.");

        var changes = body.Changes ?? [];
        var hasStatus = body.Status is not null;
        if (hasStatus == changes.Count > 0)
            return Fail("InvalidAction", "Send either column changes or a status, not both.");

        var options = body.Options ?? new RunOptionsBody();
        var batchSize = options.BatchSize ?? BulkDataUpdaterLimits.DefaultBatchSize;
        if (batchSize is < BulkDataUpdaterLimits.MinBatchSize or > BulkDataUpdaterLimits.MaxBatchSize)
        {
            return Fail(
                "InvalidBatchSize",
                $"Batch size must be from {BulkDataUpdaterLimits.MinBatchSize} to {BulkDataUpdaterLimits.MaxBatchSize:N0}.");
        }

        var delaySeconds = options.DelaySeconds ?? 0;
        if (delaySeconds is < 0 or > BulkDataUpdaterLimits.MaxDelaySeconds)
            return Fail("InvalidDelay", $"The pause between batches must be from 0 to {BulkDataUpdaterLimits.MaxDelaySeconds} seconds.");

        if (options.UseUpdateMultiple && hasStatus)
            return Fail("InvalidOptions", "Status changes are sent with Execute Multiple.");

        try
        {
            var metadata = await EntityMetadataAsync(entity, cancellationToken);
            if (BlockedReason(metadata) is { } blocked) return Fail("TableNotSupported", blocked);
            if (string.IsNullOrWhiteSpace(metadata.PrimaryIdAttribute))
                return Fail("NoPrimaryId", $"The {entity} table has no primary ID column.");

            if (options.UseUpdateMultiple && !await SupportsUpdateMultipleAsync(entity, cancellationToken))
                return Fail("UpdateMultipleNotSupported", "This table does not support Update Multiple. Use Execute Multiple.");

            var attributes = BulkDataUpdaterColumns.Readable(metadata.Attributes ?? [])
                .ToDictionary(a => a.LogicalName, StringComparer.OrdinalIgnoreCase);

            if (hasStatus)
            {
                var status = PrepareStatus(entity, body.Status!, attributes.Values);
                if (status.Problem is not null) return BulkDataUpdaterResult<PreparedRun>.Fail(status.Problem);
                return BulkDataUpdaterResult<PreparedRun>.Ok(new PreparedRun
                {
                    Entity = entity,
                    PrimaryIdAttribute = metadata.PrimaryIdAttribute,
                    Ids = ids,
                    Status = status.Value,
                    BatchSize = batchSize,
                    DelaySeconds = delaySeconds,
                    StopOnFirstError = options.StopOnFirstError,
                });
            }

            var prepared = new List<PreparedChange>();
            var read = new List<string>();
            var targets = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var change in changes)
            {
                var result = PrepareChange(change, attributes);
                if (result.Problem is not null) return BulkDataUpdaterResult<PreparedRun>.Fail(result.Problem);
                var item = result.Value!;
                if (!targets.Add(item.Column.LogicalName))
                    return Fail("DuplicateColumn", $"{item.Column.LogicalName} is changed more than once.");
                prepared.Add(item);
                if (item.OnlyIfChanged) read.Add(item.Column.LogicalName);
                if (item.Source is not null) read.Add(item.Source.LogicalName);
                if (item.Template is not null) read.AddRange(BulkDataUpdaterValues.TemplateColumns(item.Template));
            }

            return BulkDataUpdaterResult<PreparedRun>.Ok(new PreparedRun
            {
                Entity = entity,
                PrimaryIdAttribute = metadata.PrimaryIdAttribute,
                Ids = ids,
                Changes = prepared,
                ReadColumns = read.Distinct(StringComparer.OrdinalIgnoreCase).ToList(),
                BatchSize = batchSize,
                DelaySeconds = delaySeconds,
                UseUpdateMultiple = options.UseUpdateMultiple,
                StopOnFirstError = options.StopOnFirstError,
            });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return BulkDataUpdaterResult<PreparedRun>.Fail(BulkDataUpdaterFaults.From(ex));
        }

        static BulkDataUpdaterResult<PreparedRun> Fail(string code, string message) =>
            BulkDataUpdaterResult<PreparedRun>.Fail(BulkDataUpdaterFaults.Local(code, message));
    }

    public static BulkDataUpdaterResult<PreparedChange> PrepareChange(
        ChangeBody change,
        IReadOnlyDictionary<string, AttributeMetadata> attributes)
    {
        var columnName = change.Column?.Trim() ?? "";
        if (!attributes.TryGetValue(columnName, out var column))
            return Fail("UnknownColumn", $"No column named {columnName} on this table.");
        if (!BulkDataUpdaterColumns.IsUpdatable(column))
            return Fail("ColumnNotUpdatable", $"{column.LogicalName} cannot be updated by this tool.");

        switch (change.Action)
        {
            case ChangeActions.Set:
            {
                var value = BulkDataUpdaterValues.FromJson(change.Value, column);
                if (value.Error is not null) return Fail("InvalidValue", $"{column.LogicalName}: {value.Error}");
                return Ok(new PreparedChange
                {
                    Column = column,
                    Action = ChangeActions.Set,
                    Value = value.Value,
                    OnlyIfChanged = change.OnlyIfChanged,
                });
            }
            case ChangeActions.Clear:
                return Ok(new PreparedChange { Column = column, Action = ChangeActions.Clear, OnlyIfChanged = change.OnlyIfChanged });
            case ChangeActions.Copy:
            {
                var sourceName = change.SourceColumn?.Trim() ?? "";
                if (!attributes.TryGetValue(sourceName, out var source))
                    return Fail("UnknownColumn", $"No column named {sourceName} on this table.");
                if (BulkDataUpdaterValues.CopyProblem(source, column) is { } problem)
                    return Fail("IncompatibleCopy", $"{column.LogicalName}: {problem}");
                return Ok(new PreparedChange
                {
                    Column = column,
                    Action = ChangeActions.Copy,
                    Source = source,
                    OnlyIfChanged = change.OnlyIfChanged,
                });
            }
            case ChangeActions.Template:
            {
                var kind = BulkDataUpdaterColumns.Kind(column);
                if (kind is not (ColumnKinds.Text or ColumnKinds.Memo))
                    return Fail("TemplateNotAllowed", "Text templates can only fill text and multi-line text columns.");
                var template = change.Template ?? "";
                if (template.Trim().Length == 0) return Fail("InvalidTemplate", $"{column.LogicalName}: Enter a template.");
                var unknown = BulkDataUpdaterValues.TemplateColumns(template).FirstOrDefault(name => !attributes.ContainsKey(name));
                if (unknown is not null) return Fail("UnknownColumn", $"No column named {unknown} on this table.");
                return Ok(new PreparedChange
                {
                    Column = column,
                    Action = ChangeActions.Template,
                    Template = template,
                    OnlyIfChanged = change.OnlyIfChanged,
                });
            }
            default:
                return Fail("InvalidAction", "Each change needs the action set, clear, copy or template.");
        }

        static BulkDataUpdaterResult<PreparedChange> Ok(PreparedChange value) => BulkDataUpdaterResult<PreparedChange>.Ok(value);

        static BulkDataUpdaterResult<PreparedChange> Fail(string code, string message) =>
            BulkDataUpdaterResult<PreparedChange>.Fail(BulkDataUpdaterFaults.Local(code, message));
    }

    public static BulkDataUpdaterResult<(int State, int Status)> PrepareStatus(
        string entity,
        StatusBody body,
        IEnumerable<AttributeMetadata> attributes)
    {
        var states = BulkDataUpdaterStatus.States(entity, attributes);
        if (states.Count == 0) return Fail("NoStatus", "This table has no status to set.");
        var state = states.FirstOrDefault(s => s.Value == body.Statecode);
        if (state is null) return Fail("InvalidStatus", "Choose a status.");
        if (state.Blocked) return Fail("StatusBlocked", BulkDataUpdaterStatus.BlockedMessage);
        if (body.Statuscode is not { } reason || state.Reasons.All(r => r.Value != reason))
            return Fail("InvalidStatusReason", "Choose a status reason that belongs to the chosen status.");
        return BulkDataUpdaterResult<(int, int)>.Ok((state.Value, reason));

        static BulkDataUpdaterResult<(int, int)> Fail(string code, string message) =>
            BulkDataUpdaterResult<(int, int)>.Fail(BulkDataUpdaterFaults.Local(code, message));
    }

    /// <summary>
    /// Rows of solution-aware tables are customizations, intersect rows belong to relationships, and tables hidden
    /// from Advanced Find are system data. The tool does not bulk-update any of them.
    /// </summary>
    public static string? BlockedReason(EntityMetadata metadata)
    {
        if (metadata.IsIntersect == true)
            return "This is a relationship table. Its rows can't be updated in bulk.";
        if ((metadata.Attributes ?? []).Any(a => string.Equals(a.LogicalName, "componentstate", StringComparison.OrdinalIgnoreCase)))
            return "Rows of this table are solution components. Change them in a solution, not in bulk.";
        if (metadata.IsValidForAdvancedFind == false)
            return "This table holds system data that Dyno does not update in bulk.";
        return null;
    }

    /// <summary>The sdkmessage + sdkmessagefilter check Microsoft documents for UpdateMultiple support.</summary>
    public static QueryExpression UpdateMultipleQuery(string entity)
    {
        var query = new QueryExpression("sdkmessage")
        {
            ColumnSet = new ColumnSet("name"),
            TopCount = 1,
        };
        query.Criteria.AddCondition("name", ConditionOperator.Equal, "UpdateMultiple");
        var filter = query.AddLink("sdkmessagefilter", "sdkmessageid", "sdkmessageid");
        filter.LinkCriteria.AddCondition("primaryobjecttypecode", ConditionOperator.Equal, entity);
        return query;
    }

    private async Task<bool> SupportsUpdateMultipleAsync(string entity, CancellationToken cancellationToken)
    {
        var result = await client.RetrieveMultipleAsync(UpdateMultipleQuery(entity), cancellationToken);
        return result.Entities.Count > 0;
    }

    private async Task<EntityMetadata> EntityMetadataAsync(string entity, CancellationToken cancellationToken)
    {
        var response = (RetrieveEntityResponse)await client.ExecuteAsync(
            new RetrieveEntityRequest
            {
                LogicalName = entity,
                EntityFilters = EntityFilters.Entity | EntityFilters.Attributes,
                RetrieveAsIfPublished = false,
            },
            cancellationToken);
        return response.EntityMetadata;
    }

    [GeneratedRegex("^[a-z][a-z0-9_]{0,127}$")]
    private static partial Regex LogicalName();
}
