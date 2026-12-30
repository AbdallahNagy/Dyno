using System.Net;
using System.Runtime.ExceptionServices;
using System.ServiceModel;
using System.ServiceModel.Security;
using System.Text.RegularExpressions;
using Dyno.Api.Services;
using MarkMpn.Sql4Cds.Engine;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// The only way the engine reaches Dataverse. It sends reads, and the changes the user allowed, one at a time, counts
/// them against the run's limits, waits out throttling and sign-in renewal, and keeps the original connection error, which the engine
/// would otherwise hide behind "Invalid object name".
/// </summary>
public sealed partial class SqlOrganizationService : IOrganizationService, IServiceClient, IDisposable
{
    private readonly IOrganizationService _client;
    private readonly SqlAccessToken? _token;
    private readonly Func<SqlRunGuard> _guard;
    private readonly SemaphoreSlim _oneAtATime = new(1, 1);
    private readonly object _disposeGate = new();
    private int _inFlight;
    private bool _disposeRequested;

    /// <param name="token">Null on-premises, where no newer token can arrive.</param>
    /// <param name="guard">The run a request is for.</param>
    public SqlOrganizationService(IOrganizationService client, string name, Version version, SqlAccessToken? token, Func<SqlRunGuard> guard)
    {
        _client = client;
        _token = token;
        _guard = guard;
        Name = name;
        Version = version;
    }

    /// <summary>Raised when a request failed for a reason other than its content, such as a stop or a lost connection.</summary>
    public event Action? Interrupted;

    public string Name { get; }
    public Version Version { get; }
    public Uri Uri { get; } = new("https://dataverse.invalid/");

    // One request at a time: the on-premises client keeps sign-in state and is not safe for parallel calls.
    public bool CanParallelise => false;
    public int RecommendedDegreesOfParallelism => 1;
    public bool UsesWebAPI => false;
    public IOrganizationService Clone() => throw new NotSupportedException("A query uses one connection.");

    public Guid CallerId
    {
        get => Guid.Empty;
        set => throw Refused("The query tried to act as another user. SQL Query does not allow that, so Dyno stopped it.");
    }

    public OrganizationResponse Execute(OrganizationRequest request)
    {
        try
        {
            return SqlMessagePolicy.IsChange(request) && _guard().Changes is { } changes ? ExecuteChange(request, changes) : ExecuteRead(request);
        }
        catch (SqlRunStoppedException)
        {
            Interrupted?.Invoke();
            throw;
        }
    }

    private OrganizationResponse ExecuteRead(OrganizationRequest request)
    {
        var guard = _guard();
        guard.ThrowIfStopped();
        if (SqlMessagePolicy.Refuse(request) is { } refusal) throw Refused(refusal);

        var fetch = (request as RetrieveMultipleRequest)?.Query is FetchExpression expression ? expression.Query : null;
        // The write path sends no FetchXML of its own, so the statement before this read has ended.
        if (fetch is not null) guard.Changes?.Close();
        var throttled = 0;
        var renewed = false;
        while (true)
        {
            guard.BeginRequest(fetch is null ? null : TableOf(fetch));
            var usedToken = _token?.Current ?? "";
            try
            {
                var response = Send(request, guard.StopToken);
                if (fetch is not null && response is RetrieveMultipleResponse { EntityCollection: { } rows }) guard.RecordRead(rows.Entities.Count);
                // The engine cannot tell a complete table from one that legacy paging cut at 50,000 rows.
                if (fetch is not null && LaterPageWithoutCookie(fetch))
                    guard.Warn($"Dataverse returned no paging cookie for {TableOf(fetch)}, so the results may be incomplete.");
                return response;
            }
            catch (SqlRunStoppedException)
            {
                throw;
            }
            catch (OperationCanceledException) when (guard.IsStopped)
            {
                guard.ThrowIfStopped();
            }
            catch (Exception ex)
            {
                if (FaultIn(ex) is { } fault)
                {
                    if (ThrottleDelay(fault) is not { } delay)
                    {
                        // The engine reports any failed table lookup as "Invalid object name".
                        if (request is RetrieveEntityRequest && !IsMissingTable(fault))
                            throw Failed(guard, SqlStopKind.Connection, DataverseErrorFormatter.Format(fault));
                        if (ReferenceEquals(fault, ex)) throw;
                        throw fault;
                    }

                    WaitForThrottling(guard, ++throttled, delay);
                    continue;
                }

                if (IsSignInFailure(ex))
                {
                    WaitForSignIn(guard, usedToken, ref renewed);
                    continue;
                }

                // A SOAP fault without Dataverse detail is still an answer about this request, not a lost connection.
                if (ex is FaultException) throw;
                throw Failed(guard, SqlStopKind.Connection, DataverseErrorFormatter.Format(ex));
            }
        }
    }

    /// <summary>
    /// Sends one row the user allowed. It is sent again only when Dataverse said that it did not take it. After a lost
    /// connection nobody knows, and a second INSERT could create the record twice.
    /// </summary>
    private OrganizationResponse ExecuteChange(OrganizationRequest request, SqlChanges changes)
    {
        var guard = _guard();
        var throttled = 0;
        var renewed = false;
        while (true)
        {
            guard.ThrowIfStopped();
            if (changes.Begin(request) is { } refusal) throw Refused(refusal);
            guard.BeginChange(TableOf(request));
            var usedToken = _token?.Current ?? "";
            try
            {
                // A record that already has the status asked for needs no steps to get there.
                var response = request is ExecuteTransactionRequest { Requests.Count: 0 }
                    ? new ExecuteTransactionResponse()
                    // A stop does not end this wait. The run waits a while for the answer, so that it can report it.
                    : Send(request, CancellationToken.None);
                changes.End(SqlRowOutcome.Changed);
                return response;
            }
            catch (Exception ex)
            {
                if (FaultIn(ex) is { } fault)
                {
                    var delay = ThrottleDelay(fault);
                    var missing = IsNotFound(fault);
                    var gone = missing && IsAbout(fault, request);
                    changes.End(delay is not null ? SqlRowOutcome.NotTaken
                        : IsConcurrency(fault) ? SqlRowOutcome.Collided
                        : gone ? SqlRowOutcome.Missing
                        : SqlRowOutcome.Refused);
                    if (delay is null)
                    {
                        guard.ThrowIfStopped();
                        // The engine goes on after these codes, as if the row itself were gone, and nobody would see the error.
                        if (missing && !gone) throw new FaultException<OrganizationServiceFault>(new OrganizationServiceFault { Message = DataverseErrorFormatter.Format(fault) }, fault.Reason);
                        if (ReferenceEquals(fault, ex)) throw;
                        throw fault;
                    }

                    WaitForThrottling(guard, ++throttled, delay.Value);
                    continue;
                }

                if (IsSignInFailure(ex))
                {
                    changes.End(SqlRowOutcome.NotTaken);
                    WaitForSignIn(guard, usedToken, ref renewed);
                    continue;
                }

                // A SOAP fault without Dataverse detail is still an answer.
                changes.End(ex is FaultException ? SqlRowOutcome.Refused : SqlRowOutcome.Unknown);
                if (ex is FaultException) throw;
                throw Failed(guard, SqlStopKind.Connection, DataverseErrorFormatter.Format(ex));
            }
        }
    }

    /// <summary>Not passed on, because the engine retries these without a limit.</summary>
    private static void WaitForThrottling(SqlRunGuard guard, int times, TimeSpan delay)
    {
        if (times > guard.Limits.ThrottleRetries)
            throw Failed(guard, SqlStopKind.Limit, "Dataverse is still limiting requests from your account. Try again in a few minutes.");
        guard.WaitForThrottling(delay);
    }

    private void WaitForSignIn(SqlRunGuard guard, string usedToken, ref bool renewed)
    {
        _token?.Reject(usedToken);
        if (_token is null || renewed || !_token.WaitForNewer(usedToken, guard.Limits.TokenWait, guard.StopToken))
            throw Failed(guard, SqlStopKind.Connection, "Dataverse did not accept the sign-in. Sign in to this connection again, then try again.");
        renewed = true;
    }

    public EntityCollection RetrieveMultiple(QueryBase query) =>
        ((RetrieveMultipleResponse)Execute(new RetrieveMultipleRequest { Query = query })).EntityCollection;

    public Entity Retrieve(string entityName, Guid id, ColumnSet columnSet) => throw Write("Retrieve");
    public Guid Create(Entity entity) => throw Write("Create");
    public void Update(Entity entity) => throw Write("Update");
    public void Delete(string entityName, Guid id) => throw Write("Delete");
    public void Associate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) => throw Write("Associate");
    public void Disassociate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) => throw Write("Disassociate");

    /// <summary>Releases the client, after the request still in flight when a run was cancelled has ended.</summary>
    public void Dispose()
    {
        lock (_disposeGate)
        {
            if (_disposeRequested) return;
            _disposeRequested = true;
            if (_inFlight > 0) return;
        }

        (_client as IDisposable)?.Dispose();
    }

    /// <summary>
    /// Sends on another thread, so that a stop ends the wait at once. Dataverse cannot be told to give up: the
    /// request finishes in the background and keeps the client until then.
    /// </summary>
    private OrganizationResponse Send(OrganizationRequest request, CancellationToken stop)
    {
        _oneAtATime.Wait(stop);
        lock (_disposeGate)
        {
            if (_disposeRequested)
            {
                _oneAtATime.Release();
                throw new ObjectDisposedException(nameof(SqlOrganizationService));
            }
            _inFlight++;
        }

        var call = Task.Run(() =>
        {
            try
            {
                return _client.Execute(request) ?? throw new InvalidOperationException("Dataverse returned no answer.");
            }
            finally
            {
                bool dispose;
                lock (_disposeGate) dispose = --_inFlight == 0 && _disposeRequested;
                _oneAtATime.Release();
                if (dispose) (_client as IDisposable)?.Dispose();
            }
        }, CancellationToken.None);

        try
        {
            call.Wait(stop);
        }
        catch (OperationCanceledException)
        {
            // Read the abandoned call's error so it is not reported as unobserved.
            _ = call.ContinueWith(ended => _ = ended.Exception, TaskScheduler.Default);
            throw;
        }
        catch (AggregateException ex)
        {
            ExceptionDispatchInfo.Capture(ex.InnerException!).Throw();
        }

        return call.Result;
    }

    private SqlRunStoppedException Write(string message) =>
        Refused($"The query called the Dataverse message {message}. SQL Query does not allow that, so Dyno stopped it.");

    private SqlRunStoppedException Refused(string message)
    {
        var guard = _guard();
        guard.TryStop(SqlStopKind.Blocked, message);
        return new SqlRunStoppedException(guard.Reason!);
    }

    private static SqlRunStoppedException Failed(SqlRunGuard guard, SqlStopKind kind, string message)
    {
        guard.TryStop(kind, message);
        return new SqlRunStoppedException(guard.Reason!);
    }

    internal static FaultException<OrganizationServiceFault>? FaultIn(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is FaultException<OrganizationServiceFault> fault) return fault;
        }

        return null;
    }

    private static bool IsMissingTable(FaultException<OrganizationServiceFault> fault) =>
        fault.Detail.ErrorCode is unchecked((int)0x80040217) or unchecked((int)0x80041102)
        || (fault.Detail.Message ?? "").Contains("could not find", StringComparison.OrdinalIgnoreCase);

    /// <summary>Something does not exist. The engine skips a row of UPDATE or DELETE that fails with one of these.</summary>
    private static bool IsNotFound(FaultException<OrganizationServiceFault> fault) =>
        fault.Detail.ErrorCode is -2147185406 or -2147220969 or 404;

    /// <summary>Whether the error names the row's own record. The same codes also stand for a lookup's record, or come from a plug-in.</summary>
    private static bool IsAbout(FaultException<OrganizationServiceFault> fault, OrganizationRequest change) =>
        RecordOf(change) is { } id && id != Guid.Empty && (fault.Detail.Message ?? "").Contains(id.ToString(), StringComparison.OrdinalIgnoreCase);

    private static Guid? RecordOf(OrganizationRequest change) => change switch
    {
        UpdateRequest update => update.Target.Id,
        DeleteRequest delete => delete.Target.Id,
        ExecuteTransactionRequest { Requests: [var first, ..] } => RecordOf(first),
        _ => null,
    };

    /// <summary>Another request changed the same data at the same time. The engine sends the row again after 2 seconds.</summary>
    private static bool IsConcurrency(FaultException<OrganizationServiceFault> fault) => fault.Detail.ErrorCode == -2147188475;

    /// <summary>How long to wait, or null when the fault is not a service protection limit.</summary>
    private static TimeSpan? ThrottleDelay(FaultException<OrganizationServiceFault> fault)
    {
        // Elastic tables, then requests, execution time and concurrent requests in the 5-minute window.
        if (fault.Detail.ErrorCode is not (429 or -2147015902 or -2147015903 or -2147015898)) return null;
        var delay = fault.Detail.ErrorDetails is { } details && details.TryGetValue("Retry-After", out var value) && value is TimeSpan given
            ? given
            : TimeSpan.FromSeconds(2);
        return delay < TimeSpan.Zero ? TimeSpan.Zero : delay > TimeSpan.FromMinutes(5) ? TimeSpan.FromMinutes(5) : delay;
    }

    internal static bool IsSignInFailure(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is MessageSecurityException) return true;
            if (current is HttpRequestException { StatusCode: HttpStatusCode.Unauthorized }) return true;
            if (current is WebException { Response: HttpWebResponse { StatusCode: HttpStatusCode.Unauthorized } }) return true;
            if (Unauthorized().IsMatch(current.Message)) return true;
        }

        return false;
    }

    private static string TableOf(OrganizationRequest change) => change switch
    {
        CreateRequest create => create.Target.LogicalName,
        UpdateRequest update => update.Target.LogicalName,
        DeleteRequest delete => delete.Target.LogicalName,
        ExecuteTransactionRequest { Requests: [var first, ..] } => TableOf(first),
        _ => "a table",
    };

    private static string TableOf(string fetch) => EntityName().Match(fetch) is { Success: true } match ? match.Groups[1].Value : "a table";

    private static bool LaterPageWithoutCookie(string fetch) =>
        FetchStart().Match(fetch) is { Success: true } start
        && Page().Match(start.Value) is { Success: true } page
        && page.Groups[1].Value != "1"
        && !start.Value.Contains("paging-cookie", StringComparison.OrdinalIgnoreCase);

    [GeneratedRegex("""<entity\b[^>]*?\bname\s*=\s*["']([^"']+)["']""")]
    private static partial Regex EntityName();

    [GeneratedRegex("<fetch\\b(?:\"[^\"]*\"|'[^']*'|[^>\"'])*>")]
    private static partial Regex FetchStart();

    [GeneratedRegex("""\bpage\s*=\s*["'](\d+)["']""")]
    private static partial Regex Page();

    [GeneratedRegex(@"\b401\b.*\bUnauthori[sz]ed\b|\bUnauthori[sz]ed\b.*\b401\b", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex Unauthorized();
}
