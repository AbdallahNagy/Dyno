using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Filters;
using Dyno.Api.Services;
using Dyno.Api.Tools.Fetch.Dtos;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.Fetch;

public static class FetchEndpoints
{
    public static IEndpointRouteBuilder MapFetchEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/fetch")
            .AddEndpointFilter<DataverseContextFilter>();

        group.MapPost("/execute", async (
            ExecuteFetchRequest req,
            HttpContext ctx,
            DataverseClientFactory factory,
            CancellationToken ct) =>
        {
            var prepared = FetchXmlPreparation.Prepare(req);
            if (!prepared.IsValid)
                return Results.BadRequest(new { error = prepared.Error });

            var svc = ctx.CreateDataverseClient(factory);

            try
            {
                var table = req.KeyColumnsOnly ? await FetchKeyColumns.LoadAsync(svc, prepared.FetchXml, ct) : null;
                var plan = table is null ? null : FetchKeyColumns.Apply(prepared.FetchXml, table);

                var result = await svc.RetrieveMultipleAsync(new FetchExpression(plan?.FetchXml ?? prepared.FetchXml), ct);
                var projected = FetchResultProjector.Project(result.Entities, prepared.ValueMode, plan?.Columns);

                return Results.Ok(new
                {
                    records = projected.Records,
                    columns = projected.Columns,
                    columnTypes = projected.ColumnTypes,
                    columnLabels = plan is null
                        ? null
                        : projected.Columns.Where(plan.Labels.ContainsKey).ToDictionary(key => key, key => plan.Labels[key]),
                    entityLogicalName = projected.EntityLogicalName,
                    recordIds = projected.RecordIds,
                    moreRecords = result.MoreRecords,
                    pagingCookie = result.PagingCookie,
                    totalEstimate = result.TotalRecordCount >= 0 ? result.TotalRecordCount : (int?)null,
                    // The tester counts the matches with /count when the page does not already tell.
                    returnsRecords = plan?.Columns is not null,
                    totalMatches = plan?.Columns is null
                        ? null
                        : FetchMatchCount.FromPage(plan.FetchXml, result.Entities.Count, result.MoreRecords)
                });
            }
            catch (Exception ex)
            {
                return Results.BadRequest(new { error = DataverseErrorFormatter.Format(ex) });
            }
        });

        group.MapPost("/count", async (
            CountFetchRequest req,
            HttpContext ctx,
            DataverseClientFactory factory,
            CancellationToken ct) =>
        {
            var prepared = FetchXmlPreparation.Prepare(new ExecuteFetchRequest(req.FetchXml, PreserveFetchXml: true));
            if (!prepared.IsValid)
                return Results.BadRequest(new { error = prepared.Error });

            var svc = ctx.CreateDataverseClient(factory);

            try
            {
                var table = await FetchKeyColumns.LoadAsync(svc, prepared.FetchXml, ct);
                if (table?.PrimaryId is null || FetchKeyColumns.Apply(prepared.FetchXml, table).Columns is null)
                    return Results.BadRequest(new { error = "Only a query that returns records can be counted." });

                return Results.Ok(await FetchMatchCount.CountAsync(svc, prepared.FetchXml, table.PrimaryId, ct));
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                return Results.BadRequest(new { error = DataverseErrorFormatter.Format(ex) });
            }
        });

        return app;
    }
}
