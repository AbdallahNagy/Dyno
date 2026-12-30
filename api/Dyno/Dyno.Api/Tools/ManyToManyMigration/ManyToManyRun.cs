using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Dyno.Api.Services;

namespace Dyno.Api.Tools.ManyToManyMigration;

/// <summary>
/// Copies one relationship's associations from a source to a target: associates missing links, then
/// disassociates extra target links when asked. Progress and errors go to its <see cref="ManyToManyProgress"/>.
/// The run owns both clients and closes the disposable ones when it ends.
/// </summary>
public sealed class ManyToManyRun(
    IManyToManyClient source,
    IManyToManyClient target,
    string targetName,
    ILogger? logger = null)
{
    public const int BatchSize = 200;

    /// <summary>
    /// Runs to the end, then closes both connections, and only then reports the outcome. It does not throw:
    /// a failure that stops the run marks the progress failed, and a pair Dataverse rejects is recorded
    /// while the run goes on. A failure to close a connection fails the job and its error replaces the run's.
    /// </summary>
    public async Task RunAsync(ManyToManyRequest request, ManyToManyProgress progress, CancellationToken ct)
    {
        progress.MarkRunning();
        Exception? failure = null;
        try
        {
            await RunStepsAsync(request, progress, ct);
        }
        catch (Exception ex)
        {
            failure = ex;
        }

        var sourceCloseFailure = TryClose(source);
        var targetCloseFailure = TryClose(target);
        if (failure is not null && (sourceCloseFailure ?? targetCloseFailure) is not null)
            logger?.LogError(failure, "Many-to-many migration of {Relationship} failed before its connections closed", request.SchemaName);
        if (sourceCloseFailure is not null && targetCloseFailure is not null)
            logger?.LogWarning(targetCloseFailure, "Could not close the target connection of {Relationship}", request.SchemaName);
        failure = sourceCloseFailure ?? targetCloseFailure ?? failure;

        if (failure is null)
        {
            progress.Complete();
            return;
        }

        progress.Fail(DataverseErrorFormatter.Format(failure));
        logger?.LogError(failure, "Many-to-many migration of {Relationship} failed", request.SchemaName);
    }

    internal static Exception? TryClose(IManyToManyClient? client)
    {
        try
        {
            (client as IDisposable)?.Dispose();
            return null;
        }
        catch (Exception ex)
        {
            return ex;
        }
    }

    private async Task RunStepsAsync(ManyToManyRequest request, ManyToManyProgress progress, CancellationToken ct)
    {
        var sourceRelationship = await ManyToManyRelationship.GetAsync(source, request.SchemaName, "the source", ct);
        ManyToManyRelationshipInfo targetRelationship;
        try
        {
            targetRelationship = await ManyToManyRelationship.GetAsync(target, request.SchemaName, targetName, ct);
        }
        catch (RelationshipNotFoundException)
        {
            throw;
        }

        if (!sourceRelationship.LinksSameTables(targetRelationship))
        {
            throw new InvalidOperationException(
                $"The relationship {request.SchemaName} in {targetName} links different tables than in the source.");
        }

        var sourceCount = await CountSourceAsync(sourceRelationship, request, ct);
        if (request.Options.Associate)
            progress.SetTotal(sourceCount);

        if (request.Options.Associate)
            await AssociateAsync(request, progress, sourceRelationship, targetRelationship, ct);

        // Last, so a run that fails earlier removes nothing.
        if (request.Options.Disassociate)
            await DisassociateAsync(request, progress, sourceRelationship, targetRelationship, sourceCount, ct);
    }

    private async Task<int> CountSourceAsync(
        ManyToManyRelationshipInfo relationship,
        ManyToManyRequest request,
        CancellationToken ct)
    {
        try
        {
            return await ManyToManyReader.CountAsync(source, relationship, request.Entity1Filter, request.Entity2Filter, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger?.LogWarning(ex, "Could not count {Relationship} associations to migrate", request.SchemaName);
            return 0;
        }
    }

    private async Task AssociateAsync(
        ManyToManyRequest request,
        ManyToManyProgress progress,
        ManyToManyRelationshipInfo sourceRelationship,
        ManyToManyRelationshipInfo targetRelationship,
        CancellationToken ct)
    {
        var seen = new HashSet<AssociationPair>();
        await foreach (var page in ManyToManyReader.PagesAsync(
            source, sourceRelationship, request.Entity1Filter, request.Entity2Filter,
            ManyToManyReader.RunPageSize, includeNames: false, ct))
        {
            var unique = new List<AssociationPair>();
            foreach (var named in page)
            {
                var pair = new AssociationPair(named.Id1, named.Id2);
                if (!seen.Add(pair.Key(sourceRelationship.IsSelfReferential))) continue;
                unique.Add(pair);
            }

            foreach (var chunk in unique.Chunk(BatchSize))
            {
                ct.ThrowIfCancellationRequested();
                await AssociateChunkAsync(progress, targetRelationship, chunk, ct);
            }
        }
    }

    private async Task AssociateChunkAsync(
        ManyToManyProgress progress,
        ManyToManyRelationshipInfo relationship,
        AssociationPair[] chunk,
        CancellationToken ct)
    {
        var ids1 = chunk.Select(p => p.Id1).ToList();
        var ids2 = chunk.Select(p => p.Id2).ToList();
        HashSet<Guid> existing1;
        HashSet<Guid> existing2;
        if (relationship.IsSelfReferential)
        {
            var union = ids1.Concat(ids2).Distinct().ToList();
            existing1 = await ManyToManyReader.ExistingIdsAsync(target, relationship.Entity1, union, ct);
            existing2 = existing1;
        }
        else
        {
            existing1 = await ManyToManyReader.ExistingIdsAsync(target, relationship.Entity1, ids1, ct);
            existing2 = await ManyToManyReader.ExistingIdsAsync(target, relationship.Entity2, ids2, ct);
        }

        var existingLinks = await ManyToManyReader.ExistingLinksAsync(target, relationship, ids1, ids2, ct);

        var batch = NewBatch();
        var sent = new List<AssociationPair>();
        foreach (var pair in chunk)
        {
            var classified = ManyToManyPlan.Classify(
                pair, existing1, existing2, existingLinks, relationship.IsSelfReferential);
            switch (classified.Action)
            {
                case PairAction.AlreadyLinked:
                    progress.RecordAlreadyLinked();
                    break;
                case PairAction.MissingRecord:
                    progress.RecordNotFound();
                    break;
                default:
                    sent.Add(pair);
                    batch.Requests.Add(AssociateRequest(relationship, pair));
                    break;
            }
        }

        if (batch.Requests.Count == 0) return;

        if (await target.ExecuteAsync(batch, CancellationToken.None) is not ExecuteMultipleResponse response) return;

        foreach (var item in response.Responses)
        {
            var pair = SentAt(sent, item.RequestIndex, default);
            if (item.Fault is null)
            {
                progress.RecordAssociated();
                continue;
            }

            if (ManyToManyPlan.IsDuplicateFault(item.Fault))
            {
                progress.RecordAlreadyLinked();
                continue;
            }

            progress.RecordRejected(pair.ToString(), FaultMessage(item.Fault));
        }
    }

    private async Task DisassociateAsync(
        ManyToManyRequest request,
        ManyToManyProgress progress,
        ManyToManyRelationshipInfo sourceRelationship,
        ManyToManyRelationshipInfo targetRelationship,
        int sourceCount,
        CancellationToken ct)
    {
        var sourceKeys = await ManyToManyReader.AllPairKeysAsync(
            source, sourceRelationship, request.Entity1Filter, request.Entity2Filter, ct);
        var targetPairs = await ManyToManyReader.AllPairsAsync(
            target, targetRelationship, request.Entity1Filter, request.Entity2Filter, includeNames: false, ct);
        var extra = ManyToManyPlan.ToDisassociate(
            targetPairs.Select(p => new AssociationPair(p.Id1, p.Id2)),
            sourceKeys,
            targetRelationship.IsSelfReferential);

        var blocked = ManyToManyPlan.DisassociateBlockedReason(request.Options, sourceCount, extra.Count);
        if (blocked is not null)
        {
            progress.RecordDisassociateBlocked(blocked);
            return;
        }

        progress.AddToTotal(extra.Count);
        foreach (var chunk in extra.Chunk(BatchSize))
        {
            ct.ThrowIfCancellationRequested();
            var batch = NewBatch();
            foreach (var pair in chunk)
                batch.Requests.Add(DisassociateRequest(targetRelationship, pair));

            if (await target.ExecuteAsync(batch, CancellationToken.None) is not ExecuteMultipleResponse response) continue;

            foreach (var item in response.Responses)
            {
                var pair = SentAt(chunk, item.RequestIndex, default);
                if (item.Fault is null)
                {
                    progress.RecordDisassociated();
                    continue;
                }

                progress.RecordRejected(pair.ToString(), FaultMessage(item.Fault));
            }
        }
    }

    internal static OrganizationRequest AssociateRequest(ManyToManyRelationshipInfo relationship, AssociationPair pair) =>
        new AssociateRequest
        {
            Target = new EntityReference(relationship.Entity1.LogicalName, pair.Id1),
            RelatedEntities = [new EntityReference(relationship.Entity2.LogicalName, pair.Id2)],
            Relationship = RelationshipOf(relationship),
        };

    internal static OrganizationRequest DisassociateRequest(ManyToManyRelationshipInfo relationship, AssociationPair pair) =>
        new DisassociateRequest
        {
            Target = new EntityReference(relationship.Entity1.LogicalName, pair.Id1),
            RelatedEntities = [new EntityReference(relationship.Entity2.LogicalName, pair.Id2)],
            Relationship = RelationshipOf(relationship),
        };

    private static Relationship RelationshipOf(ManyToManyRelationshipInfo relationship)
    {
        var rel = new Relationship(relationship.SchemaName);
        if (relationship.IsSelfReferential)
            rel.PrimaryEntityRole = EntityRole.Referencing;
        return rel;
    }

    private static T SentAt<T>(IReadOnlyList<T> sent, int requestIndex, T fallback) =>
        requestIndex < sent.Count ? sent[requestIndex] : fallback;

    private static ExecuteMultipleRequest NewBatch() => new()
    {
        Settings = new ExecuteMultipleSettings { ContinueOnError = true, ReturnResponses = true },
        Requests = new OrganizationRequestCollection()
    };

    private static string FaultMessage(OrganizationServiceFault fault) => fault.InnerFault?.Message ?? fault.Message;
}
