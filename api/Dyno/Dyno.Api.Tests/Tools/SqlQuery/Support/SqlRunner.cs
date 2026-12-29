using System.Text;
using Dyno.Api.Services;
using Dyno.Api.Tools.SqlQuery;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.PowerPlatform.Dataverse.Client;
using Xunit;

namespace Dyno.Api.Tests.Tools.SqlQuery.Support;

/// <summary>Runs queries as the endpoints do, against <see cref="FakeSqlDataverse"/>, with limits a test can lower.</summary>
public sealed class SqlRunner : IDisposable
{
    public const string Url = "https://example.crm.dynamics.com";

    public SqlRunner(FakeSqlDataverse fake, SqlQueryLimits? limits = null)
    {
        Factory = new FakeClientFactory(fake);
        Environments = new SqlEnvironments(Factory);
        Runs = new SqlQueryRuns(Environments, NullLogger<SqlQueryRuns>.Instance, TimeProvider.System, limits ?? SqlQueryLimits.Default);
    }

    public FakeClientFactory Factory { get; }
    public SqlEnvironments Environments { get; }
    public SqlQueryRuns Runs { get; }
    public DataverseConnectionContext Connection { get; set; } = new OnlineConnectionContext(Url, "token");

    /// <summary>Runs to the end. Always goes past the static check, so tests can reach the second layer.</summary>
    public SqlRunDto Run(string sql, int? maxRows = null, int? set = null) => Finish(Runs.Start(Connection, sql, maxRows)).ToDto(set: set);

    /// <summary>Starts a query that may change data, after the same check as the endpoint.</summary>
    public SqlQueryRun StartChanging(string sql)
    {
        var (problem, changes) = SqlThread.Run(() => (SqlStaticCheck.Check(sql, true, out var found), found)).GetAwaiter().GetResult();
        Assert.Null(problem);
        return Runs.Start(Connection, sql, null, changes);
    }

    /// <summary>Runs a query to its end, allowing its one change.</summary>
    public SqlRunDto Change(string sql)
    {
        var run = StartChanging(sql);
        Assert.True(run.Guard.Changes!.Answer(Question(run).Id, true));
        return Finish(run).ToDto();
    }

    /// <summary>Waits until the run asks something, other than what it asked before.</summary>
    public static SqlConfirmationDto Question(SqlQueryRun run, Guid? before = null)
    {
        SqlConfirmationDto? question = null;
        Assert.True(SpinWait.SpinUntil(() => (question = run.ToDto().Confirmation) is not null && question.Id != before, TimeSpan.FromSeconds(30)), $"The query asked nothing. {run.ToDto().Error?.Message}");
        return question!;
    }

    public static SqlQueryRun Finish(SqlQueryRun run)
    {
        Assert.True(SpinWait.SpinUntil(() => run.IsFinished, TimeSpan.FromSeconds(30)), "The query did not end.");
        return run;
    }

    public void Dispose() => Runs.Dispose();

    /// <summary>A token with the claims Dyno reads. The signature is not checked here.</summary>
    public static string Token(string user, int expires, int? issued = null)
    {
        var claims = $$"""{"tid":"t","oid":"{{user}}","exp":{{expires}}{{(issued is null ? "" : $",\"iat\":{issued}")}}}""";
        return $"e30.{Convert.ToBase64String(Encoding.UTF8.GetBytes(claims)).TrimEnd('=').Replace('+', '-').Replace('/', '_')}.x";
    }
}

public sealed class FakeClientFactory(FakeSqlDataverse fake) : DataverseClientFactory
{
    /// <summary>Reads the token a client would send now.</summary>
    public Func<string> CurrentToken { get; private set; } = () => "";
    public int Created;
    /// <summary>Runs before a client is handed out. It may block to act as a slow server.</summary>
    public Action? BeforeCreate { get; set; }

    public override IOrganizationServiceAsync2 Create(DataverseConnectionContext context, Func<string> currentToken)
    {
        CurrentToken = currentToken;
        BeforeCreate?.Invoke();
        Interlocked.Increment(ref Created);
        return fake.AsService();
    }
}
