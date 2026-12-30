using Microsoft.PowerPlatform.Dataverse.Client;
using Dyno.Api.Utils;

namespace Dyno.Api.Services;

public interface ICurrentConnection
{
    DataverseConnectionContext Context { get; }
    string EnvironmentUrl { get; }
    IOrganizationServiceAsync2 CreateClient();
}

internal sealed class HttpContextCurrentConnection(
    IHttpContextAccessor accessor,
    DataverseClientFactory factory) : ICurrentConnection
{
    private HttpContext Http => accessor.HttpContext
        ?? throw new InvalidOperationException(
            "ICurrentConnection resolved outside of an HTTP request scope.");

    public DataverseConnectionContext Context => Http.GetDataverseConnectionContext();
    public string EnvironmentUrl => Http.GetEnvironmentUrl();
    public IOrganizationServiceAsync2 CreateClient() => Http.CreateDataverseClient(factory);
}
