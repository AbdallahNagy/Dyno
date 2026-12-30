using Dyno.Api.Filters;
using Dyno.Api.Services;
using Dyno.Api.Tools.ManyToManyMigration.Dtos;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.ManyToManyMigration;

public static class ManyToManyEndpoints
{
    private const int MaxListedDisassociations = 1000;
    private const int MaxClassifiedPairs = 500;

    public static IEndpointRouteBuilder MapManyToManyMigrationEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/many-to-many")
            .AddEndpointFilter<DataverseContextFilter>();

        group.MapGet("/relationships", async (HttpContext ctx, DataverseClientFactory factory, CancellationToken ct) =>
        {
            var source = Source(ctx, factory);
            try
            {
                var relationships = await ManyToManyRelationship.ListAsync(source, ct);
                return Results.Ok(relationships.Select(ToDto));
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.BadRequest(new { error = DataverseErrorFormatter.Format(ex) });
            }
        });

        group.MapPost("/preview", async (
            PreviewPairsRequest req,
            HttpContext ctx,
            DataverseClientFactory factory,
            CancellationToken ct) =>
        {
            var source = Source(ctx, factory);
            try
            {
                var relationship = await ManyToManyRelationship.GetAsync(source, req.SchemaName, "the source", ct);
                var page = await ManyToManyReader.PreviewPageAsync(
                    source, relationship, req.Entity1Filter, req.Entity2Filter,
                    req.Page, req.PageSize, req.PagingCookie, ct);
                return Results.Ok(new
                {
                    pairs = page.Pairs.Select(p => new
                    {
                        id1 = p.Id1.ToString(),
                        name1 = p.Name1,
                        id2 = p.Id2.ToString(),
                        name2 = p.Name2,
                    }),
                    pagingCookie = page.PagingCookie,
                    moreRecords = page.MoreRecords,
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.BadRequest(new { error = DataverseErrorFormatter.Format(ex) });
            }
        });

        group.MapPost("/count", async (
            PairCountRequest req,
            HttpContext ctx,
            DataverseClientFactory factory,
            CancellationToken ct) =>
        {
            var source = Source(ctx, factory);
            try
            {
                var relationship = await ManyToManyRelationship.GetAsync(source, req.SchemaName, "the source", ct);
                var count = await ManyToManyReader.CountAsync(
                    source, relationship, req.Entity1Filter, req.Entity2Filter, ct);
                return Results.Ok(new { count });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.BadRequest(new { error = DataverseErrorFormatter.Format(ex) });
            }
        });

        var targetGroup = app.MapGroup("/api/many-to-many")
            .AddEndpointFilter<DataverseContextFilter>()
            .AddEndpointFilter<DataverseTargetContextFilter>();

        targetGroup.MapPost("/plan", async (
            TargetPlanRequest req,
            HttpContext ctx,
            DataverseClientFactory factory,
            CancellationToken ct) =>
        {
            var source = Source(ctx, factory);
            var target = Target(ctx, factory);
            try
            {
                var plan = await BuildPlanAsync(source, target, req, ct);
                return Results.Ok(plan);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.BadRequest(new { error = DataverseErrorFormatter.Format(ex) });
            }
        });

        // What a run would do with each previewed pair in the target, so the preview can show it per row.
        targetGroup.MapPost("/classify", async (
            ClassifyPairsRequest req,
            HttpContext ctx,
            DataverseClientFactory factory,
            CancellationToken ct) =>
        {
            if (req.Pairs.Count > MaxClassifiedPairs)
                return Results.BadRequest(new { error = $"Classify at most {MaxClassifiedPairs} pairs at a time." });

            var target = Target(ctx, factory);
            try
            {
                var relationship = await ManyToManyRelationship.GetAsync(target, req.SchemaName, "the target", ct);
                var pairs = req.Pairs.Select(p => new AssociationPair(p.Id1, p.Id2)).ToList();
                var classified = await ManyToManyReader.ClassifyAsync(target, relationship, pairs, ct);
                return Results.Ok(new
                {
                    actions = pairs.Select(p => new
                    {
                        id1 = p.Id1.ToString(),
                        id2 = p.Id2.ToString(),
                        action = ActionName(classified[p].Action),
                        missingSide = classified[p].Action == PairAction.MissingRecord ? classified[p].MissingSide : (int?)null,
                    }),
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.BadRequest(new { error = DataverseErrorFormatter.Format(ex) });
            }
        });

        targetGroup.MapPost("/run", (
            RunManyToManyRequest req,
            HttpContext ctx,
            IManyToManyJobStore store) =>
        {
            if (!req.Associate && !req.Disassociate)
                return Results.BadRequest(new { error = "Choose Associate or Disassociate." });
            if (req.Disassociate && req.ConfirmedDisassociateCount is null)
                return Results.BadRequest(new { error = "Confirm the links to remove before starting." });

            var job = new ManyToManyJob
            {
                SourceConnection = ctx.GetDataverseConnectionContext(),
                TargetConnection = ctx.GetTargetDataverseConnectionContext()
                    ?? throw new InvalidOperationException("Target connection was not provided."),
                Request = new ManyToManyRequest(
                    req.SchemaName,
                    req.Entity1Filter,
                    req.Entity2Filter,
                    new ManyToManyOptions(req.Associate, req.Disassociate, req.ConfirmedDisassociateCount)),
            };

            store.Enqueue(job);
            return Results.Ok(new { jobId = job.Id });
        });

        app.MapGroup("/api/many-to-many")
            .MapGet("/jobs/{jobId:guid}", (Guid jobId, IManyToManyJobStore store) =>
            {
                var job = store.Get(jobId)?.Progress.Snapshot();
                if (job is null) return Results.NotFound();

                return Results.Ok(new
                {
                    status = job.Status.ToString().ToLower(),
                    processed = job.Processed,
                    total = job.Total,
                    associated = job.Associated,
                    alreadyLinked = job.AlreadyLinked,
                    notFound = job.NotFound,
                    disassociated = job.Disassociated,
                    failed = job.Failed,
                    errors = job.Errors.Select(e => new { pair = e.Pair, message = e.Message }),
                });
            });

        return app;
    }

    internal static async Task<object> BuildPlanAsync(
        IManyToManyClient source,
        IManyToManyClient target,
        TargetPlanRequest req,
        CancellationToken ct)
    {
        var sourceRelationship = await ManyToManyRelationship.GetAsync(source, req.SchemaName, "the source", ct);
        var targetRelationship = await ManyToManyRelationship.GetAsync(
            target, req.SchemaName, "the target", ct);
        if (!sourceRelationship.LinksSameTables(targetRelationship))
        {
            throw new InvalidOperationException(
                $"The relationship {req.SchemaName} in the target links different tables than in the source.");
        }

        var sourcePairs = await ManyToManyReader.AllPairsAsync(
            source, sourceRelationship, req.Entity1Filter, req.Entity2Filter, includeNames: false, ct);

        var seen = new HashSet<AssociationPair>();
        var unique = new List<AssociationPair>();
        foreach (var named in sourcePairs)
        {
            var pair = new AssociationPair(named.Id1, named.Id2);
            if (!seen.Add(pair.Key(sourceRelationship.IsSelfReferential))) continue;
            unique.Add(pair);
        }

        var classified = await ManyToManyReader.ClassifyAsync(target, targetRelationship, unique, ct);
        var toAssociate = classified.Values.Count(c => c.Action == PairAction.Associate);
        var alreadyLinked = classified.Values.Count(c => c.Action == PairAction.AlreadyLinked);
        var notFound = classified.Values.Count(c => c.Action == PairAction.MissingRecord);

        var disassociations = new List<object>();
        var toDisassociate = 0;
        if (req.Disassociate)
        {
            var sourceKeys = unique.Select(p => p.Key(sourceRelationship.IsSelfReferential)).ToHashSet();
            var targetPairs = await ManyToManyReader.AllPairsAsync(
                target, targetRelationship, req.Entity1Filter, req.Entity2Filter, includeNames: true, ct);
            var extra = ManyToManyPlan.ToDisassociate(
                targetPairs.Select(p => new AssociationPair(p.Id1, p.Id2)),
                sourceKeys,
                targetRelationship.IsSelfReferential);
            toDisassociate = extra.Count;
            var named = extra.Take(MaxListedDisassociations).ToList();
            var names1 = await ManyToManyReader.NamesAsync(
                target, targetRelationship.Entity1, named.Select(p => p.Id1).ToList(), ct);
            var names2 = await ManyToManyReader.NamesAsync(
                target, targetRelationship.Entity2, named.Select(p => p.Id2).ToList(), ct);
            foreach (var pair in named)
            {
                disassociations.Add(new
                {
                    id1 = pair.Id1.ToString(),
                    name1 = names1.GetValueOrDefault(pair.Id1) ?? pair.Id1.ToString(),
                    id2 = pair.Id2.ToString(),
                    name2 = names2.GetValueOrDefault(pair.Id2) ?? pair.Id2.ToString(),
                });
            }
        }

        return new
        {
            sourceCount = unique.Count,
            toAssociate,
            alreadyLinked,
            notFound,
            toDisassociate,
            disassociations,
        };
    }

    private static string ActionName(PairAction action) => action switch
    {
        PairAction.Associate => "associate",
        PairAction.AlreadyLinked => "linked",
        _ => "notFound",
    };

    private static object ToDto(ManyToManyRelationshipInfo relationship) => new
    {
        schemaName = relationship.SchemaName,
        entity1 = new { logicalName = relationship.Entity1.LogicalName, displayName = relationship.Entity1.DisplayName },
        entity2 = new { logicalName = relationship.Entity2.LogicalName, displayName = relationship.Entity2.DisplayName },
        intersectEntity = relationship.IntersectEntity,
        entity1IntersectAttribute = relationship.Entity1IntersectAttribute,
        entity2IntersectAttribute = relationship.Entity2IntersectAttribute,
        isCustom = relationship.IsCustom,
        isManaged = relationship.IsManaged,
        isSelfReferential = relationship.IsSelfReferential,
    };

    private static DataverseManyToManyClient Source(HttpContext ctx, DataverseClientFactory factory) =>
        new(ctx.CreateDataverseClient(factory));

    private static DataverseManyToManyClient Target(HttpContext ctx, DataverseClientFactory factory) =>
        new(ctx.CreateTargetDataverseClient(factory)
            ?? throw new InvalidOperationException("Target connection was not provided."));
}
