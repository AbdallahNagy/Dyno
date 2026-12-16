using System.Text;

namespace Dyno.Api.Tools.EarlyBound;

/// <summary>A folder problem the user can fix, such as a file in the way.</summary>
public sealed class EarlyBoundFolderException(string message) : Exception(message);

/// <summary>
/// Reads and writes the generated files in a project folder. The folder is the project: each
/// generated file's header names its table, so scanning the folder tells which tables it holds.
/// Only the folder itself is used, not subfolders. Files are never deleted, and a file this
/// tool did not generate is never overwritten.
/// </summary>
public static class EarlyBoundFolder
{
    /// <summary>The header sits in the first lines; reading further is wasted work.</summary>
    private const int HeaderLines = 20;

    private static readonly Encoding Utf8 = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);

    /// <summary>Returns a message for a folder that cannot be used, or null.</summary>
    public static string? Validate(string? folder)
    {
        if (string.IsNullOrWhiteSpace(folder)) return "Choose a folder.";
        if (!Path.IsPathFullyQualified(folder)) return "Choose a full folder path.";
        if (!Directory.Exists(folder)) return $"The folder {folder} does not exist.";
        return null;
    }

    public static EarlyBoundFolderResponse Scan(string folder)
    {
        var files = new List<EarlyBoundFolderFile>();
        var namespaces = new List<string>();
        var tables = new HashSet<string>(StringComparer.Ordinal);
        foreach (var path in Directory.EnumerateFiles(folder, "*.cs", SearchOption.TopDirectoryOnly)
                     .Order(StringComparer.OrdinalIgnoreCase))
        {
            var header = ReadHeader(path);
            if (header is null || !tables.Add(header.Value.Table)) continue;
            files.Add(new EarlyBoundFolderFile(header.Value.Table, Path.GetFileName(path)));
            if (header.Value.Namespace is { } ns) namespaces.Add(ns);
        }

        var common = namespaces
            .GroupBy(ns => ns, StringComparer.Ordinal)
            .OrderByDescending(group => group.Count())
            .ThenBy(group => group.Key, StringComparer.Ordinal)
            .Select(group => group.Key)
            .FirstOrDefault();
        return new EarlyBoundFolderResponse(
            folder,
            common,
            files.OrderBy(file => file.Table, StringComparer.Ordinal).ToList());
    }

    /// <summary>
    /// Writes one file per table. A table that already has a generated file keeps that file name.
    /// Checks every file before writing any, so a conflict leaves the folder unchanged.
    /// </summary>
    public static IReadOnlyList<EarlyBoundWrittenFile> Write(
        string folder,
        string ns,
        IReadOnlyList<EarlyBoundTable> tables)
    {
        var existing = Scan(folder).Files.ToDictionary(file => file.Table, file => file.FileName, StringComparer.Ordinal);
        var plan = tables
            .OrderBy(table => table.LogicalName, StringComparer.Ordinal)
            .Select(table => (Table: table, FileName: existing.GetValueOrDefault(table.LogicalName) ?? EarlyBoundCodeWriter.FileName(table)))
            .ToList();

        var clash = plan
            .GroupBy(item => item.FileName, StringComparer.OrdinalIgnoreCase)
            .FirstOrDefault(group => group.Count() > 1);
        if (clash is not null)
        {
            throw new EarlyBoundFolderException(
                $"The tables {string.Join(" and ", clash.Select(item => item.Table.LogicalName))} would both be written to {clash.Key}. Generate them into different folders.");
        }

        foreach (var (table, fileName) in plan)
        {
            if (existing.ContainsKey(table.LogicalName)) continue;
            if (File.Exists(Path.Combine(folder, fileName)))
            {
                throw new EarlyBoundFolderException(
                    $"{fileName} is already in the folder and was not generated for {table.LogicalName}. Move or rename it, then generate again.");
            }
        }

        var written = new List<EarlyBoundWrittenFile>();
        foreach (var (table, fileName) in plan)
        {
            var path = Path.Combine(folder, fileName);
            var code = EarlyBoundCodeWriter.WriteFile(ns, table);
            var status = EarlyBoundFileStatus.Created;
            if (File.Exists(path))
            {
                var current = File.ReadAllText(path);
                // Keep the line endings the file has, for example CRLF after a Git checkout on Windows.
                if (current.Contains("\r\n", StringComparison.Ordinal)) code = code.Replace("\n", "\r\n", StringComparison.Ordinal);
                status = current == code ? EarlyBoundFileStatus.Unchanged : EarlyBoundFileStatus.Updated;
            }
            if (status != EarlyBoundFileStatus.Unchanged) File.WriteAllText(path, code, Utf8);
            written.Add(new EarlyBoundWrittenFile(table.LogicalName, fileName, status));
        }
        return written;
    }

    private static (string Table, string? Namespace)? ReadHeader(string path)
    {
        string[] lines;
        try
        {
            lines = File.ReadLines(path).Take(HeaderLines).ToArray();
        }
        catch (IOException)
        {
            return null;
        }
        catch (UnauthorizedAccessException)
        {
            return null;
        }

        if (!lines.Any(line => line.Contains(EarlyBoundCodeWriter.Marker, StringComparison.Ordinal))) return null;
        var table = Value(lines, EarlyBoundCodeWriter.TableHeader)?.ToLowerInvariant();
        if (string.IsNullOrEmpty(table)) return null;
        return (table, Value(lines, EarlyBoundCodeWriter.NamespaceHeader));
    }

    private static string? Value(IEnumerable<string> lines, string prefix)
    {
        var line = lines.FirstOrDefault(item => item.StartsWith(prefix, StringComparison.Ordinal));
        var value = line?[prefix.Length..].Trim();
        return string.IsNullOrEmpty(value) ? null : value;
    }
}
