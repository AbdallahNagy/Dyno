namespace Dyno.Api.Tools.ManyToManyMigration;

/// <summary>One N:N association: the two record ids, in the relationship's entity-1 / entity-2 order.</summary>
public readonly record struct AssociationPair(Guid Id1, Guid Id2)
{
    /// <summary>
    /// The pair as a set key. Self-referential relationships treat (a, b) and (b, a) as the same link,
    /// so the two ids are ordered.
    /// </summary>
    public AssociationPair Key(bool selfReferential) =>
        selfReferential && Id1.CompareTo(Id2) > 0 ? new AssociationPair(Id2, Id1) : this;

    public override string ToString() => $"{Id1} ↔ {Id2}";
}
