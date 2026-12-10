using Dyno.Api.Services;

namespace Dyno.Api.Tools.BulkDataUpdater;

/// <summary>
/// Picks up saved runs and runs each one on its own task, so two tabs can update two record sets at once.
/// Batches inside one run stay sequential.
/// </summary>
public sealed class BulkDataUpdaterJobRunner(
    IBulkDataUpdaterJobStore store,
    DataverseClientFactory factory,
    IBulkDataUpdaterDelay delay,
    ILogger<BulkDataUpdaterJobRunner> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            var job = store.DequeueNext();
            if (job is null)
            {
                await Task.Delay(200, stoppingToken);
                continue;
            }

            _ = Task.Run(() => RunJobAsync(job, stoppingToken), stoppingToken);
        }
    }

    private async Task RunJobAsync(BulkDataUpdaterJob job, CancellationToken stoppingToken)
    {
        try
        {
            var service = factory.Create(job.Connection);
            try
            {
                var executor = new BulkDataUpdaterRunExecutor(new DataverseBulkDataUpdaterClient(service), delay, TimeProvider.System);
                await executor.RunAsync(job, stoppingToken);
            }
            finally
            {
                (service as IDisposable)?.Dispose();
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            job.Fail("The run stopped because Dyno is closing.");
        }
        catch (Exception ex)
        {
            job.Fail(DataverseErrorFormatter.Format(ex));
            logger.LogError(ex, "Bulk data update run {JobId} failed", job.Id);
        }
    }
}
