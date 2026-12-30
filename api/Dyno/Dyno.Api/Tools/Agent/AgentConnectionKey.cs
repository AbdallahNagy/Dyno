using Dyno.Api.Services;
using Dyno.Api.Utils;

namespace Dyno.Api.Tools.Agent;

/// <summary>One key per environment and sign-in, shared by the per-connection caches and locks.</summary>
public static class AgentConnectionKey
{
    public static string For(HttpContext ctx)
    {
        var connection = ctx.GetDataverseConnectionContext();
        return connection is OnPremisesConnectionContext onPremises
            ? $"{connection.EnvironmentUrl.ToLowerInvariant()}|{onPremises.Domain}\\{onPremises.Username}"
            : connection.EnvironmentUrl.ToLowerInvariant();
    }

    /// <summary>Whether the request's connection is on-premises. The saved connection says so; the version cannot.</summary>
    public static bool IsOnPremises(HttpContext ctx) => ctx.GetDataverseConnectionContext() is OnPremisesConnectionContext;
}
