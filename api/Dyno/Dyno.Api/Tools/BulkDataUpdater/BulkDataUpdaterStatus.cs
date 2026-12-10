using Microsoft.Xrm.Sdk.Metadata;

namespace Dyno.Api.Tools.BulkDataUpdater;

/// <summary>
/// Target states a plain update cannot set, because Dataverse requires a dedicated message for them
/// (WinOpportunity, LoseOpportunity, CloseIncident, WinQuote, CloseQuote, FulfillSalesOrder, CancelSalesOrder,
/// QualifyLead). This tool does not send those messages in v1, so these states are blocked before any write.
/// Other states on the same tables stay available. Kept in one place on purpose.
/// </summary>
public static class BulkDataUpdaterStatus
{
    private static readonly Dictionary<string, (int Value, string InvariantName)[]> Blocked =
        new(StringComparer.OrdinalIgnoreCase)
        {
            ["opportunity"] = [(1, "Won"), (2, "Lost")],
            ["incident"] = [(1, "Resolved")],
            ["quote"] = [(2, "Won"), (3, "Closed")],
            ["salesorder"] = [(2, "Canceled"), (3, "Fulfilled")],
            ["lead"] = [(1, "Qualified")],
        };

    public const string BlockedMessage =
        "Dyno can't set this status in bulk yet. Use the record's own close or qualify action.";

    /// <summary>Matches on the state value or its invariant name, so a relabelled state is still caught.</summary>
    public static bool IsBlocked(string entity, int value, string? invariantName) =>
        Blocked.TryGetValue(entity, out var states)
        && states.Any(state =>
            state.Value == value
            || (!string.IsNullOrEmpty(invariantName)
                && string.Equals(state.InvariantName, invariantName, StringComparison.OrdinalIgnoreCase)));

    public static List<StateDto> States(string entity, IEnumerable<AttributeMetadata> attributes)
    {
        var list = attributes.ToList();
        var state = list.OfType<StateAttributeMetadata>().FirstOrDefault();
        var status = list.OfType<StatusAttributeMetadata>().FirstOrDefault();
        if (state?.OptionSet is null || status?.OptionSet is null) return [];

        var reasons = status.OptionSet.Options.OfType<StatusOptionMetadata>().ToList();
        return state.OptionSet.Options
            .OfType<StateOptionMetadata>()
            .Where(option => option.Value is not null)
            .Select(option => new StateDto
            {
                Value = option.Value!.Value,
                Label = BulkDataUpdaterColumns.Label(option.Label) ?? option.InvariantName ?? option.Value.ToString()!,
                Blocked = IsBlocked(entity, option.Value!.Value, option.InvariantName),
                Reasons = reasons
                    .Where(reason => reason.State == option.Value && reason.Value is not null)
                    .Select(reason => new OptionDto
                    {
                        Value = reason.Value!.Value,
                        Label = BulkDataUpdaterColumns.Label(reason.Label) ?? reason.Value!.Value.ToString(),
                    })
                    .ToList(),
            })
            .ToList();
    }
}
