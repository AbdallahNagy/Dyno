using System.Reflection;
using System.Runtime.CompilerServices;
using Data8.PowerPlatform.Dataverse.Client;
using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;
using Dyno.Api.Tools.Agent;
using Xunit;

namespace Dyno.Api.Tests.Tools.Agent;

public sealed class DataverseAgentClientTests
{
    [Fact]
    public async Task An_on_premises_export_gets_a_longer_timeout_and_other_requests_keep_theirs()
    {
        var client = RecordingClient.Create();
        var agent = new DataverseAgentClient(client);

        await agent.ExecuteAsync(new OrganizationRequest("WhoAmI"), CancellationToken.None);
        await agent.ExecuteAsync(new OrganizationRequest("ExportSolution"), CancellationToken.None);

        Assert.Equal([TimeSpan.FromMinutes(2), DataverseAgentClient.OnPremisesExportTimeout], client.TimeoutPerRequest);
        Assert.Equal(TimeSpan.FromMinutes(2), client.Timeout);
    }

    /// <summary>
    /// An on-premises client that notes its timeout instead of sending. The real constructor connects to the server,
    /// so it is skipped and only the inner service that holds the timeout is put in.
    /// </summary>
    private sealed class RecordingClient : OnPremiseClient, IOrganizationServiceAsync2
    {
        private RecordingClient() : base("https://unused.contoso.com")
        {
        }

        public List<TimeSpan> TimeoutPerRequest { get; private set; } = [];

        public static RecordingClient Create()
        {
            var service = typeof(OnPremiseClient).GetField("_service", BindingFlags.Instance | BindingFlags.NonPublic)!;
            var client = (RecordingClient)RuntimeHelpers.GetUninitializedObject(typeof(RecordingClient));
            service.SetValue(client, DispatchProxy.Create(service.FieldType, typeof(TimeoutHolder)));
            client.TimeoutPerRequest = [];
            return client;
        }

        Task<OrganizationResponse> IOrganizationServiceAsync2.ExecuteAsync(OrganizationRequest request, CancellationToken cancellationToken)
        {
            TimeoutPerRequest.Add(Timeout);
            return Task.FromResult(new OrganizationResponse());
        }
    }

    public class TimeoutHolder : DispatchProxy
    {
        private TimeSpan timeout = TimeSpan.FromMinutes(2);

        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method!.Name == "get_Timeout") return timeout;
            timeout = (TimeSpan)args![0]!;
            return null;
        }
    }
}
