using System.Text.RegularExpressions;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// The Dataverse messages a query may send, with the parameters each may carry. Everything else is refused, so SQL
/// that gets past <see cref="SqlStaticCheck"/> still cannot change more than the user allowed, or skip the
/// environment's plug-ins.
/// </summary>
public static partial class SqlMessagePolicy
{
    /// <summary>Elastic tables: the engine sends the session back so that reads are consistent.</summary>
    private const string SessionToken = "SessionToken";

    private static readonly Dictionary<string, HashSet<string>> Allowed = new(StringComparer.Ordinal)
    {
        ["RetrieveMultiple"] = ["Query", "partitionId"],
        ["RetrieveEntity"] = ["EntityFilters", "LogicalName", "MetadataId", "RetrieveAsIfPublished"],
        ["RetrieveMetadataChanges"] = ["Query", "ClientVersionStamp", "DeletedMetadataFilters", "RetrieveAllSettings"],
        ["RetrieveAllOptionSets"] = ["RetrieveAsIfPublished"],
        ["RetrieveTotalRecordCount"] = ["EntityNames"],
        ["RetrieveVersion"] = [],
        ["WhoAmI"] = [],
    };

    /// <summary>Why the request may not be sent, or null when it is a read.</summary>
    public static string? Refuse(OrganizationRequest request)
    {
        var name = NameOf(request);
        if (!Allowed.TryGetValue(name, out var parameters))
            return NotAllowed(name);

        if (UnknownParameter(request, parameters) is { } unknown) return NotAllowedParameter(unknown);

        return request is RetrieveMultipleRequest { Query: FetchExpression fetch } && LongTermData().IsMatch(fetch.Query)
            ? "The query reads long-term retained data. SQL Query does not support that, so Dyno stopped it."
            : null;
    }

    /// <summary>Whether the request asks for a change, which only <see cref="SqlChanges"/> can let through.</summary>
    public static bool IsChange(OrganizationRequest request) => NameOf(request) is "Create" or "Update" or "Delete" or "ExecuteTransaction";

    /// <summary>Why the request is not one row of this operation on this table, or null when it is.</summary>
    public static string? RefuseChange(OrganizationRequest request, string operation, string table)
    {
        // Some tables only accept certain steps from one status to the next. The engine then sends one record's steps together.
        if (request is ExecuteTransactionRequest { Requests: { } steps })
        {
            if (operation != SqlChangeRules.Update || UnknownParameter(request, ["Requests", "ReturnResponses"]) is not null) return NotAllowed(NameOf(request));
            var records = new HashSet<Guid>();
            foreach (var step in steps)
            {
                if (step is not UpdateRequest { Target: { } record }) return NotAllowed(NameOf(step));
                if (RefuseChange(step, operation, table) is { } refusal) return refusal;
                records.Add(record.Id);
            }

            return records.Count > 1 ? NotAllowed(NameOf(request)) : null;
        }

        var target = (request, operation) switch
        {
            (CreateRequest { Target: { RelatedEntities.Count: 0 } created }, SqlChangeRules.Insert) => created.LogicalName,
            (UpdateRequest { Target: { RelatedEntities.Count: 0 } updated }, SqlChangeRules.Update) => updated.LogicalName,
            (DeleteRequest { Target: { } deleted }, SqlChangeRules.Delete) => deleted.LogicalName,
            _ => null,
        };
        // The name decides what the server does, whatever the class of the request is.
        if (target is null || request.GetType().Name != $"{NameOf(request)}Request") return NotAllowed(NameOf(request));
        if (!target.Equals(table, StringComparison.OrdinalIgnoreCase)) return $"The query tried to change {target}, which you did not allow, so Dyno stopped it.";
        return UnknownParameter(request, ["Target"]) is { } parameter ? NotAllowedParameter(parameter) : null;
    }

    private static string NameOf(OrganizationRequest request) => request.RequestName ?? request.GetType().Name;

    private static string? UnknownParameter(OrganizationRequest request, HashSet<string> known) =>
        request.Parameters.Select(parameter => parameter.Key).FirstOrDefault(key => key != SessionToken && !known.Contains(key));

    private static string NotAllowed(string message) => $"The query called the Dataverse message {message}. SQL Query does not allow that, so Dyno stopped it.";

    private static string NotAllowedParameter(string parameter) => $"The query set {parameter} on a Dataverse request. SQL Query does not allow that, so Dyno stopped it.";

    [GeneratedRegex("""<fetch\b[^>]*\bdatasource\s*=\s*["'](archive|retained)["']""", RegexOptions.IgnoreCase)]
    private static partial Regex LongTermData();
}
