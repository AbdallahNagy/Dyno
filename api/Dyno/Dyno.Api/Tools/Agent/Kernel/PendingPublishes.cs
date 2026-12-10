namespace Dyno.Api.Tools.Agent.Kernel;

/// <summary>
/// Changes a call made but could not publish (for example when PublishXml timed out), kept by connection and by the
/// lock keys of the components that call planned. A later plan that locks one of those components gets a publish
/// step first, so sending the same spec again publishes them even when nothing else differs. Kept in memory only:
/// a restarted sidecar forgets them, and the next change to the same table or component publishes them anyway.
/// </summary>
public sealed class PendingPublishes
{
    public const string Op = "publish";

    private readonly object gate = new();
    private readonly Dictionary<(string Connection, string LockKey), HashSet<PublishTarget>> pending = [];

    public void Remember(string connectionKey, IEnumerable<string> lockKeys, IEnumerable<PublishTarget> targets)
    {
        var list = targets.Distinct().ToList();
        if (list.Count == 0) return;
        lock (gate)
        {
            foreach (var key in lockKeys.Distinct(StringComparer.Ordinal))
            {
                if (!pending.TryGetValue((connectionKey, key), out var set))
                    pending[(connectionKey, key)] = set = [];
                set.UnionWith(list);
            }
        }
    }

    /// <summary>Called after a publish succeeded: these targets are live now, whichever call left them pending.</summary>
    public void Forget(string connectionKey, IEnumerable<PublishTarget> targets)
    {
        var published = targets.ToHashSet();
        if (published.Count == 0) return;
        lock (gate)
        {
            foreach (var entry in pending.Where(entry => entry.Key.Connection == connectionKey).ToList())
            {
                entry.Value.ExceptWith(published);
                if (entry.Value.Count == 0) pending.Remove(entry.Key);
            }
        }
    }

    public IReadOnlyList<PublishTarget> For(string connectionKey, IEnumerable<string> lockKeys)
    {
        lock (gate)
        {
            return lockKeys
                .Distinct(StringComparer.Ordinal)
                .SelectMany(key => pending.TryGetValue((connectionKey, key), out var set) ? set : [])
                .Distinct()
                .OrderBy(target => target.Kind)
                .ThenBy(target => target.Name, StringComparer.Ordinal)
                .ToList();
        }
    }

    /// <summary>The plan with a publish step in front when its components have changes still waiting to be published.</summary>
    public Plan AddTo(Plan plan, string connectionKey)
    {
        var targets = For(connectionKey, plan.LockKeys);
        if (targets.Count == 0) return plan;

        var step = new PlanStep
        {
            Op = Op,
            Target = string.Join(", ", targets.Select(target => target.Name)),
            Detail = "Publishes changes an earlier call made but could not publish.",
            SolutionAware = false,
            Action = (_, _) => Task.CompletedTask,
            Publishes = targets,
        };
        return new Plan([step, .. plan.Steps], plan.Warnings, plan.LockKeys, plan.StateToken);
    }
}
