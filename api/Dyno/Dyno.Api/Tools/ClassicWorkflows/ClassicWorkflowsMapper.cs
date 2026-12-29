using System.Globalization;
using Microsoft.Xrm.Sdk;

namespace Dyno.Api.Tools.ClassicWorkflows;

public static class ClassicWorkflowsMapper
{
    private const int RealTime = 1;

    public static ClassicProcessDto Process(Entity row, IReadOnlyDictionary<Guid, string> messages)
    {
        var isAction = Option(row, "category") == ClassicWorkflowsQueries.ActionCategory;
        var realTime = Option(row, "mode") == RealTime;
        return new ClassicProcessDto(
            row.Id.ToString("D"),
            Text(row, "name") ?? "",
            isAction ? "action" : "workflow",
            Table(row),
            Option(row, "statecode") == 1 ? "activated" : "draft",
            isAction ? null : realTime ? "realTime" : "background",
            isAction ? null : Scope(row),
            // Every background workflow stores a value here too, and it means nothing there.
            isAction || !realTime ? null : Option(row, "runas") switch { 0 => "owner", 1 => "caller", _ => null },
            isAction ? null : Flag(row, "ondemand"),
            isAction ? null : Flag(row, "subprocess"),
            isAction ? null : Triggers(row, realTime),
            isAction ? Flag(row, "istransacted") : null,
            isAction && MessageId(row) is { } id ? messages.GetValueOrDefault(id) : null,
            Flag(row, "ismanaged"),
            row.GetAttributeValue<EntityReference>("ownerid")?.Name,
            Timestamp(row, "modifiedon"),
            row.GetAttributeValue<EntityReference>("modifiedby")?.Name,
            Text(row, "description"));
    }

    public static Guid? MessageId(Entity row) => row.GetAttributeValue<EntityReference>("sdkmessageid")?.Id;

    /// <summary>Null for a global action, where Dataverse stores the text "none".</summary>
    private static string? Table(Entity row) => Text(row, "primaryentity") is { } table && table != "none" ? table : null;

    private static string? Scope(Entity row) => Option(row, "scope") switch
    {
        1 => "user",
        2 => "businessUnit",
        3 => "parentChildBusinessUnits",
        4 => "organization",
        _ => null,
    };

    private static ClassicTriggersDto Triggers(Entity row, bool realTime)
    {
        var onCreate = Flag(row, "triggeroncreate");
        var onDelete = Flag(row, "triggerondelete");
        var columns = (Text(row, "triggeronupdateattributelist") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return new ClassicTriggersDto(
            onCreate,
            // A create can only run after it, and a delete only before it.
            onCreate && realTime ? Stage(row, "createstage") ?? "after" : null,
            columns,
            columns.Length > 0 && realTime ? Stage(row, "updatestage") : null,
            onDelete,
            onDelete && realTime ? Stage(row, "deletestage") ?? "before" : null);
    }

    private static string? Stage(Entity row, string column) => Option(row, column) switch
    {
        20 => "before",
        40 => "after",
        _ => null,
    };

    private static string? Text(Entity row, string column) =>
        row.GetAttributeValue<object>(column) is string { Length: > 0 } text ? text : null;

    private static bool Flag(Entity row, string column) => row.GetAttributeValue<object>(column) is true;

    internal static int? Option(Entity row, string column) => row.GetAttributeValue<object>(column) switch
    {
        OptionSetValue option => option.Value,
        int number => number,
        _ => null,
    };

    private static string? Timestamp(Entity row, string column) =>
        row.GetAttributeValue<object>(column) is DateTime value
            ? (value.Kind == DateTimeKind.Local ? value.ToUniversalTime() : value).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture)
            : null;
}
