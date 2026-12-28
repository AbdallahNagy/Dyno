using System.Text;
using Dyno.Api.Filters;
using Dyno.Api.Services;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.SqlQuery;

public static class SqlQueryEndpoints
{
    /// <summary>A conversion or suggestion reads table definitions only, so it gets less than a query.</summary>
    private static readonly SqlQueryLimits ShortLimits = SqlQueryLimits.Default with { Requests = 200, RunTime = TimeSpan.FromMinutes(1) };

    public static IServiceCollection AddSqlQuery(this IServiceCollection services) =>
        services.AddSingleton<SqlEnvironments>().AddSingleton<SqlQueryRuns>();

    public static IEndpointRouteBuilder MapSqlQueryEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/sql-query").AddEndpointFilter<DataverseContextFilter>();

        group.MapPost("/queries", (StartQueryBody body, HttpContext ctx, SqlQueryRuns runs) =>
        {
            if (Check(body.Sql) is { } problem) return ToHttp(problem);
            return Results.Ok(new { queryId = runs.Start(ctx.GetDataverseConnectionContext(), body.Sql!, body.MaxRows).Id });
        });

        group.MapGet("/queries/{id:guid}", (Guid id, int? set, int? after, int? take, int? messagesAfter, HttpContext ctx, SqlQueryRuns runs) =>
            runs.Get(id, ctx.GetDataverseConnectionContext()) is { } run
                ? Results.Ok(run.ToDto(messagesAfter ?? 0, set, after ?? 0, take ?? SqlQueryLimits.HighestMaxRows))
                : Results.NotFound());

        group.MapPost("/queries/{id:guid}/cancel", (Guid id, HttpContext ctx, SqlQueryRuns runs) =>
        {
            if (runs.Get(id, ctx.GetDataverseConnectionContext()) is not { } run) return Results.NotFound();
            run.Cancel();
            return Results.Ok(run.ToDto(int.MaxValue));
        });

        group.MapGet("/queries/{id:guid}/results/{set:int}.csv", (Guid id, int set, HttpContext ctx, SqlQueryRuns runs) =>
            runs.Get(id, ctx.GetDataverseConnectionContext())?.ToCsv(set) is { } csv
                ? Results.Text(csv, "text/csv", Encoding.UTF8)
                : Results.NotFound());

        group.MapDelete("/queries/{id:guid}", (Guid id, HttpContext ctx, SqlQueryRuns runs) =>
        {
            runs.Remove(id, ctx.GetDataverseConnectionContext());
            return Results.NoContent();
        });

        group.MapPost("/convert/sql-to-fetchxml", async (SqlTextBody body, HttpContext ctx, SqlEnvironments environments) =>
            Check(body.Sql) is { } problem
                ? ToHttp(problem)
                : await Convert(ctx, environments, (environment, service) => SqlConversions.ToFetchXml(body.Sql!, environment, service)));

        group.MapPost("/convert/fetchxml-to-sql", async (FetchXmlTextBody body, HttpContext ctx, SqlEnvironments environments) =>
            SqlConversions.CheckFetchXml(body.FetchXml) is { } problem
                ? ToHttp(new SqlProblemDto(SqlProblemCode.Sql, problem))
                : await Convert(ctx, environments, (environment, service) => SqlConversions.ToSql(body.FetchXml!, environment, service)));

        group.MapPost("/complete", async (CompleteBody body, HttpContext ctx, SqlEnvironments environments) =>
        {
            var connection = ctx.GetDataverseConnectionContext();
            var ct = ctx.RequestAborted;
            var guard = new SqlRunGuard(ShortLimits);
            try
            {
                var environment = await Task.Run(() => environments.Get(connection), CancellationToken.None).WaitAsync(ct);
                return Results.Ok(await SqlCompletion.SuggestAsync(body.Sql ?? "", body.Position, environment, guard, ct));
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return Results.NoContent();
            }
            catch (Exception ex)
            {
                return ToHttp(ConnectionProblem(guard, ex));
            }
        });

        group.MapPost("/metadata/refresh", (HttpContext ctx, SqlEnvironments environments) =>
        {
            environments.Forget(ctx.GetDataverseConnectionContext());
            return Results.NoContent();
        });

        return app;
    }

    private static SqlProblemDto? Check(string? sql) =>
        string.IsNullOrWhiteSpace(sql) ? new SqlProblemDto(SqlProblemCode.Sql, "Enter a query.") : SqlStaticCheck.Check(sql);

    /// <summary>Runs a conversion on its own connection, and gives up when the app no longer waits for it.</summary>
    private static async Task<IResult> Convert<T>(HttpContext ctx, SqlEnvironments environments, Func<SqlEnvironment, SqlOrganizationService, T> convert)
    {
        var connection = ctx.GetDataverseConnectionContext();
        var guard = new SqlRunGuard(ShortLimits);
        await using var aborted = ctx.RequestAborted.Register(() => guard.TryStop(SqlStopKind.Cancelled, "Cancelled."));
        await using var timer = new Timer(_ => guard.CheckTimeAndMemory(), null, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(1));
        return await Task.Run(() =>
        {
            SqlEnvironment? environment = null;
            try
            {
                environment = environments.Get(connection);
                using var service = environments.Connect(connection, environment, guard);
                using var _ = guard.Enter();
                return Results.Ok(convert(environment, service));
            }
            catch (Exception ex)
            {
                return ToHttp(environment is null || guard.IsStopped ? ConnectionProblem(guard, ex) : SqlEngine.ToProblem(ex, environment));
            }
        }, CancellationToken.None);
    }

    private static SqlProblemDto ConnectionProblem(SqlRunGuard guard, Exception exception) =>
        guard.Reason is { } reason
            ? SqlEngine.ToProblem(new SqlRunStoppedException(reason))
            : new SqlProblemDto(SqlProblemCode.Connection, DataverseErrorFormatter.Format(exception));

    private static IResult ToHttp(SqlProblemDto problem) =>
        Results.Json(problem, statusCode: problem.Code == SqlProblemCode.Connection ? StatusCodes.Status502BadGateway : StatusCodes.Status422UnprocessableEntity);
}
