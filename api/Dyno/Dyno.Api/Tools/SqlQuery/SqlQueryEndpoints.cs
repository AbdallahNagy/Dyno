using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Dyno.Api.Filters;
using Dyno.Api.Services;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.SqlQuery;

public static class SqlQueryEndpoints
{
    /// <summary>A conversion or suggestion reads table definitions only, so it gets less than a query.</summary>
    private static readonly SqlQueryLimits ShortLimits = SqlQueryLimits.Default with { Requests = 200, RunTime = TimeSpan.FromMinutes(1) };

    /// <summary>The SQL can no longer be stopped by then, but the user can go on.</summary>
    private static readonly TimeSpan FormatTime = TimeSpan.FromSeconds(30);

    /// <summary>
    /// Letters such as Arabic ones stay as they are. The default writes six characters for each, which makes a large
    /// result several times bigger. The app reads this as JSON only, so nothing needs to be safe inside a web page.
    /// </summary>
    private static readonly JsonSerializerOptions PlainLetters = new(JsonSerializerDefaults.Web) { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static IServiceCollection AddSqlQuery(this IServiceCollection services) =>
        services.AddSingleton<SqlEnvironments>().AddSingleton<SqlQueryRuns>();

    public static IEndpointRouteBuilder MapSqlQueryEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/sql-query").AddEndpointFilter<DataverseContextFilter>();

        group.MapPost("/queries", async (StartQueryBody body, HttpContext ctx, SqlQueryRuns runs) =>
        {
            var (problem, changes) = await CheckAsync(body.Sql, body.AllowChanges);
            if (problem is not null) return ToHttp(problem);
            return Results.Ok(new { queryId = runs.Start(ctx.GetDataverseConnectionContext(), body.Sql!, body.MaxRows, changes).Id });
        });

        group.MapGet("/queries/{id:guid}", (Guid id, int? set, int? after, int? take, int? messagesAfter, HttpContext ctx, SqlQueryRuns runs) =>
            runs.Get(id, ctx.GetDataverseConnectionContext()) is { } run
                ? Results.Json(run.ToDto(messagesAfter ?? 0, set, after ?? 0, take ?? SqlQueryLimits.HighestMaxRows), PlainLetters)
                : Results.NotFound());

        group.MapPost("/queries/{id:guid}/cancel", (Guid id, HttpContext ctx, SqlQueryRuns runs) =>
        {
            if (runs.Get(id, ctx.GetDataverseConnectionContext()) is not { } run) return Results.NotFound();
            run.Cancel();
            return Results.Ok(run.ToDto(int.MaxValue));
        });

        // The answer to the run's question. 409 when it no longer asks, because it was answered, stopped or gave up waiting.
        group.MapPost("/queries/{id:guid}/confirm", (Guid id, ConfirmChangeBody body, HttpContext ctx, SqlQueryRuns runs) =>
        {
            if (runs.Get(id, ctx.GetDataverseConnectionContext()) is not { } run) return Results.NotFound();
            return run.Guard.Changes?.Answer(body.ConfirmationId, body.Allow) == true ? Results.Ok(run.ToDto(int.MaxValue)) : Results.Conflict();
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
            await CheckConversionAsync(body.Sql) is { } problem
                ? ToHttp(problem)
                : await Convert(ctx, environments, (environment, service) => SqlConversions.ToFetchXml(body.Sql!, environment, service)));

        group.MapPost("/convert/fetchxml-to-sql", async (FetchXmlTextBody body, HttpContext ctx, SqlEnvironments environments) =>
            await SqlThread.Run(() => SqlConversions.CheckFetchXml(body.FetchXml)) is { } problem
                ? ToHttp(new SqlProblemDto(SqlProblemCode.Sql, problem))
                : await Convert(ctx, environments, (environment, service) => SqlConversions.ToSql(body.FetchXml!, environment, service)));

        group.MapPost("/format", async (SqlTextBody body) =>
        {
            if (string.IsNullOrWhiteSpace(body.Sql)) return ToHttp(new SqlProblemDto(SqlProblemCode.Sql, "Enter a query."));
            try
            {
                var (sql, problem) = await SqlThread.Run(() => SqlFormatter.Format(body.Sql)).WaitAsync(FormatTime);
                return problem is null ? Results.Ok(new { sql }) : ToHttp(problem);
            }
            catch (TimeoutException)
            {
                return ToHttp(new SqlProblemDto(SqlProblemCode.Limit, "This SQL takes too long to format. Format a smaller part of it."));
            }
        });

        group.MapGet("/objects", (HttpContext ctx, SqlEnvironments environments) =>
            Read(ctx, environments, (environment, _) => SqlObjectExplorer.Objects(environment)));

        group.MapGet("/objects/columns", (string table, string? schema, HttpContext ctx, SqlEnvironments environments) =>
            Read(ctx, environments, (environment, _) => SqlObjectExplorer.Columns(environment, schema, table)));

        group.MapPost("/complete", async (CompleteBody body, HttpContext ctx, SqlEnvironments environments) =>
        {
            var connection = ctx.GetDataverseConnectionContext();
            var ct = ctx.RequestAborted;
            var guard = new SqlRunGuard(ShortLimits);
            try
            {
                using var use = await Task.Run(() => environments.Get(connection, ct), CancellationToken.None);
                return Results.Ok(await SqlCompletion.SuggestAsync(body.Sql ?? "", body.Position, body.AllowChanges, use.Environment, guard, ct));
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

    private static async Task<(SqlProblemDto? Problem, IReadOnlyList<SqlPlannedChange> Changes)> CheckAsync(string? sql, bool allowChanges) =>
        string.IsNullOrWhiteSpace(sql)
            ? (new SqlProblemDto(SqlProblemCode.Sql, "Enter a query."), [])
            : await SqlThread.Run(() => (SqlStaticCheck.Check(sql, allowChanges, out var changes), changes));

    /// <summary>A conversion never runs the SQL, so allowing changes would not help.</summary>
    private static async Task<SqlProblemDto?> CheckConversionAsync(string? sql)
    {
        var (problem, _) = await CheckAsync(sql, false);
        return problem?.Code == SqlProblemCode.ChangesOff
            ? problem with { Code = SqlProblemCode.NotAllowed, Message = $"Line {problem.Line} uses {problem.Statement}. Only a query that reads can be converted to FetchXML." }
            : problem;
    }

    /// <summary>Runs a conversion on its own connection.</summary>
    private static Task<IResult> Convert<T>(HttpContext ctx, SqlEnvironments environments, Func<SqlEnvironment, SqlOrganizationService, T> convert)
    {
        var connection = ctx.GetDataverseConnectionContext();
        return Read(ctx, environments, (environment, guard) =>
        {
            using var service = environments.Connect(connection, environment, guard);
            return convert(environment, service);
        });
    }

    /// <summary>Reads table definitions, and gives up when it takes too long or the app no longer waits for it.</summary>
    private static async Task<IResult> Read<T>(HttpContext ctx, SqlEnvironments environments, Func<SqlEnvironment, SqlRunGuard, T> read)
    {
        var connection = ctx.GetDataverseConnectionContext();
        var guard = new SqlRunGuard(ShortLimits);
        await using var aborted = ctx.RequestAborted.Register(() => guard.TryStop(SqlStopKind.Cancelled, "Cancelled."));
        var overdue = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var work = SqlThread.Run(() =>
        {
            using var watch = new SqlRunWatch(guard, () => overdue.TrySetResult());
            SqlEnvironment? environment = null;
            try
            {
                using var use = environments.Get(connection, guard.StopToken);
                environment = use.Environment;
                using var _ = guard.Enter();
                return Results.Ok(read(environment, guard));
            }
            catch (Exception ex)
            {
                return ToHttp(environment is null || guard.IsStopped ? ConnectionProblem(guard, ex) : SqlEngine.ToProblem(ex, environment));
            }
        });
        return await Task.WhenAny(work, overdue.Task) == work ? await work : ToHttp(ConnectionProblem(guard, new TimeoutException()));
    }

    private static SqlProblemDto ConnectionProblem(SqlRunGuard guard, Exception exception) =>
        guard.Reason is { } reason
            ? SqlEngine.ToProblem(new SqlRunStoppedException(reason))
            : new SqlProblemDto(SqlProblemCode.Connection, DataverseErrorFormatter.Format(exception));

    private static IResult ToHttp(SqlProblemDto problem) =>
        Results.Json(problem, statusCode: problem.Code == SqlProblemCode.Connection ? StatusCodes.Status502BadGateway : StatusCodes.Status422UnprocessableEntity);
}
