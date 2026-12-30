using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.ManyToManyMigration;

/// <summary>The Dataverse calls the Many-to-Many Migration tool makes on one connection.</summary>
public interface IManyToManyClient
{
    Task<EntityCollection> RetrieveMultipleAsync(QueryBase query, CancellationToken cancellationToken);

    Task<OrganizationResponse> ExecuteAsync(OrganizationRequest request, CancellationToken cancellationToken);
}

/// <summary>Owns the SDK client it wraps and disposes it.</summary>
public sealed class DataverseManyToManyClient(IOrganizationServiceAsync2 service) : IManyToManyClient, IDisposable
{
    public Task<EntityCollection> RetrieveMultipleAsync(QueryBase query, CancellationToken cancellationToken) =>
        service.RetrieveMultipleAsync(query, cancellationToken);

    public Task<OrganizationResponse> ExecuteAsync(OrganizationRequest request, CancellationToken cancellationToken) =>
        service.ExecuteAsync(request, cancellationToken);

    public void Dispose() => (service as IDisposable)?.Dispose();
}
