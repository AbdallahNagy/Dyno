namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// Runs work on a thread of its own with a large stack. Everything that parses, checks, plans, converts or runs SQL
/// belongs here. <see cref="SqlSizeCheck"/> keeps that work far below what this stack can take.
/// </summary>
public static class SqlThread
{
    /// <summary>Address space only: Windows uses memory for the part a thread has reached.</summary>
    public const int StackBytes = 256 * 1024 * 1024;

    public static Task<T> Run<T>(Func<T> work)
    {
        // Whoever waits for the result must not carry on on this thread.
        var done = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        var thread = new Thread(() =>
        {
            try
            {
                done.SetResult(work());
            }
            catch (Exception ex)
            {
                done.SetException(ex);
            }
        }, StackBytes)
        { IsBackground = true, Name = "SQL Query" };
        thread.Start();
        return done.Task;
    }
}
