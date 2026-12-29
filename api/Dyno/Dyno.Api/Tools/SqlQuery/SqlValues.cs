using System.Globalization;
using System.Text;
using MarkMpn.Sql4Cds.Engine;
using Microsoft.Xrm.Sdk;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// Turns engine values into the text the grid, the clipboard and the CSV file share. Numbers are text too, because
/// JavaScript cannot hold every bigint and decimal exactly.
/// </summary>
public static class SqlValues
{
    /// <summary>Null, a string, or a <see cref="SqlRecordCellDto"/>.</summary>
    public static object? ToCell(object? value) => value switch
    {
        null or DBNull => null,
        SqlEntityReference reference => reference.IsNull ? null : new SqlRecordCellDto(reference.Id.ToString("D"), reference.LogicalName),
        EntityReference reference => new SqlRecordCellDto(reference.Id.ToString("D"), reference.LogicalName),
        string text => text,
        bool bit => bit ? "1" : "0",
        DateTime date => date.ToString(date.Ticks % TimeSpan.TicksPerSecond == 0 ? "yyyy-MM-dd HH:mm:ss" : "yyyy-MM-dd HH:mm:ss.FFFFFFF", CultureInfo.InvariantCulture),
        DateTimeOffset date => date.ToString(date.Ticks % TimeSpan.TicksPerSecond == 0 ? "yyyy-MM-dd HH:mm:ss zzz" : "yyyy-MM-dd HH:mm:ss.FFFFFFF zzz", CultureInfo.InvariantCulture),
        TimeSpan time => time.ToString(time.Ticks % TimeSpan.TicksPerSecond == 0 ? @"hh\:mm\:ss" : @"hh\:mm\:ss\.FFFFFFF", CultureInfo.InvariantCulture),
        byte[] bytes => "0x" + Convert.ToHexString(bytes),
        IFormattable formattable => formattable.ToString(null, CultureInfo.InvariantCulture),
        _ => value.ToString(),
    };

    /// <summary>A date column has no time of day to show.</summary>
    public static object? ToCell(object? value, string type) =>
        value is DateTime date && type == "date" ? date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : ToCell(value);

    /// <summary>
    /// About how much memory a cell takes: its place in the row, and two bytes for each character after the object's
    /// own header. A record cell also has a 36-character id.
    /// </summary>
    public static long BytesOf(object? cell) => 8 + cell switch
    {
        string text => 24 + 2L * text.Length,
        SqlRecordCellDto => 32 + 96,
        _ => 0,
    };

    public static string ToCsv(IReadOnlyList<SqlColumnDto> columns, IReadOnlyList<object?[]> rows)
    {
        var csv = new StringBuilder();
        AppendRow(columns.Select(column => (string?)column.Name));
        foreach (var row in rows) AppendRow(row.Select(TextOf));
        return csv.ToString();

        void AppendRow(IEnumerable<string?> values)
        {
            var first = true;
            foreach (var value in values)
            {
                if (!first) csv.Append(',');
                first = false;
                if (value is null) continue;
                if (value.AsSpan().ContainsAny("\",\r\n")) csv.Append('"').Append(value.Replace("\"", "\"\"")).Append('"');
                else csv.Append(value);
            }
            csv.Append("\r\n");
        }
    }

    private static string? TextOf(object? cell) => cell is SqlRecordCellDto record ? record.Id : cell as string;
}
