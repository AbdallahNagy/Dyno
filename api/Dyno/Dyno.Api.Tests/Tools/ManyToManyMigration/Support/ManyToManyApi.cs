using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.PowerPlatform.Dataverse.Client;
using Dyno.Api.Services;

namespace Dyno.Api.Tests.Tools.ManyToManyMigration.Support;

/// <summary>
/// The real sidecar in memory, with the source and target environments replaced by fakes. Calls go through
/// the /api/many-to-many routes the desktop app uses.
/// </summary>
public sealed class ManyToManyApi : WebApplicationFactory<DataverseClientFactory>
{
    private const string Secret = "test-secret";
    public const string SourceUrl = "https://source.example.com";
    public const string TargetUrl = "https://target.example.com";

    public ManyToManyApi(FakeManyToManyDataverse source, FakeManyToManyDataverse target)
    {
        Source = source;
        Target = target;
    }

    public FakeManyToManyDataverse Source { get; }
    public FakeManyToManyDataverse Target { get; }

    protected override IHost CreateHost(IHostBuilder builder)
    {
        builder.ConfigureHostConfiguration(config => config.AddInMemoryCollection(
        [
            new("port", "0"),
            new("secret", Secret),
        ]));
        return base.CreateHost(builder);
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder) =>
        builder.ConfigureTestServices(services =>
            services.AddSingleton<DataverseClientFactory>(new FakeClientFactory(this)));

    public async Task<(int Status, JsonNode? Body)> PostAsync(string path, object body)
    {
        using var client = Client();
        var response = await client.PostAsJsonAsync(path, body);
        return ((int)response.StatusCode, await ReadAsync(response));
    }

    public async Task<(int Status, JsonNode? Body)> GetAsync(string path)
    {
        using var client = Client();
        var response = await client.GetAsync(path);
        return ((int)response.StatusCode, await ReadAsync(response));
    }

    public async Task<JsonNode> RunAsync(object body) =>
        await WaitForStatusAsync(await StartAsync(body), "completed", "failed");

    public async Task<string> StartAsync(object body)
    {
        var (status, started) = await PostAsync("/api/many-to-many/run", body);
        if (status != 200) throw new InvalidOperationException($"Run returned {status}: {started}");
        return (string)started!["jobId"]!;
    }

    public async Task<JsonNode> WaitForStatusAsync(string jobId, params string[] statuses)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(30);
        while (true)
        {
            var (_, job) = await GetAsync($"/api/many-to-many/jobs/{jobId}");
            if (job is not null && statuses.Contains((string)job["status"]!)) return job;
            if (DateTime.UtcNow > deadline) throw new TimeoutException(job?.ToJsonString());
            await Task.Delay(50);
        }
    }

    private HttpClient Client()
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Add("X-Local-Secret", Secret);
        client.DefaultRequestHeaders.Add("Authorization", "Bearer source-token");
        client.DefaultRequestHeaders.Add("X-Environment-Url", SourceUrl);
        client.DefaultRequestHeaders.Add("X-Target-Authorization", "Bearer target-token");
        client.DefaultRequestHeaders.Add("X-Target-Environment-Url", TargetUrl);
        return client;
    }

    private static async Task<JsonNode?> ReadAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        if (string.IsNullOrEmpty(text)) return null;
        try
        {
            return JsonNode.Parse(text);
        }
        catch (JsonException)
        {
            return JsonValue.Create(text);
        }
    }

    private sealed class FakeClientFactory(ManyToManyApi api) : DataverseClientFactory
    {
        public override IOrganizationServiceAsync2 Create(DataverseConnectionContext context)
        {
            var fake = context.EnvironmentUrl switch
            {
                SourceUrl => api.Source,
                TargetUrl => api.Target,
                _ => throw new InvalidOperationException($"Unknown environment {context.EnvironmentUrl}"),
            };
            return fake.AsService();
        }
    }
}
