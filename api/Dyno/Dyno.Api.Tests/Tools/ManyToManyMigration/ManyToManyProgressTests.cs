using Dyno.Api.Tools.ManyToManyMigration;
using Xunit;

namespace Dyno.Api.Tests.Tools.ManyToManyMigration;

[CollectionDefinition(nameof(ManyToManyProgressTests), DisableParallelization = true)]
public sealed class ManyToManyRunsAlone;

[Collection(nameof(ManyToManyProgressTests))]
public sealed class ManyToManyProgressTests
{
    [Fact]
    public async Task A_snapshot_taken_while_the_run_records_errors_is_consistent()
    {
        var progress = new ManyToManyProgress();
        progress.MarkRunning();
        var running = true;
        using var readerStarted = new ManualResetEventSlim(false);

        var reader = Task.Run(() =>
        {
            readerStarted.Set();
            while (Volatile.Read(ref running))
            {
                var snapshot = progress.Snapshot();
                Assert.Equal(snapshot.Failed, snapshot.Errors.Count);
                Assert.Equal(snapshot.Processed, snapshot.Errors.Count);
            }
        });

        readerStarted.Wait();
        for (var i = 0; i < 200; i++) progress.RecordRejected($"{i}", "rejected");
        Volatile.Write(ref running, false);
        await reader;

        Assert.Equal(200, progress.Snapshot().Errors.Count);
        Assert.Equal(ManyToManyJobStatus.Running, progress.Status);
    }
}
