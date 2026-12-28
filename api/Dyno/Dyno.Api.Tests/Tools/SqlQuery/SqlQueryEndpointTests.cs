using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Xml.Linq;
using Dyno.Api.Services;
using Dyno.Api.Tests.Tools.SqlQuery.Support;
using Dyno.Api.Tools.SqlQuery;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Xrm.Sdk.Messages;
using Xunit;

namespace Dyno.Api.Tests.Tools.SqlQuery;

/// <summary>The routes the tool calls, in the real sidecar. Only the Dataverse client is replaced.</summary>
public sealed class SqlQueryEndpointTests : IDisposable
{
    private readonly FakeSqlDataverse _fake = new();
    private readonly Sidecar _sidecar;
    private readonly HttpClient _http;

    public SqlQueryEndpointTests()
    {
        _sidecar = new Sidecar(_fake);
        _http = _sidecar.CreateClient();
        _http.DefaultRequestHeaders.Add("X-Local-Secret", Sidecar.Secret);
        _http.DefaultRequestHeaders.Add("Authorization", "Bearer token");
        _http.DefaultRequestHeaders.Add("X-Environment-Url", SqlRunner.Url);
    }

    public void Dispose()
    {
        _http.Dispose();
        _sidecar.Dispose();
    }

    [Fact]
    public async Task A_query_is_started_polled_exported_and_deleted()
    {
        var id = (await Ok("queries", new { sql = "SELECT TOP 3 accountid, name FROM account; PRINT 'x'", maxRows = 1000 })).GetProperty("queryId").GetString();

        var run = await Finished(id!);
        Assert.Equal("completed", run.GetProperty("status").GetString());
        Assert.Equal(3, run.GetProperty("resultSets")[0].GetProperty("rowCount").GetInt32());

        var page = await Get($"queries/{id}?set=0&after=1&take=1&messagesAfter=1");
        var row = Assert.Single(page.GetProperty("page").GetProperty("rows").EnumerateArray());
        Assert.Equal("account", row[0].GetProperty("table").GetString());
        Assert.Equal("Account 1", row[1].GetString());
        Assert.Equal("x", Assert.Single(page.GetProperty("messages").EnumerateArray()).GetProperty("text").GetString());

        var csv = await _http.GetAsync($"/api/sql-query/queries/{id}/results/0.csv");
        Assert.Equal("text/csv", csv.Content.Headers.ContentType?.MediaType);
        Assert.StartsWith("accountid,name\r\n00000001-", await csv.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync($"/api/sql-query/queries/{id}/results/1.csv")).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await _http.DeleteAsync($"/api/sql-query/queries/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync($"/api/sql-query/queries/{id}")).StatusCode);
    }

    [Fact]
    public async Task A_change_is_refused_before_anything_is_sent()
    {
        foreach (var path in new[] { "queries", "convert/sql-to-fetchxml" })
        {
            var (status, body) = await Post(path, new { sql = "SELECT 1\nUPDATE account SET name = 'x'" });

            Assert.Equal(HttpStatusCode.UnprocessableEntity, status);
            Assert.Equal(("notAllowed", "UPDATE", 2), (body.GetProperty("code").GetString(), body.GetProperty("statement").GetString(), body.GetProperty("line").GetInt32()));
        }

        Assert.Empty(_fake.Sent);
    }

    [Fact]
    public async Task A_change_that_only_looks_temporary_sends_nothing_either()
    {
        foreach (var disguised in SqlStaticCheckTests.Disguised)
        {
            var sql = $"CREATE TABLE #t (n nvarchar(100), name nvarchar(100)); INSERT INTO #t (n) VALUES ('q');\n{disguised[0]}";
            foreach (var path in new[] { "queries", "convert/sql-to-fetchxml" })
            {
                var (status, body) = await Post(path, new { sql });
                Assert.Equal((HttpStatusCode.UnprocessableEntity, "notAllowed", 2), (status, body.GetProperty("code").GetString(), body.GetProperty("line").GetInt32()));
            }
        }

        Assert.Empty(_fake.Sent);
    }

    [Fact]
    public async Task Cancel_ends_a_running_query()
    {
        var id = (await Ok("queries", new { sql = "WHILE 1 = 1 BEGIN DECLARE @n int; END" })).GetProperty("queryId").GetString();

        Assert.Equal("cancelling", (await Ok($"queries/{id}/cancel", new { })).GetProperty("status").GetString());

        Assert.Equal("cancelled", (await Finished(id!)).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Sql_converts_to_fetchxml_without_running()
    {
        var converted = await Ok("convert/sql-to-fetchxml", new { sql = "SELECT a.name FROM account a INNER JOIN contact c ON a.primarycontactid = c.contactid WHERE a.name LIKE 'A%'" });

        Assert.True(converted.GetProperty("complete").GetBoolean());
        var query = Assert.Single(converted.GetProperty("queries").EnumerateArray());
        Assert.Equal("account", query.GetProperty("table").GetString());
        var fetch = XElement.Parse(query.GetProperty("fetchXml").GetString()!);
        Assert.Equal("contact", (string?)fetch.Descendants("link-entity").Single().Attribute("name"));
        Assert.Equal("A%", (string?)fetch.Descendants("condition").Single().Attribute("value"));
        Assert.Empty(_fake.QueriesOf("account"));
    }

    [Theory]
    [InlineData("SELECT name FROM account UNION SELECT fullname FROM contact", 2)]
    [InlineData("DECLARE @n nvarchar(10) = 'x'; SELECT name FROM account WHERE name = @n", 1)]
    [InlineData("SELECT UPPER(name) AS n FROM account", 1)]
    public async Task Fetchxml_that_is_only_part_of_the_query_is_marked(string sql, int queries)
    {
        var converted = await Ok("convert/sql-to-fetchxml", new { sql });

        Assert.False(converted.GetProperty("complete").GetBoolean());
        Assert.Equal(queries, converted.GetProperty("queries").GetArrayLength());
        Assert.DoesNotContain("MarkMpn", converted.GetRawText());
    }

    [Fact]
    public async Task Fetchxml_converts_to_sql_and_warns_about_functions_other_tools_lack()
    {
        var plain = await Ok("convert/fetchxml-to-sql", new { fetchXml = "<fetch><entity name='account'><attribute name='name'/></entity></fetch>" });
        Assert.Contains("SELECT", plain.GetProperty("sql").GetString());
        Assert.Contains("account", plain.GetProperty("sql").GetString());
        Assert.Empty(plain.GetProperty("warnings").EnumerateArray());

        var special = await Ok("convert/fetchxml-to-sql", new
        {
            fetchXml = "<fetch><entity name='account'><attribute name='name'/><filter><condition attribute='createdon' operator='last-x-days' value='7'/></filter></entity></fetch>",
        });
        Assert.Contains("lastxdays", special.GetProperty("sql").GetString());
        Assert.Contains("lastxdays", Assert.Single(special.GetProperty("warnings").EnumerateArray()).GetString());
    }

    [Theory]
    [InlineData("", "Enter the FetchXML to convert.")]
    [InlineData("<fetch>", "This is not valid XML.")]
    [InlineData("<grid/>", "The FetchXML must start with a fetch element.")]
    [InlineData("<fetch/>", "The fetch element must contain one entity element with a name.")]
    [InlineData("<fetch><entity name='nope'><attribute name='a'/><filter><condition attribute='a' operator='eq' value='1'/></filter></entity></fetch>", "")]
    public async Task Fetchxml_that_cannot_be_converted_says_why(string fetchXml, string message)
    {
        var (status, body) = await Post("convert/fetchxml-to-sql", new { fetchXml });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, status);
        Assert.StartsWith(message, body.GetProperty("message").GetString());
    }

    [Theory]
    [InlineData("SELECT * FROM acc", "account", "Table", "Account")]
    [InlineData("SELECT * FROM metadata.ent", "entity", "Table", null)]
    [InlineData("SELECT nam| FROM account", "name", "Column", "Account Name")]
    [InlineData("SELECT * FROM account INNER JOIN con", "contact", "Join", null)]
    [InlineData("SELECT coun| FROM account", "COUNT", "Function", null)]
    public async Task Suggests_tables_columns_joins_and_functions_on_first_use(string sql, string text, string kind, string? detail)
    {
        var position = sql.IndexOf('|') is >= 0 and var marked ? marked : sql.Length;

        var suggestions = await Ok("complete", new { sql = sql.Replace("|", ""), position });

        var item = suggestions.GetProperty("items").EnumerateArray()
            .FirstOrDefault(item => item.GetProperty("text").GetString()!.Contains(text, StringComparison.OrdinalIgnoreCase) && item.GetProperty("kind").GetString() == kind);
        Assert.True(item.ValueKind == JsonValueKind.Object, suggestions.GetRawText());
        if (detail is not null) Assert.Equal(detail, item.GetProperty("detail").GetString());
        Assert.True(suggestions.GetProperty("replaceLength").GetInt32() > 0);
    }

    /// <summary>Each of these ended the sidecar, or was a step away from it.</summary>
    [Fact]
    public async Task Sql_and_fetchxml_that_are_too_deep_are_refused_everywhere_and_the_sidecar_stays()
    {
        var conditions = "SELECT name FROM account WHERE\n" + string.Join(" OR ", Enumerable.Range(0, 10_000).Select(i => $"name = '{i}'"));
        var parentheses = $"SELECT {new string('(', 1_000)}1{new string(')', 1_000)} AS n";
        var comments = string.Concat(Enumerable.Repeat("/*", 100_000)) + " SELECT * FROM acc";
        foreach (var sql in new[] { conditions, parentheses, comments })
        {
            foreach (var path in new[] { "queries", "convert/sql-to-fetchxml" })
            {
                var (status, body) = await Post(path, new { sql });
                Assert.Equal((HttpStatusCode.UnprocessableEntity, "sql"), (status, body.GetProperty("code").GetString()));
                Assert.Equal(sql == conditions ? 2 : 1, body.GetProperty("line").GetInt32());
            }

            await Ok("complete", new { sql, position = sql.Length });
        }

        foreach (var before in new[] { string.Concat(Enumerable.Repeat("/**/", 6_000)), $"SELECT {new string('(', 200)}1; " })
        {
            var sql = before + "SELECT * FROM acc";
            Assert.Empty((await Ok("complete", new { sql, position = sql.Length })).GetProperty("items").EnumerateArray());
        }

        var filters = $"<fetch><entity name='account'>{string.Concat(Enumerable.Repeat("<filter>", 20_000))}{string.Concat(Enumerable.Repeat("</filter>", 20_000))}</entity></fetch>";
        var (refused, problem) = await Post("convert/fetchxml-to-sql", new { fetchXml = filters });
        Assert.Equal((HttpStatusCode.UnprocessableEntity, "Line 1: the FetchXML is nested more than 50 levels deep."), (refused, problem.GetProperty("message").GetString()));
        Assert.Empty(_fake.Queries);
    }

    [Fact]
    public async Task Conversions_work_up_to_their_limits()
    {
        var most = await Ok("convert/sql-to-fetchxml", new { sql = "SELECT name FROM account WHERE " + string.Join(" OR ", Enumerable.Range(0, SqlSizeCheckTests.MostTerms).Select(i => $"name = '{i}'")) });
        Assert.Contains($"value=\"{SqlSizeCheckTests.MostTerms - 1}\"", most.GetProperty("queries")[0].GetProperty("fetchXml").GetString());

        // The filter around the conditions counts too.
        Assert.Contains("'499'", (await Ok("convert/fetchxml-to-sql", new { fetchXml = Conditions(499) })).GetProperty("sql").GetString());
        var (status, body) = await Post("convert/fetchxml-to-sql", new { fetchXml = Conditions(500) });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, status);
        Assert.StartsWith("Line 1: the FetchXML has more than 500 filters, conditions and links.", body.GetProperty("message").GetString());

        var values = await Ok("convert/fetchxml-to-sql", new
        {
            fetchXml = $"<fetch><entity name='account'><filter><condition attribute='name' operator='in'>{string.Concat(Enumerable.Range(0, 5_000).Select(i => $"<value>v{i}</value>"))}</condition></filter></entity></fetch>",
        });
        Assert.Contains("'v4999'", values.GetProperty("sql").GetString());

        static string Conditions(int count) =>
            $"<fetch><entity name='account'><attribute name='name'/><filter type='or'>{string.Concat(Enumerable.Range(1, count).Select(i => $"<condition attribute='name' operator='eq' value='{i}'/>"))}</filter></entity></fetch>";
    }

    [Fact]
    public void The_sidecar_limits_how_long_a_regular_expression_may_match()
    {
        // .NET reads this once and only as a TimeSpan, so a value of another type would be ignored.
        Assert.Equal(TimeSpan.FromSeconds(10), AppContext.GetData("REGEX_DEFAULT_MATCH_TIMEOUT"));
    }

    [Theory]
    [InlineData("INSERT INTO acc")]
    [InlineData("UPDATE acc")]
    [InlineData("DELETE FROM acc")]
    [InlineData("EXEC Who")]
    [InlineData("SELECT * FROM archive.acc")]
    [InlineData("SELECT * FROM WhoAm")]
    public async Task Never_suggests_what_it_would_refuse_to_run(string sql)
    {
        var suggestions = await Ok("complete", new { sql, position = sql.Length });

        Assert.Empty(suggestions.GetProperty("items").EnumerateArray());
    }

    [Fact]
    public async Task A_lost_connection_while_suggesting_is_reported_and_the_next_try_works()
    {
        _fake.BeforeAnswer = _ => throw new HttpRequestException("offline");
        var (status, body) = await Post("complete", new { sql = "SELECT * FROM acc", position = 17 });
        Assert.Equal((HttpStatusCode.BadGateway, "connection", "offline"), (status, body.GetProperty("code").GetString(), body.GetProperty("message").GetString()));

        _fake.BeforeAnswer = null;
        Assert.NotEmpty((await Ok("complete", new { sql = "SELECT * FROM acc", position = 17 })).GetProperty("items").EnumerateArray());
    }

    [Fact]
    public async Task Refresh_reads_the_tables_again()
    {
        await Ok("complete", new { sql = "SELECT * FROM acc", position = 17 });
        await Ok("complete", new { sql = "SELECT * FROM acco", position = 18 });
        Assert.Single(_fake.Sent.OfType<RetrieveMetadataChangesRequest>());

        Assert.Equal(HttpStatusCode.NoContent, (await _http.PostAsync("/api/sql-query/metadata/refresh", null)).StatusCode);

        await Ok("complete", new { sql = "SELECT * FROM acc", position = 17 });
        Assert.Equal(2, _fake.Sent.OfType<RetrieveMetadataChangesRequest>().Count());
    }

    private async Task<JsonElement> Finished(string id)
    {
        for (var i = 0; i < 300; i++)
        {
            var run = await Get($"queries/{id}?set=0");
            if (run.GetProperty("status").GetString() is not ("running" or "cancelling")) return run;
            await Task.Delay(50);
        }

        throw new TimeoutException();
    }

    private async Task<JsonElement> Get(string path) => await _http.GetFromJsonAsync<JsonElement>($"/api/sql-query/{path}");

    private async Task<JsonElement> Ok(string path, object body)
    {
        var (status, json) = await Post(path, body);
        Assert.True(status == HttpStatusCode.OK, $"{status}: {json}");
        return json;
    }

    private async Task<(HttpStatusCode Status, JsonElement Body)> Post(string path, object body)
    {
        var response = await _http.PostAsJsonAsync($"/api/sql-query/{path}", body);
        return (response.StatusCode, await response.Content.ReadFromJsonAsync<JsonElement>());
    }

    private sealed class Sidecar(FakeSqlDataverse fake) : WebApplicationFactory<DataverseClientFactory>
    {
        public const string Secret = "test-secret";

        protected override IHost CreateHost(IHostBuilder builder)
        {
            builder.ConfigureHostConfiguration(config => config.AddInMemoryCollection([new("port", "0"), new("secret", Secret)]));
            return base.CreateHost(builder);
        }

        protected override void ConfigureWebHost(IWebHostBuilder builder) =>
            builder.ConfigureTestServices(services => services.AddSingleton<DataverseClientFactory>(new FakeClientFactory(fake)));
    }
}
