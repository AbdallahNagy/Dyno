using System.Globalization;
using System.Text.Json;
using Dyno.Api.Services;
using Xunit;

namespace Dyno.Api.Tests.Services;

public class SidecarCultureTests
{
    [Fact]
    public void Output_is_the_same_whatever_the_machine_culture()
    {
        string? date = null, number = null, pooled = null;
        // Its own thread, so the machine culture set here does not leak into other tests.
        var thread = new Thread(() =>
        {
            CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("ar-SA");
            CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo("ar-SA");

            SidecarCulture.UseInvariant();

            date = new DateTime(2026, 12, 28).ToString("d");
            number = 1234.5.ToString("N1");
            pooled = Task.Run(() => CultureInfo.CurrentCulture.Name).GetAwaiter().GetResult();
        });
        thread.Start();
        thread.Join();

        Assert.Equal("12/28/2026", date);
        Assert.Equal("1,234.5", number);
        Assert.Equal("", pooled);
    }

    [Fact]
    public void Sidecar_ships_with_culture_data()
    {
        // Libraries that load a culture by name throw when this switch is on.
        var path = Path.Combine(AppContext.BaseDirectory, "Dyno.Api.runtimeconfig.json");
        using var config = JsonDocument.Parse(File.ReadAllText(path));
        var properties = config.RootElement.GetProperty("runtimeOptions").GetProperty("configProperties");

        Assert.False(
            properties.TryGetProperty("System.Globalization.Invariant", out var invariant) && invariant.GetBoolean());
    }
}
