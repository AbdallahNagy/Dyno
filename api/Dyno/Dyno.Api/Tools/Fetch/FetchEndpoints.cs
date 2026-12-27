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
                    totalEstimate = result.TotalRecordCount >= 0 ? result.TotalRecordCount : (int?)null
                });
            }
            catch (Exception ex)
            {
                return Results.BadRequest(new { error = DataverseErrorFormatter.Format(ex) });
            }
        });

        return app;
    }
}
