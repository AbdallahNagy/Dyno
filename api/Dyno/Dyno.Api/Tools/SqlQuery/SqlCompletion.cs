using System.Text.RegularExpressions;
using MarkMpn.Sql4Cds.Engine;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>Suggests tables, columns, joins and functions, and nothing that <see cref="SqlStaticCheck"/> would refuse.</summary>
public static partial class SqlCompletion
{
    private const int MostItems = 100;
    // A suggestion can need the columns of a table, and those of a table joined to it.
    private const int MostRounds = 3;
    private static readonly TimeSpan LoadTimeout = TimeSpan.FromSeconds(30);

    public static async Task<SqlSuggestionsDto> SuggestAsync(string sql, int position, bool allowChanges, SqlEnvironment environment, SqlRunGuard guard, CancellationToken ct)
    {
        position = Math.Clamp(position, 0, sql.Length);
        if (position == 0 || (allowChanges ? NeverRuns() : ChangesData()).IsMatch(sql[..position])) return new SqlSuggestionsDto([], 0);
        if (await SqlThread.Run(() => SqlSizeCheck.CheckText(sql)) is not null) return new SqlSuggestionsDto([], 0);

        // Loads go on when the user types on: the next request needs them too.
        await Task.Run(() =>
        {
            using var _ = guard.Enter();
            environment.Metadata.LoadTables();
        }, CancellationToken.None).WaitAsync(LoadTimeout, ct);

        // The engine also lists the metadata tables, such as metadata.attribute, through this wrapper.
        var source = new DataSource(environment.Name, null, new MetaMetadataCache(environment.Metadata), null, NoMessages.Instance, environment.Version);
        var autocomplete = new Autocomplete(new Dictionary<string, DataSource>(StringComparer.OrdinalIgnoreCase) { [environment.Name] = source }, environment.Name, ColumnOrdering.Alphabetical);
        for (var round = 1; ; round++)
        {
            // A load can start and end within a round, so what counts is whether it had ended before.
            var loaded = environment.Metadata.Loads.Count(load => load.IsCompleted);
            var found = await SqlThread.Run(() =>
            {
                using var _ = guard.Enter();
                // The engine wants the character before the cursor.
                return autocomplete.GetSuggestions(sql, position - 1).ToList();
            }).WaitAsync(LoadTimeout, ct);

            var loads = environment.Metadata.Loads;
            if (loads.Count == loaded || round == MostRounds) return ToDto(found);
            try
            {
                await Task.WhenAll(loads).WaitAsync(LoadTimeout, ct);
            }
            catch (Exception) when (!ct.IsCancellationRequested)
            {
                // A half-typed table name has no columns to read. A lost connection is reported below.
                guard.ThrowIfStopped();
            }
        }
    }

    private static SqlSuggestionsDto ToDto(List<Autocomplete.SqlAutocompleteItem> found)
    {
        var items = found.Where(item => KindOf(item.Kind) is not null).ToList();
        if (items.Count == 0) return new SqlSuggestionsDto([], 0);

        // One list replaces one piece of text.
        var length = items[0].ReplaceLength;
        return new SqlSuggestionsDto(
            items.Where(item => item.ReplaceLength == length)
                .DistinctBy(item => (item.Text, item.Kind))
                .Take(MostItems)
                .Select(item => new SqlSuggestionDto(item.Text, item.MenuText, DetailOf(item), KindOf(item.Kind)!))
                .ToList(),
            length);
    }

    private static string? DetailOf(Autocomplete.SqlAutocompleteItem item) =>
        item.Kind is AutocompleteItemKind.Function or AutocompleteItemKind.AggregateFunction || item.ToolTipTitle == item.Text ? null : item.ToolTipTitle;

    /// <summary>Null for kinds that are not offered: other environments, messages, and schemas such as archive.</summary>
    private static string? KindOf(AutocompleteItemKind kind) => kind switch
    {
        AutocompleteItemKind.Table => "Table",
        AutocompleteItemKind.Attribute or AutocompleteItemKind.VirtualAttribute => "Column",
        AutocompleteItemKind.OneToManyJoin or AutocompleteItemKind.ManyToOneJoin => "Join",
        AutocompleteItemKind.Function or AutocompleteItemKind.AggregateFunction => "Function",
        _ => null,
    };

    /// <summary>The word being typed follows INSERT, UPDATE and the like, or names a retained table.</summary>
    [GeneratedRegex(@"\b(insert|into|update|delete|delete\s+from|merge|exec|execute|truncate)\s+[\w.\[\]#]*$|\barchive\.\w*$", RegexOptions.IgnoreCase | RegexOptions.RightToLeft)]
    private static partial Regex ChangesData();

    /// <summary>What stays refused when changes are allowed.</summary>
    [GeneratedRegex(@"\b(merge|exec|execute|truncate)\s+[\w.\[\]#]*$|\barchive\.\w*$", RegexOptions.IgnoreCase | RegexOptions.RightToLeft)]
    private static partial Regex NeverRuns();
}
