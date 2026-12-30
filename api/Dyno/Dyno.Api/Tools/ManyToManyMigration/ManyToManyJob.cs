using System.Collections.Concurrent;
using Dyno.Api.Services;

namespace Dyno.Api.Tools.ManyToManyMigration;

public enum ManyToManyJobStatus { Queued, Running, Completed, Failed }

public record ManyToManyJobError(string Pair, string Message);

public sealed class ManyToManyJob
{
    public Guid Id { get; } = Guid.NewGuid();

    public required DataverseConnectionContext SourceConnection { get; init; }
    public required DataverseConnectionContext TargetConnection { get; init; }

    public required ManyToManyRequest Request { get; init; }
    public ManyToManyProgress Progress { get; } = new();
}

public interface IManyToManyJobStore
{
    ManyToManyJob Enqueue(ManyToManyJob job);
    ManyToManyJob? Get(Guid id);
    ManyToManyJob? DequeueNext();
}

public class InMemoryManyToManyJobStore : IManyToManyJobStore
{
    private readonly ConcurrentDictionary<Guid, ManyToManyJob> _jobs = new();
    private readonly ConcurrentQueue<Guid> _queue = new();

    public ManyToManyJob Enqueue(ManyToManyJob job)
    {
        _jobs[job.Id] = job;
        _queue.Enqueue(job.Id);
        return job;
    }

    public ManyToManyJob? Get(Guid id) =>
        _jobs.GetValueOrDefault(id);

    public ManyToManyJob? DequeueNext()
    {
        while (_queue.TryDequeue(out var id))
        {
            if (_jobs.TryGetValue(id, out var job) &&
                job.Progress.Status == ManyToManyJobStatus.Queued)
                return job;
        }
        return null;
    }
}
