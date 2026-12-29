using System.Text.RegularExpressions;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// The Dataverse messages a query may send, with the parameters each may carry. Everything else is refused, so SQL
/// that gets past <see cref="SqlStaticCheck"/> still cannot change data or skip the environment's plug-ins.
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
        var name = request.RequestName ?? request.GetType().Name;
        if (!Allowed.TryGetValue(name, out var parameters))
            return $"The query called the Dataverse message {name}. SQL Query only reads data, so Dyno stopped it.";

        foreach (var (key, _) in request.Parameters)
        {
            if (key != SessionToken && !parameters.Contains(key))
                return $"The query set {key} on a Dataverse request. SQL Query does not allow that, so Dyno stopped it.";
        }

        return request is RetrieveMultipleRequest { Query: FetchExpression fetch } && LongTermData().IsMatch(fetch.Query)
            ? "The query reads long-term retained data. SQL Query does not support that, so Dyno stopped it."
            : null;
    }

    [GeneratedRegex("""<fetch\b[^>]*\bdatasource\s*=\s*["'](archive|retained)["']""", RegexOptions.IgnoreCase)]
    private static partial Regex LongTermData();
}
