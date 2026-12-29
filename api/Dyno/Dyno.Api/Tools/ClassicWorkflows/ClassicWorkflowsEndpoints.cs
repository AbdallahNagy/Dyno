using System.Text.Json;
using System.Text.Json.Serialization;
using Dyno.Api.Filters;
using Dyno.Api.Services;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.ClassicWorkflows;

public static class ClassicWorkflowsEndpoints
{
    /// <summary>
    /// A condition inside a condition takes several levels of JSON, so a deep process goes past the usual limit of 64.
    /// ClassicXaml.MaxDepth keeps this in bounds.
    /// </summary>
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 4 * ClassicXaml.MaxDepth,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static IEndpointRouteBuilder MapClassicWorkflowsEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/classic-workflows")
            .AddEndpointFilter<DataverseContextFilter>();

        group.MapGet("/", async (HttpContext ctx, DataverseClientFactory factory, CancellationToken ct) =>
            ToHttp(await Service(ctx, factory).GetProcessesAsync(ct)));

        group.MapGet("/{workflowId:guid}", async (Guid workflowId, HttpContext ctx, DataverseClientFactory factory, CancellationToken ct) =>
            ToHttp(await Service(ctx, factory).GetProcessAsync(workflowId, ct)));

        group.MapGet("/{workflowId:guid}/xaml", async (Guid workflowId, HttpContext ctx, DataverseClientFactory factory, CancellationToken ct) =>
            ToHttp(await Service(ctx, factory).GetXamlAsync(workflowId, ct)));

        return app;
    }

    private static ClassicWorkflowsService Service(HttpContext ctx, DataverseClientFactory factory) =>
        new(new DataverseClassicWorkflowsClient(ctx.CreateDataverseClient(factory)));

    private static IResult ToHttp<T>(ClassicWorkflowsResult<T> result) =>
        result.Problem is null
            ? Results.Json(result.Value, Json)
            : Results.Json(new { code = result.Problem.Code, message = result.Problem.Message }, statusCode: result.Problem.Status);
}
