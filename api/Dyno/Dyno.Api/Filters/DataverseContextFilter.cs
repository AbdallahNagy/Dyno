using Dyno.Api.Services;

namespace Dyno.Api.Filters;

/// <summary>
/// Endpoint filter that extracts the user's Bearer token and the target
/// Dataverse environment URL from request headers, validates them, and
/// stashes them on HttpContext.Items for downstream handlers.
/// </summary>
public class DataverseContextFilter(IConnectionStore connectionStore) : IEndpointFilter
{
    public const string ConnectionContextKey = "DataverseConnectionContext";

    public ValueTask<object?> InvokeAsync(
        EndpointFilterInvocationContext ctx,
        EndpointFilterDelegate next) =>
        DataverseConnectionHeaders.ApplyAsync(
            connectionStore,
            ctx,
            next,
            headerPrefix: "",
            ConnectionContextKey,
            missing: "Missing Authorization/X-Environment-Url headers or X-Connection-Name header.",
            unregistered: name => $"Connection \"{name}\" was not registered.");
}
