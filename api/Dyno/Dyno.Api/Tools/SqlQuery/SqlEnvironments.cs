using System.Collections.Concurrent;
using System.Runtime.ExceptionServices;
using Dyno.Api.Services;
using MarkMpn.Sql4Cds.Engine;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>What is remembered about one environment for one user: its name, version, tables and columns.</summary>
public sealed class SqlEnvironment
{
    private readonly object _gate = new();
    private readonly SqlOrganizationService _service;
    private int _uses;
    private bool _retired;

    internal SqlEnvironment(IOrganizationService client, string name, Version version, bool isOnPremises, SqlAccessToken? token)
    {
        Name = name;
        Version = version;
        IsOnPremises = isOnPremises;
        // The metadata client is shared, so each request counts against the run that caused it.
        _service = new SqlOrganizationService(client, name, version, token, () => SqlRunGuard.Current ?? new SqlRunGuard(SqlQueryLimits.Default));
        _service.Interrupted += () => IsStale = true;
        Metadata = new SqlMetadataCache(_service);
    }

    public string Name { get; }
    public Version Version { get; }
    public bool IsOnPremises { get; }
    public SqlMetadataCache Metadata { get; }

    /// <summary>The engine remembers a failed lookup as "no such table", so a cache that saw one is not reused.</summary>
    public bool IsStale { get; private set; }

    /// <summary>Keeps the client open until the result is disposed. Null when the environment is no longer handed out.</summary>
    internal SqlEnvironmentUse? Use()
    {
        lock (_gate)
        {
            if (_retired) return null;
            _uses++;
            return new SqlEnvironmentUse(this);
        }
    }

    internal void Release()
    {
        lock (_gate)
        {
            if (--_uses > 0 || !_retired) return;
        }

        _service.Dispose();
    }

    /// <summary>Closes the client as soon as nothing uses it.</summary>
    internal void Retire()
    {
        lock (_gate)
        {
            if (_retired) return;
            _retired = true;
            if (_uses > 0) return;
        }

        _service.Dispose();
    }
}

/// <summary>One use of a remembered environment. Dispose it when the query, conversion or suggestion has ended.</summary>
public sealed class SqlEnvironmentUse(SqlEnvironment environment) : IDisposable
{
    private int _released;

    public SqlEnvironment Environment => environment;

    public void Dispose()
    {
        if (Interlocked.Exchange(ref _released, 1) == 0) environment.Release();
    }
}

/// <summary>Creates the clients of SQL queries, and shares remembered metadata between the runs of one user.</summary>
public sealed class SqlEnvironments(DataverseClientFactory factory)
{
    private readonly ConcurrentDictionary<string, SqlAccessToken> _tokens = new();
    private readonly Dictionary<string, Task<SqlEnvironment>> _environments = [];

    /// <summary>Notes the token the app sent with this request. Runs that are still going pick it up.</summary>
    public string Seen(DataverseConnectionContext connection)
    {
        var key = SqlAccessToken.KeyFor(connection);
        _tokens.GetOrAdd(key, _ => new SqlAccessToken()).Update(connection);
        return key;
    }

    /// <summary>
    /// The remembered environment, connecting to it the first time. A stop ends the wait at once; the connection goes
    /// on opening and serves the next query.
    /// </summary>
    public SqlEnvironmentUse Get(DataverseConnectionContext connection, CancellationToken stop = default)
    {
        var key = Seen(connection);
        while (true)
        {
            Task<SqlEnvironment> opening;
            lock (_environments)
            {
                if (_environments.TryGetValue(key, out var known) && !IsUsable(known))
                {
                    Retire(known);
                    known = null;
                }

                opening = known ?? (_environments[key] = Task.Run(() => Open(connection, key), CancellationToken.None));
            }

            Wait(opening, stop);
            // Null when a refresh came in between.
            if (opening.Result.Use() is { } use) return use;
        }
    }

    /// <summary>The run's own connection, so that cancelling one query never disturbs another.</summary>
    public SqlOrganizationService Connect(DataverseConnectionContext connection, SqlEnvironment environment, SqlRunGuard guard)
    {
        var key = SqlAccessToken.KeyFor(connection);
        var opening = Task.Run(() => CreateClient(connection, key), CancellationToken.None);
        try
        {
            Wait(opening, guard.StopToken);
        }
        catch (OperationCanceledException)
        {
            // Nobody waits for it any more.
            _ = opening.ContinueWith(late => (late.Result as IDisposable)?.Dispose(), CancellationToken.None, TaskContinuationOptions.OnlyOnRanToCompletion, TaskScheduler.Default);
            throw;
        }

        return new SqlOrganizationService(opening.Result, environment.Name, environment.Version, TokenFor(connection, key), () => guard);
    }

    /// <summary>Forgets tables and columns, so that ones added since can be queried. Runs keep what they have.</summary>
    public void Forget(DataverseConnectionContext connection)
    {
        lock (_environments)
        {
            if (_environments.Remove(SqlAccessToken.KeyFor(connection), out var known)) Retire(known);
        }
    }

    private static bool IsUsable(Task<SqlEnvironment> opening) =>
        !opening.IsCompleted || (opening.IsCompletedSuccessfully && !opening.Result.IsStale);

    private static void Retire(Task<SqlEnvironment> opening) =>
        opening.ContinueWith(opened => opened.Result.Retire(), CancellationToken.None, TaskContinuationOptions.OnlyOnRanToCompletion, TaskScheduler.Default);

    private static void Wait(Task opening, CancellationToken stop)
    {
        try
        {
            opening.Wait(stop);
        }
        catch (OperationCanceledException)
        {
            // Read a later error so it is not reported as unobserved.
            _ = opening.ContinueWith(ended => _ = ended.Exception, TaskScheduler.Default);
            throw;
        }
        catch (AggregateException ex)
        {
            ExceptionDispatchInfo.Capture(ex.InnerException!).Throw();
        }
    }

    private SqlEnvironment Open(DataverseConnectionContext connection, string key)
    {
        var client = CreateClient(connection, key);
        try
        {
            var (name, version) = Describe(client, connection);
            return new SqlEnvironment(client, name, version, connection is OnPremisesConnectionContext, TokenFor(connection, key));
        }
        catch (Exception)
        {
            (client as IDisposable)?.Dispose();
            throw;
        }
    }

    private SqlAccessToken? TokenFor(DataverseConnectionContext connection, string key) =>
        connection is OnlineConnectionContext ? _tokens[key] : null;

    private IOrganizationService CreateClient(DataverseConnectionContext connection, string key)
    {
        var token = _tokens[key];
        var used = token.Current;
        try
        {
            var client = factory.Create(connection, () => token.Current);
            // SqlOrganizationService owns retries. Two layers would multiply the waits.
            if (client is ServiceClient online) online.MaxRetryCount = 0;
            return client;
        }
        catch (Exception ex) when (SqlOrganizationService.IsSignInFailure(ex))
        {
            token.Reject(used);
            throw;
        }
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
