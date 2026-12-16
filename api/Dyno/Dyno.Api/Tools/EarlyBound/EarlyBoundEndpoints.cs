using Dyno.Api.Filters;
using Dyno.Api.Services;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.EarlyBound;

public static class EarlyBoundEndpoints
{
    public const int MaxTables = 500;

    public static IEndpointRouteBuilder MapEarlyBoundEndpoints(this IEndpointRouteBuilder app)
    {
        // Reads the local folder only, so it needs no environment.
        app.MapPost("/api/early-bound/folder", (EarlyBoundFolderRequest body) =>
        {
            var folder = body.Folder?.Trim();
            if (EarlyBoundFolder.Validate(folder) is { } invalid) return Problem(invalid);
            try
            {
                return Results.Ok(EarlyBoundFolder.Scan(folder!));
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                return Problem($"Could not read the folder: {ex.Message}");
            }
        });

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
            var folder = body.Folder?.Trim();
            if (EarlyBoundFolder.Validate(folder) is { } invalid) return Problem(invalid);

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
                var files = EarlyBoundFolder.Write(folder!, ns, tables);
                return Results.Ok(new EarlyBoundGenerateResponse(folder!, files, missing));
            }
            catch (EarlyBoundFolderException ex)
            {
                return Problem(ex.Message);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                return Problem($"Could not write the files: {ex.Message}");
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
