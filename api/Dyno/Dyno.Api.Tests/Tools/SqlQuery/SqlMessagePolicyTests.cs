using System.Xml.Linq;
using Dyno.Api.Services;
using Dyno.Api.Tests.Tools.SqlQuery.Support;
using Dyno.Api.Tools.SqlQuery;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;
using Xunit;

namespace Dyno.Api.Tests.Tools.SqlQuery;

public sealed class SqlMessagePolicyTests
{
    private static readonly SqlQueryLimits Limits = new() { TokenWait = TimeSpan.Zero };

    [Fact]
    public void Only_reads_are_allowed()
    {
        Assert.Null(SqlMessagePolicy.Refuse(new RetrieveMultipleRequest { Query = new FetchExpression("<fetch><entity name='account'/></fetch>") }));
        Assert.Null(SqlMessagePolicy.Refuse(new RetrieveEntityRequest { LogicalName = "account" }));
        Assert.Null(SqlMessagePolicy.Refuse(new RetrieveMetadataChangesRequest()));
        Assert.Null(SqlMessagePolicy.Refuse(new RetrieveTotalRecordCountRequest { EntityNames = ["account"] }));
        Assert.Null(SqlMessagePolicy.Refuse(new WhoAmIRequest()));

        Assert.Contains("message Update", SqlMessagePolicy.Refuse(new UpdateRequest()));
        Assert.Contains("message ExecuteMultiple", SqlMessagePolicy.Refuse(new ExecuteMultipleRequest()));
        Assert.Contains("message Retrieve.", SqlMessagePolicy.Refuse(new RetrieveRequest()));
        Assert.Contains("message new_Anything", SqlMessagePolicy.Refuse(new OrganizationRequest("new_Anything")));
        // A read class with another name on it is that other message.
        Assert.Contains("message Delete", SqlMessagePolicy.Refuse(new WhoAmIRequest { RequestName = "Delete" }));
    }

    [Theory]
    [InlineData("BypassCustomPluginExecution")]
    [InlineData("BypassBusinessLogicExecution")]
    [InlineData("BypassBusinessLogicExecutionStepIds")]
    [InlineData("SuppressCallbackRegistrationExpanderJob")]
    public void A_read_that_skips_custom_logic_is_refused(string parameter)
    {
        var request = new RetrieveMultipleRequest { Query = new FetchExpression("<fetch/>") };
        request[parameter] = true;

        Assert.Contains(parameter, SqlMessagePolicy.Refuse(request));
    }

    [Fact]
    public void Retained_data_is_refused() =>
        Assert.NotNull(SqlMessagePolicy.Refuse(new RetrieveMultipleRequest { Query = new FetchExpression("<fetch top='1' datasource='archive'><entity name='account'/></fetch>") }));

    [Fact]
    public void A_write_never_reaches_dataverse_and_ends_the_run_for_good()
    {
        var fake = new FakeSqlDataverse();
        var guard = new SqlRunGuard(Limits);
        using var service = Service(fake, guard);

        Assert.Throws<SqlRunStoppedException>(() => service.Create(new Entity("account")));
        Assert.Throws<SqlRunStoppedException>(() => service.Update(new Entity("account")));
        Assert.Throws<SqlRunStoppedException>(() => service.Delete("account", Guid.NewGuid()));
        Assert.Throws<SqlRunStoppedException>(() => service.CallerId = Guid.NewGuid());
        Assert.Throws<SqlRunStoppedException>(() => service.Execute(new DeleteRequest()));
        Assert.Throws<SqlRunStoppedException>(() => service.RetrieveMultiple(new FetchExpression("<fetch><entity name='account'/></fetch>")));

        Assert.Empty(fake.Sent);
        Assert.Equal(SqlStopKind.Blocked, guard.Reason?.Kind);
        Assert.Contains("message Create", guard.Reason?.Message);
    }

    // These skip the static check, so the engine itself is what tries to change data.
    [Theory]
    [InlineData("UPDATE account SET name = 'x' WHERE accountid = '00000001-0000-0000-0000-000000000000'")]
    [InlineData("DELETE FROM account WHERE accountid = '00000001-0000-0000-0000-000000000000'")]
    [InlineData("INSERT INTO account (name) VALUES ('x')")]
    [InlineData("BEGIN TRY INSERT INTO account (name) VALUES ('x') END TRY BEGIN CATCH SELECT name FROM account END CATCH")]
    [InlineData("EXEC WhoAmI")]
    [InlineData("SELECT * FROM WhoAmI()")]
    [InlineData("EXEC sp_executesql N'DELETE FROM account WHERE name = ''x'''")]
    public void The_engine_cannot_write_even_without_the_static_check(string sql)
    {
        var fake = new FakeSqlDataverse();
        using var runner = new SqlRunner(fake, Limits);

        var run = runner.Run(sql);

        Assert.Equal(SqlRunStatus.Failed, run.Status);
        Assert.DoesNotContain(fake.Sent, request => SqlMessagePolicy.Refuse(request) is not null);
        Assert.DoesNotContain(fake.Sent, request => request is WhoAmIRequest);
        Assert.Empty(run.ResultSets);
    }

    [Fact]
    public void On_premises_gets_only_the_fetchxml_that_is_known_to_work()
    {
        const string sql = "SELECT fullname FROM contact WHERE contactid IN (SELECT primarycontactid FROM account WHERE name = address1_city)";
        var online = Fetch("9.2.24000.1", new OnlineConnectionContext(SqlRunner.Url, "token"));
        var onPremises = Fetch("9.1.51.43", new OnPremisesConnectionContext("https://crm.example.com/org", "ad", "user", "secret", "domain"));

        Assert.Contains((string?)online.Descendants("link-entity").Single().Attribute("link-type"), new[] { "exists", "in", "any" });
        Assert.NotEmpty(online.Descendants().Attributes("valueof"));
        Assert.All(onPremises.Descendants("link-entity"), link => Assert.Contains((string?)link.Attribute("link-type"), new[] { null, "inner", "outer" }));
        Assert.Empty(onPremises.Descendants().Attributes("valueof"));

        XElement Fetch(string version, DataverseConnectionContext connection)
        {
            var fake = new FakeSqlDataverse { Version = version };
            using var runner = new SqlRunner(fake) { Connection = connection };
            using var use = runner.Environments.Get(connection);
            using var service = runner.Environments.Connect(connection, use.Environment, new SqlRunGuard(Limits));
            var converted = SqlConversions.ToFetchXml(sql, use.Environment, service);
            return new XElement("all", converted.Queries.Select(query => XElement.Parse(query.FetchXml)));
        }
    }

    private static SqlOrganizationService Service(FakeSqlDataverse fake, SqlRunGuard guard) =>
        new(fake.AsService(), "example", new Version(9, 2), null, () => guard);
}
