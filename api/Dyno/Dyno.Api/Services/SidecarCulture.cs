using System.Globalization;

namespace Dyno.Api.Services;

/// <summary>
/// Keeps dates, numbers and messages the same on every machine. Culture data is available to libraries that ask for
/// a culture by name, but nothing in the sidecar picks up the Windows regional settings by accident.
/// </summary>
public static class SidecarCulture
{
    public static void UseInvariant()
    {
        CultureInfo.DefaultThreadCurrentCulture = CultureInfo.InvariantCulture;
        CultureInfo.DefaultThreadCurrentUICulture = CultureInfo.InvariantCulture;
        CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
        CultureInfo.CurrentUICulture = CultureInfo.InvariantCulture;
    }
}
