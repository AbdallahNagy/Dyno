using Dyno.Api.Filters;
using Dyno.Api.Services;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.BulkDataUpdater;

public static class BulkDataUpdaterEndpoints
{
    public static IEndpointRouteBuilder MapBulkDataUpdaterEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/bulk-data-updater")
            .AddEndpointFilter<DataverseContextFilter>();

        group.MapGet("/capabilities", async (string? entity, HttpContext ctx, DataverseClientFactory factory, CancellationToken ct) =>
            ToHttp(await Service(ctx, factory).GetCapabilitiesAsync(entity, ct)));

        group.MapPost("/runs", async (
            StartRunBody body,
            HttpContext ctx,
            DataverseClientFactory factory,
            IBulkDataUpdaterJobStore store,
            CancellationToken ct) =>
        {
            var prepared = await Service(ctx, factory).PrepareRunAsync(body, ct);
            if (prepared.Problem is not null) return ToHttp(prepared);

            var jobId = store.Save(prepared.Value!, ctx.GetDataverseConnectionContext());
            return Results.Ok(new { jobId });
        });

        group.MapGet("/runs/{jobId:guid}", (Guid jobId, int? after, IBulkDataUpdaterJobStore store) =>
            store.Get(jobId) is { } job ? Results.Ok(job.ToDto(after ?? 0)) : Results.NotFound());

        group.MapPost("/runs/{jobId:guid}/cancel", (Guid jobId, IBulkDataUpdaterJobStore store) =>
        {
            var job = store.Get(jobId);
            if (job is null) return Results.NotFound();
            job.RequestCancel();
            return Results.Ok(job.ToDto(int.MaxValue));
        });

        return app;
    }

    private static BulkDataUpdaterService Service(HttpContext ctx, DataverseClientFactory factory) =>
        new(new DataverseBulkDataUpdaterClient(ctx.CreateDataverseClient(factory)));

    private static IResult ToHttp<T>(BulkDataUpdaterResult<T> result) =>
        result.Problem is null
            ? Results.Ok(result.Value)
            : Results.Json(
                new { code = result.Problem.Code, message = result.Problem.Message },
                statusCode: result.Problem.Status);
}
