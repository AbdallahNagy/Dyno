using Dyno.Api.Services;

namespace Dyno.Api.Filters;

public class DataverseTargetContextFilter(IConnectionStore connectionStore) : IEndpointFilter
{
    public const string TargetConnectionContextKey = "DataverseTargetConnectionContext";

    public ValueTask<object?> InvokeAsync(
        EndpointFilterInvocationContext ctx,
        EndpointFilterDelegate next) =>
        DataverseConnectionHeaders.ApplyAsync(
            connectionStore,
            ctx,
            next,
            headerPrefix: "X-Target-",
            TargetConnectionContextKey,
            missing: "Missing X-Target-Authorization/X-Target-Environment-Url headers or X-Target-Connection-Name header.",
            unregistered: name => $"Target connection \"{name}\" was not registered.");
}

internal static class DataverseConnectionHeaders
{
    public static async ValueTask<object?> ApplyAsync(
        IConnectionStore connectionStore,
        EndpointFilterInvocationContext ctx,
        EndpointFilterDelegate next,
        string headerPrefix,
        string itemsKey,
        string missing,
        Func<string, string> unregistered)
    {
        var http = ctx.HttpContext;

        var authHeader = headerPrefix.Length == 0 ? "Authorization" : $"{headerPrefix}Authorization";
        var envHeader = headerPrefix.Length == 0 ? "X-Environment-Url" : $"{headerPrefix}Environment-Url";
        var nameHeader = headerPrefix.Length == 0 ? "X-Connection-Name" : $"{headerPrefix}Connection-Name";

        var auth = http.Request.Headers[authHeader].FirstOrDefault();
        var token = auth?.StartsWith("Bearer ", StringComparison.Ordinal) == true
            ? auth["Bearer ".Length..]
            : null;
        var envUrl = http.Request.Headers[envHeader].FirstOrDefault();

        if (!string.IsNullOrEmpty(token) && !string.IsNullOrEmpty(envUrl))
        {
            http.Items[itemsKey] = new OnlineConnectionContext(envUrl, token);

            return await next(ctx);
        }

        var connectionName = http.Request.Headers[nameHeader].FirstOrDefault();
        if (!string.IsNullOrEmpty(connectionName))
        {
            var connection = connectionStore.Get(connectionName);
            if (connection is null)
                return Results.BadRequest(unregistered(connectionName));

            http.Items[itemsKey] = connection;

            return await next(ctx);
        }

        return Results.BadRequest(missing);
    }
}
