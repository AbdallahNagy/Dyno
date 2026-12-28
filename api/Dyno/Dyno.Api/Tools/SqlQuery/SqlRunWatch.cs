using MarkMpn.Sql4Cds.Engine;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// Keeps a run within its time and the memory from the moment it starts, passes a stop on to the engine, and ends
/// the run for the user when the engine does not stop. It cannot while it plans or compares text, and .NET cannot end
/// a thread from outside. Create it on the thread that does the work.
/// </summary>
public sealed class SqlRunWatch : IDisposable
{
    // Telling the engine once is not enough: a cancel that arrives while it plans is forgotten.
    private static readonly TimeSpan Interval = TimeSpan.FromMilliseconds(50);

    private readonly SqlRunGuard _guard;
    private readonly Action _overdue;
    private readonly Thread _worker = Thread.CurrentThread;
    private readonly Timer _timer;
    private volatile Sql4CdsCommand? _command;

    /// <param name="overdue">Called when the work goes on too long after a stop. Can be called more than once.</param>
    public SqlRunWatch(SqlRunGuard guard, Action overdue)
    {
        _guard = guard;
        _overdue = overdue;
        _timer = new Timer(_ => Look(), null, Interval, Interval);
    }

    /// <summary>The command to cancel on a stop, until disposed.</summary>
    public IDisposable Cancels(Sql4CdsCommand command)
    {
        _command = command;
        return new Registration(this);
    }

    public void Dispose() => _timer.Dispose();

    private void Look()
    {
        _guard.CheckTimeAndMemory();
        if (!_guard.IsStopped) return;
        try
        {
            _command?.Cancel();
        }
        catch (ObjectDisposedException)
        {
            // The query ended first.
        }

        if (!_guard.IsOverdue) return;
        try
        {
            // Nobody waits for it any more, so it may only use a processor that is free.
            _worker.Priority = ThreadPriority.Lowest;
        }
        catch (ThreadStateException)
        {
            // It ended first.
        }

        _overdue();
    }

    private sealed class Registration(SqlRunWatch watch) : IDisposable
    {
        public void Dispose() => watch._command = null;
    }
}
