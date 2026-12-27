using System.Reflection;
using System.ServiceModel;
using System.Xml.Linq;
using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.Fetch;
using Xunit;

namespace Dyno.Api.Tests.Tools.Fetch;

public sealed class FetchMatchCountTests
{
    private const string Plain = "<fetch><entity name=\"account\"><attribute name=\"name\" /></entity></fetch>";

    [Theory]
    [InlineData("<fetch>", 17, false, 17)]
    [InlineData("<fetch count=\"50\">", 17, false, 17)]
    [InlineData("<fetch page=\"1\" count=\"50\">", 0, false, 0)]
    [InlineData("<fetch top=\"50\">", 17, false, 17)]
    [InlineData("<fetch top=\"50\">", 50, false, null)]
    [InlineData("<fetch count=\"50\">", 50, true, null)]
    [InlineData("<fetch page=\"2\" count=\"50\">", 17, false, null)]
    [InlineData("<fetch paging-cookie=\"x\">", 17, false, null)]
    public void One_page_tells_the_total_only_when_it_holds_every_match(string fetch, int rows, bool more, int? expected) =>
        Assert.Equal(expected, FetchMatchCount.FromPage($"{fetch}<entity name=\"account\" /></fetch>", rows, more));

    [Fact]
    public void The_count_keeps_filters_and_joins_and_drops_columns_order_and_paging()
    {
        const string fetchXml = """
            <fetch top="50" page="2" count="10" no-lock="true" returntotalrecordcount="true"><entity name="account"><attribute name="name" /><order attribute="name" />
            <filter><condition attribute="statecode" operator="eq" value="0" /><link-entity name="task" from="regardingobjectid" to="accountid" link-type="any"><attribute name="subject" /></link-entity></filter>
            <link-entity name="contact" from="contactid" to="primarycontactid" alias="c"><all-attributes /><order attribute="fullname" /><filter><condition attribute="fullname" operator="not-null" /></filter></link-entity></entity></fetch>
            """;
        const string expected = """
            <fetch no-lock="true" aggregate="true"><entity name="account"><attribute name="accountid" alias="matches" aggregate="count" />
            <filter><condition attribute="statecode" operator="eq" value="0" /><link-entity name="task" from="regardingobjectid" to="accountid" link-type="any" /></filter>
            <link-entity name="contact" from="contactid" to="primarycontactid" alias="c"><filter><condition attribute="fullname" operator="not-null" /></filter></link-entity></entity></fetch>
            """;

        var actual = FetchMatchCount.BuildAggregate(fetchXml, "accountid")!;

        Assert.Equal(XElement.Parse(expected).ToString(), XElement.Parse(actual).ToString());
    }

    [Fact]
    public void A_distinct_query_counts_each_record_once()
    {
        var count = XElement.Parse(FetchMatchCount.BuildAggregate(
            "<fetch distinct=\"true\"><entity name=\"account\"><attribute name=\"accountid\" /></entity></fetch>", "accountid")!)
            .Descendants("attribute").Single();

        Assert.Equal("countcolumn", (string?)count.Attribute("aggregate"));
        Assert.Equal("true", (string?)count.Attribute("distinct"));
    }

    [Fact]
    public void A_distinct_query_with_joined_columns_is_counted_by_its_own_rows()
    {
        const string fetchXml = "<fetch distinct=\"true\" top=\"5\"><entity name=\"account\"><attribute name=\"accountid\" /><link-entity name=\"contact\" from=\"parentcustomerid\" to=\"accountid\"><attribute name=\"fullname\" /></link-entity></entity></fetch>";

        Assert.Null(FetchMatchCount.BuildAggregate(fetchXml, "accountid"));
        var page = XElement.Parse(FetchMatchCount.BuildPage(fetchXml, "accountid", 1, null));
        Assert.Equal(["accountid", "fullname"], page.Descendants("attribute").Select(a => (string)a.Attribute("name")!));
        Assert.Equal("true", (string?)page.Attribute("distinct"));
        Assert.Null(page.Attribute("top"));
    }

    [Fact]
    public async Task Counts_with_one_aggregate_query()
    {
        var service = new FakeService(_ => Aggregate(1246));

        Assert.Equal(new FetchMatches(1246, false), await Count(service));
        Assert.Single(service.Queries);
    }

    [Fact]
    public async Task Stops_at_the_aggregate_limit()
    {
        var service = new FakeService(_ => throw Fault(unchecked((int)0x8004E023)));

        Assert.Equal(new FetchMatches(50_000, true), await Count(service));
        Assert.Single(service.Queries);
    }

    [Fact]
    public async Task Pages_through_the_ids_when_aggregates_are_refused()
    {
        var service = new FakeService(query => IsAggregate(query) ? throw Fault(-1)
            : (string?)query.Attribute("page") == "1" ? Page(5000, "next") : Page(17, null));

        Assert.Equal(new FetchMatches(5017, false), await Count(service));
        Assert.Equal("next", (string?)service.Queries[^1].Attribute("paging-cookie"));
        Assert.Equal(["accountid"], service.Queries[^1].Descendants("attribute").Select(a => (string)a.Attribute("name")!));
    }

    [Fact]
    public async Task Paging_stops_at_the_limit_too()
    {
        var service = new FakeService(query => IsAggregate(query) ? throw Fault(-1) : Page(5000, "next"));

        Assert.Equal(new FetchMatches(50_000, true), await Count(service));
        Assert.Equal(11, service.Queries.Count);
    }

    [Fact]
    public async Task A_query_that_cannot_run_reports_its_error()
    {
        var service = new FakeService(_ => throw Fault(-1));

        await Assert.ThrowsAsync<FaultException<OrganizationServiceFault>>(() => Count(service));
    }

    private static Task<FetchMatches> Count(FakeService service) =>
        FetchMatchCount.CountAsync(service.Client, Plain, "accountid", CancellationToken.None);

    private static bool IsAggregate(XElement query) => (string?)query.Attribute("aggregate") == "true";

    private static EntityCollection Aggregate(int value) =>
        new([new Entity("account") { ["matches"] = new AliasedValue("account", "accountid", value) }]);

    private static EntityCollection Page(int rows, string? cookie) =>
        new([.. Enumerable.Range(0, rows).Select(_ => new Entity("account"))]) { MoreRecords = cookie is not null, PagingCookie = cookie };

    private static FaultException<OrganizationServiceFault> Fault(int code) =>
        new(new OrganizationServiceFault { ErrorCode = code, Message = "Refused." }, new FaultReason("Refused."));

    private sealed class FakeService
    {
        public FakeService(Func<XElement, EntityCollection> answer)
        {
            Client = DispatchProxy.Create<IOrganizationServiceAsync2, Proxy>();
            ((Proxy)(object)Client).Answer = query =>
            {
                Queries.Add(query);
                return answer(query);
            };
        }

        public IOrganizationServiceAsync2 Client { get; }
        public List<XElement> Queries { get; } = [];
    }

    public class Proxy : DispatchProxy
    {
        public Func<XElement, EntityCollection> Answer { get; set; } = null!;

        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method?.Name != nameof(IOrganizationServiceAsync2.RetrieveMultipleAsync)) throw new NotSupportedException(method?.Name);
            try
            {
                return Task.FromResult(Answer(XElement.Parse(((FetchExpression)args![0]!).Query)));
            }
            catch (FaultException ex)
            {
                return Task.FromException<EntityCollection>(ex);
            }
        }
    }
}
