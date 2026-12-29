namespace Dyno.Api.Services;

/// <summary>
/// Gives every regular expression without a time limit of its own one. The engine of SQL Query turns LIKE into a
/// regular expression, and some patterns would otherwise keep a processor busy for hours with no way to stop them.
/// The sidecar's own expressions are short and match in far less than this.
/// </summary>
public static class SidecarRegex
{
    public static readonly TimeSpan MatchTimeout = TimeSpan.FromSeconds(10);

    /// <summary>Has no effect once a regular expression has been used in the process.</summary>
    public static void LimitMatchTime() => AppContext.SetData("REGEX_DEFAULT_MATCH_TIMEOUT", MatchTimeout);
}
