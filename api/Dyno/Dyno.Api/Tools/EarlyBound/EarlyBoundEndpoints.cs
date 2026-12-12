using Dyno.Api.Filters;
using Dyno.Api.Services;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.EarlyBound;

public static class EarlyBoundEndpoints
{
    public const int MaxTables = 500;
    public const string FileName = "DataverseNames.cs";

    public static IEndpointRouteBuilder MapEarlyBoundEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/early-bound")
            .AddEndpointFilter<DataverseContextFilter>();

        group.MapGet("/tables", async (HttpContext ctx, DataverseClientFactory factory, CancellationToken ct) =>
        {
            try
            {
                var tables = await EarlyBoundMetadata.TablesAsync(ctx.CreateDataverseClient(factory), ct);
                return Results.Ok(new EarlyBoundTablesResponse(tables));
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Problem(DataverseErrorFormatter.Format(ex));
            }
        });

        group.MapPost("/generate", async (
            EarlyBoundGenerateRequest body,
            HttpContext ctx,
            DataverseClientFactory factory,
            CancellationToken ct) =>
        {
            var ns = string.IsNullOrWhiteSpace(body.Namespace)
                ? EarlyBoundCodeWriter.DefaultNamespace
                : body.Namespace.Trim();
            if (!EarlyBoundCodeWriter.IsValidNamespace(ns))
                return Problem("Enter a valid C# namespace, for example Contoso.Model.");

            var names = NormalizeTables(body.Tables);
            if (names.Count == 0)
                return Problem("Select at least one table.");
            if (names.Count > MaxTables)
                return Problem($"Select {MaxTables} tables or fewer.");

            try
            {
                var tables = await EarlyBoundMetadata.TablesWithColumnsAsync(
                    ctx.CreateDataverseClient(factory), names, ct);
                if (tables.Count == 0)
                    return Problem("None of the selected tables were found in this environment.");

                var found = tables.Select(table => table.LogicalName).ToHashSet(StringComparer.OrdinalIgnoreCase);
                var missing = names.Where(name => !found.Contains(name)).ToList();
                var code = EarlyBoundCodeWriter.Write(ns, tables);
                return Results.Ok(new EarlyBoundGenerateResponse(FileName, code, tables.Count, missing));
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Problem(DataverseErrorFormatter.Format(ex));
            }
        });

        return app;
    }

    /// <summary>Trimmed, lower-case, distinct, and sorted, so the same tables always give the same request.</summary>
    public static List<string> NormalizeTables(IEnumerable<string>? tables) =>
        (tables ?? [])
            .Where(name => !string.IsNullOrWhiteSpace(name))
            .Select(name => name.Trim().ToLowerInvariant())
            .Distinct(StringComparer.Ordinal)
            .OrderBy(name => name, StringComparer.Ordinal)
            .ToList();

    private static IResult Problem(string message) =>
        Results.BadRequest(new { message });
}
