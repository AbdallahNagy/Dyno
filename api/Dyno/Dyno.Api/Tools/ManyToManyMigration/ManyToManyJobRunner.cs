using Dyno.Api.Services;

namespace Dyno.Api.Tools.ManyToManyMigration;

/// <summary>Runs queued many-to-many jobs one at a time.</summary>
public class ManyToManyJobRunner(
    IManyToManyJobStore store,
    DataverseClientFactory factory,
    ILogger<ManyToManyJobRunner> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            var job = store.DequeueNext();
            if (job is null)
            {
                await Task.Delay(500, ct);
                continue;
            }

            job.Progress.MarkRunning();

            DataverseManyToManyClient? source = null;
            DataverseManyToManyClient target;
            try
            {
                source = new DataverseManyToManyClient(factory.Create(job.SourceConnection));
                target = new DataverseManyToManyClient(factory.Create(job.TargetConnection));
            }
            catch (Exception ex)
            {
                if (ManyToManyRun.TryClose(source) is { } closeError)
                    logger.LogWarning(closeError, "Could not close a Dataverse connection");
                job.Progress.Fail(DataverseErrorFormatter.Format(ex));
                logger.LogError(ex, "Many-to-many job {JobId} failed", job.Id);
                continue;
            }

            await new ManyToManyRun(source, target, job.TargetConnection.EnvironmentUrl, logger)
                .RunAsync(job.Request, job.Progress, ct);
        }
    }
}
