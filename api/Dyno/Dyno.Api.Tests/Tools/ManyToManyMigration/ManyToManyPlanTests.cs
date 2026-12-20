using Microsoft.Xrm.Sdk;
using Dyno.Api.Tools.ManyToManyMigration;
using Xunit;

namespace Dyno.Api.Tests.Tools.ManyToManyMigration;

public sealed class ManyToManyPlanTests
{
    private static readonly Guid A = Guid.Parse("00000000-0000-0000-0000-00000000000a");
    private static readonly Guid B = Guid.Parse("00000000-0000-0000-0000-00000000000b");
    private static readonly Guid C = Guid.Parse("00000000-0000-0000-0000-00000000000c");

    [Fact]
    public void Classify_associate_when_both_records_exist_and_the_link_does_not()
    {
        var result = ManyToManyPlan.Classify(
            new AssociationPair(A, B),
            new HashSet<Guid> { A },
            new HashSet<Guid> { B },
            new HashSet<AssociationPair>(),
            selfReferential: false);
        Assert.Equal(PairAction.Associate, result.Action);
    }

    [Fact]
    public void Classify_already_linked()
    {
        var result = ManyToManyPlan.Classify(
            new AssociationPair(A, B),
            new HashSet<Guid> { A },
            new HashSet<Guid> { B },
            new HashSet<AssociationPair> { new(A, B) },
            selfReferential: false);
        Assert.Equal(PairAction.AlreadyLinked, result.Action);
    }

    [Fact]
    public void Classify_missing_side_1()
    {
        var result = ManyToManyPlan.Classify(
            new AssociationPair(A, B),
            new HashSet<Guid>(),
            new HashSet<Guid> { B },
            new HashSet<AssociationPair>(),
            selfReferential: false);
        Assert.Equal(PairAction.MissingRecord, result.Action);
        Assert.Equal(1, result.MissingSide);
    }

    [Fact]
    public void Classify_missing_side_2()
    {
        var result = ManyToManyPlan.Classify(
            new AssociationPair(A, B),
            new HashSet<Guid> { A },
            new HashSet<Guid>(),
            new HashSet<AssociationPair>(),
            selfReferential: false);
        Assert.Equal(PairAction.MissingRecord, result.Action);
        Assert.Equal(2, result.MissingSide);
    }

    [Fact]
    public void Self_referential_reversed_pair_counts_as_linked()
    {
        var result = ManyToManyPlan.Classify(
            new AssociationPair(A, B),
            new HashSet<Guid> { A, B },
            new HashSet<Guid> { A, B },
            new HashSet<AssociationPair> { new AssociationPair(B, A).Key(true) },
            selfReferential: true);
        Assert.Equal(PairAction.AlreadyLinked, result.Action);
    }

    [Fact]
    public void Disassociate_diff_keeps_target_links_missing_from_the_source()
    {
        var extra = ManyToManyPlan.ToDisassociate(
            [new AssociationPair(A, B), new AssociationPair(A, C)],
            new HashSet<AssociationPair> { new(A, B) },
            selfReferential: false);
        Assert.Equal([new AssociationPair(A, C)], extra);
    }

    [Fact]
    public void Disassociate_diff_treats_self_referential_pairs_as_unordered()
    {
        var extra = ManyToManyPlan.ToDisassociate(
            [new AssociationPair(B, A), new AssociationPair(A, C)],
            new HashSet<AssociationPair> { new AssociationPair(A, B).Key(true) },
            selfReferential: true);
        Assert.Equal([new AssociationPair(A, C)], extra);
    }

    [Fact]
    public void Disassociate_is_blocked_when_unconfirmed_empty_or_grown()
    {
        var options = new ManyToManyOptions(Associate: false, Disassociate: true, ConfirmedDisassociateCount: 2);
        Assert.Null(ManyToManyPlan.DisassociateBlockedReason(options, sourceCount: 3, toRemove: 2));
        Assert.Contains("not confirmed", ManyToManyPlan.DisassociateBlockedReason(options with { ConfirmedDisassociateCount = null }, 3, 1) ?? "");
        Assert.Contains("No source associations match", ManyToManyPlan.DisassociateBlockedReason(options, 0, 2) ?? "");
        Assert.Contains("Open Preview again", ManyToManyPlan.DisassociateBlockedReason(options, 3, 3) ?? "");
    }

    [Fact]
    public void Duplicate_faults_are_detected()
    {
        Assert.True(ManyToManyPlan.IsDuplicateFault(new OrganizationServiceFault { ErrorCode = unchecked((int)0x80040237) }));
        Assert.True(ManyToManyPlan.IsDuplicateFault(new OrganizationServiceFault { Message = "Cannot insert duplicate key row." }));
        Assert.False(ManyToManyPlan.IsDuplicateFault(new OrganizationServiceFault { Message = "Access denied." }));
    }
}
