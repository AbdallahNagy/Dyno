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
