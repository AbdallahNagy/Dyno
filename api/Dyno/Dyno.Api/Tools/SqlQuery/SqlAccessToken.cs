using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dyno.Api.Services;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// The newest token the app has sent for one environment and user. The app renews tokens and sends the current one
/// with every request, so a query that outlives its first token keeps working.
/// </summary>
public sealed class SqlAccessToken
{
    private readonly object _gate = new();
    private readonly HashSet<string> _rejected = [];
    private string _value = "";
    private long? _issued;
    private long _expires;

    public string Current
    {
        get
        {
            lock (_gate) return _value;
        }
    }

    public void Update(DataverseConnectionContext connection)
    {
        if (connection is not OnlineConnectionContext online) return;
        var claims = ReadClaims(online.AccessToken);
        var issued = Seconds(claims, "iat");
        var expires = Seconds(claims, "exp") ?? long.MaxValue;
        lock (_gate)
        {
            if (online.AccessToken == _value || _rejected.Contains(online.AccessToken)) return;
            // Requests can arrive out of order; an older token must not replace a newer one, unless that one does not
            // work. A newer token can expire earlier, so the time it was issued decides.
            var older = issued is null || _issued is null ? expires < _expires : issued < _issued;
            if (_value.Length > 0 && !_rejected.Contains(_value) && older) return;
            _value = online.AccessToken;
            _issued = issued;
            _expires = expires;
            Monitor.PulseAll(_gate);
        }
    }

    /// <summary>
    /// Notes that Dataverse did not accept a token, so that any other one replaces it. It stays in use until then:
    /// the failure can be temporary.
    /// </summary>
    public void Reject(string token)
    {
        lock (_gate) _rejected.Add(token);
    }

    /// <summary>Waits until the token differs from <paramref name="used"/>. False when none arrived in time.</summary>
    public bool WaitForNewer(string used, TimeSpan timeout, CancellationToken stop)
    {
        var end = Environment.TickCount64 + (long)timeout.TotalMilliseconds;
        lock (_gate)
        {
            while (_value == used)
            {
                stop.ThrowIfCancellationRequested();
                var left = end - Environment.TickCount64;
                if (left <= 0) return false;
                Monitor.Wait(_gate, (int)Math.Min(left, 200));
            }
            return true;
        }
    }

    /// <summary>
    /// One key per environment and signed-in user. Runs and remembered tables belong to it, because permissions and
    /// display names differ per user.
    /// </summary>
    public static string KeyFor(DataverseConnectionContext connection)
    {
        var environment = connection.EnvironmentUrl.TrimEnd('/').ToLowerInvariant();
        return connection switch
        {
            OnPremisesConnectionContext onPremises => $"{environment}|{onPremises.Domain.ToLowerInvariant()}\\{onPremises.Username.ToLowerInvariant()}",
            OnlineConnectionContext online => $"{environment}|{UserOf(online.AccessToken)}",
            _ => throw new InvalidOperationException("Unsupported Dataverse connection context."),
        };
    }

    private static string UserOf(string token)
    {
        if (ReadClaims(token) is { } claims)
        {
            var tenant = Text(claims, "tid");
            var user = Text(claims, "oid") ?? Text(claims, "sub");
            if (user is not null) return $"{tenant}/{user}";
        }

        // Not a readable token: share nothing beyond this exact token.
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

        static string? Text(JsonElement claims, string name) =>
            claims.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    }

    private static long? Seconds(JsonElement? claims, string name) =>
        claims is { } found && found.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var seconds) ? seconds : null;

    /// <summary>The token's claims, unverified. Dataverse checks the token; here they only tell users apart.</summary>
    private static JsonElement? ReadClaims(string token)
    {
        var parts = token.Split('.');
        if (parts.Length != 3) return null;
        try
        {
            var body = parts[1].Replace('-', '+').Replace('_', '/');
            var json = Convert.FromBase64String(body.PadRight(body.Length + (4 - body.Length % 4) % 4, '='));
            using var document = JsonDocument.Parse(json);
            return document.RootElement.ValueKind == JsonValueKind.Object ? document.RootElement.Clone() : null;
        }
        catch (Exception ex) when (ex is FormatException or JsonException)
        {
            return null;
        }
    }
}
