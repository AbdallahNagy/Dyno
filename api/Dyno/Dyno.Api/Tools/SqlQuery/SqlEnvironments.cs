using System.Collections.Concurrent;
using Dyno.Api.Services;
using MarkMpn.Sql4Cds.Engine;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>What is remembered about one environment for one user: its name, version, tables and columns.</summary>
public sealed class SqlEnvironment
{
    internal SqlEnvironment(IOrganizationService client, string name, Version version, bool isOnPremises, SqlAccessToken? token)
    {
        Name = name;
        Version = version;
        IsOnPremises = isOnPremises;
        // The metadata client is shared, so each request counts against the run that caused it.
        var service = new SqlOrganizationService(client, name, version, token, () => SqlRunGuard.Current ?? new SqlRunGuard(SqlQueryLimits.Default));
        service.Interrupted += () => IsStale = true;
        Metadata = new SqlMetadataCache(service);
    }

    public string Name { get; }
    public Version Version { get; }
    public bool IsOnPremises { get; }
    public SqlMetadataCache Metadata { get; }

    /// <summary>The engine remembers a failed lookup as "no such table", so a cache that saw one is not reused.</summary>
    public bool IsStale { get; private set; }
}

/// <summary>Creates the clients of SQL queries, and shares remembered metadata between the runs of one user.</summary>
public sealed class SqlEnvironments(DataverseClientFactory factory)
{
    private readonly ConcurrentDictionary<string, SqlAccessToken> _tokens = new();
    private readonly Dictionary<string, SqlEnvironment> _environments = [];
    private readonly ConcurrentDictionary<string, object> _creating = new();

    /// <summary>Notes the token the app sent with this request. Runs that are still going pick it up.</summary>
    public string Seen(DataverseConnectionContext connection)
    {
        var key = SqlAccessToken.KeyFor(connection);
        _tokens.GetOrAdd(key, _ => new SqlAccessToken()).Update(connection);
        return key;
    }

    public SqlEnvironment Get(DataverseConnectionContext connection)
    {
        var key = Seen(connection);
        lock (_creating.GetOrAdd(key, _ => new object()))
        {
            lock (_environments)
            {
                if (_environments.TryGetValue(key, out var known) && !known.IsStale) return known;
            }

            var client = CreateClient(connection, key);
            var (name, version) = Describe(client, connection);
            var created = new SqlEnvironment(client, name, version, connection is OnPremisesConnectionContext, TokenFor(connection, key));
            lock (_environments) _environments[key] = created;
            return created;
        }
    }

    /// <summary>The run's own connection, so that cancelling one query never disturbs another.</summary>
    public SqlOrganizationService Connect(DataverseConnectionContext connection, SqlEnvironment environment, SqlRunGuard guard)
    {
        var key = SqlAccessToken.KeyFor(connection);
        return new SqlOrganizationService(CreateClient(connection, key), environment.Name, environment.Version, TokenFor(connection, key), () => guard);
    }

    /// <summary>Forgets tables and columns, so that ones added since can be queried. Runs keep what they have.</summary>
    public void Forget(DataverseConnectionContext connection)
    {
        lock (_environments) _environments.Remove(SqlAccessToken.KeyFor(connection));
    }

    private SqlAccessToken? TokenFor(DataverseConnectionContext connection, string key) =>
        connection is OnlineConnectionContext ? _tokens[key] : null;

    private IOrganizationService CreateClient(DataverseConnectionContext connection, string key)
    {
        var token = _tokens[key];
        var client = factory.Create(connection, () => token.Current);
        // SqlOrganizationService owns retries. Two layers would multiply the waits.
        if (client is ServiceClient online) online.MaxRetryCount = 0;
        return client;
    }

    private static (string Name, Version Version) Describe(IOrganizationService client, DataverseConnectionContext connection)
    {
        if (client is ServiceClient { ConnectedOrgVersion: { } version, ConnectedOrgUniqueName: { Length: > 0 } name }) return (name, version);
        var response = (RetrieveVersionResponse)client.Execute(new RetrieveVersionRequest());
        var url = new Uri(DataverseClientFactory.NormalizeOnPremisesServiceUrl(connection.EnvironmentUrl));
        var organization = url.Segments.Skip(1).Select(segment => segment.Trim('/')).FirstOrDefault();
        return (organization is null or "XRMServices" ? url.Host : organization, new Version(response.Version));
    }
}
