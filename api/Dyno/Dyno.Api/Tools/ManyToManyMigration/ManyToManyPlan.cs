using Microsoft.Xrm.Sdk;

namespace Dyno.Api.Tools.ManyToManyMigration;

/// <summary>What the user asked the run to do with the matching associations.</summary>
public record ManyToManyOptions(bool Associate, bool Disassociate, int? ConfirmedDisassociateCount = null);

/// <summary>What one run copies: a relationship, the two side filters, and the options.</summary>
public sealed record ManyToManyRequest(
    string SchemaName,
    string? Entity1Filter,
    string? Entity2Filter,
    ManyToManyOptions Options);

public enum PairAction { Associate, AlreadyLinked, MissingRecord }

/// <summary>The classification of one source pair against the target.</summary>
public readonly record struct PairClassification(PairAction Action, int MissingSide = 0);

/// <summary>Decisions the preview plan and the run share.</summary>
public static class ManyToManyPlan
{
    public const int DuplicateRecord = unchecked((int)0x80040237);

    /// <summary>
    /// A pair whose records are missing in the target is skipped. A pair already linked is skipped.
    /// Otherwise it is associated. Records are matched by id.
    /// </summary>
    public static PairClassification Classify(
        AssociationPair pair,
        IReadOnlySet<Guid> existingIds1,
        IReadOnlySet<Guid> existingIds2,
        IReadOnlySet<AssociationPair> existingLinks,
        bool selfReferential)
    {
        if (!existingIds1.Contains(pair.Id1))
            return new PairClassification(PairAction.MissingRecord, 1);
        if (!existingIds2.Contains(pair.Id2))
            return new PairClassification(PairAction.MissingRecord, 2);
        if (existingLinks.Contains(pair.Key(selfReferential)))
            return new PairClassification(PairAction.AlreadyLinked);
        return new PairClassification(PairAction.Associate);
    }

    /// <summary>Target links that are not among the source pairs. Self-referential pairs compare unordered.</summary>
    public static List<AssociationPair> ToDisassociate(
        IEnumerable<AssociationPair> targetPairs,
        IReadOnlySet<AssociationPair> sourceKeys,
        bool selfReferential)
    {
        var seen = new HashSet<AssociationPair>();
        var extra = new List<AssociationPair>();
        foreach (var pair in targetPairs)
        {
            var key = pair.Key(selfReferential);
            if (sourceKeys.Contains(key) || !seen.Add(key)) continue;
            extra.Add(pair);
        }
        return extra;
    }

    /// <summary>
    /// Why the disassociate step must not run, or null when it may. Removing links cannot be undone
    /// from here, so the run stops rather than guessing.
    /// </summary>
    public static string? DisassociateBlockedReason(ManyToManyOptions options, int sourceCount, int toRemove)
    {
        if (!options.Disassociate || toRemove == 0) return null;
        if (options.ConfirmedDisassociateCount is not int confirmed)
            return "Disassociate was not confirmed, so no target links were removed.";
        if (sourceCount == 0)
            return $"No source associations match, so the {toRemove} target links that are not in the source were not removed. " +
                   "Check the source connection and filters.";
        if (toRemove > confirmed)
            return $"{toRemove} target links would be removed, more than the {confirmed} you confirmed, " +
                   "so none were removed. Open Preview again to see the current list, then start again.";
        return null;
    }

    /// <summary>A fault that means the link already exists, so the pair is skipped rather than failed.</summary>
    public static bool IsDuplicateFault(OrganizationServiceFault? fault)
    {
        if (fault is null) return false;
        if (fault.ErrorCode == DuplicateRecord || fault.InnerFault?.ErrorCode == DuplicateRecord)
            return true;
        var message = fault.InnerFault?.Message ?? fault.Message ?? "";
        return message.Contains("Cannot insert duplicate key", StringComparison.OrdinalIgnoreCase) ||
               message.Contains("duplicate key", StringComparison.OrdinalIgnoreCase) ||
               message.Contains("already exists", StringComparison.OrdinalIgnoreCase);
    }
}
