using System.Text;
using System.Text.RegularExpressions;

namespace Dyno.Api.Tools.EarlyBound;

/// <summary>A folder problem the user can fix, such as a file in the way.</summary>
public sealed class EarlyBoundFolderException(string message) : Exception(message);

/// <summary>
/// Reads and writes the generated files in a project folder. The folder is the project: each
/// generated file's <c>EntityLogicalName</c> constant names its table, so scanning the folder
/// tells which tables it holds.
/// Only the folder itself is used, not subfolders. Files are never deleted, and a file this
/// tool did not generate is never overwritten.
/// </summary>
public static class EarlyBoundFolder
{
    /// <summary>Larger files are skipped when scanning; a generated file for the largest tables is far smaller.</summary>
    private const long MaxFileBytes = 4 * 1024 * 1024;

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

    /// <summary>
    /// Reads a generated file. It counts as generated when the class has the <c>GeneratedCode</c>
    /// attribute naming this tool or the header comment has the marker, so removing one still
    /// leaves it recognised. The table comes from the <c>EntityLogicalName</c> constant and the
    /// namespace from the <c>namespace</c> declaration: code the project compiles against, not
    /// comments someone might tidy away.
    /// </summary>
    public static (string Table, string? Namespace)? ReadGenerated(string code)
    {
        if (!GeneratedAttribute.IsMatch(code) && !code.Contains(EarlyBoundCodeWriter.Marker, StringComparison.Ordinal))
        {
            return null;
        }

        var table = LogicalName.Match(code);
        if (!table.Success) return null;
        var ns = Namespace.Match(code);
        var name = ns.Success ? Regex.Replace(ns.Groups[1].Value, @"\s+", "") : null;
        return (table.Groups[1].Value.ToLowerInvariant(), name);
    }

    private static (string Table, string? Namespace)? ReadHeader(string path)
    {
        try
        {
            // Generated files are small; a large file is not one of them and is not read.
            if (new FileInfo(path).Length > MaxFileBytes) return null;
            return ReadGenerated(File.ReadAllText(path));
        }
        catch (IOException)
        {
            return null;
        }
        catch (UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static readonly Regex GeneratedAttribute = new(
        @"^\s*\[\s*(?:global::)?(?:System\.CodeDom\.Compiler\.)?GeneratedCode(?:Attribute)?\s*\(\s*""" +
        Regex.Escape(EarlyBoundCodeWriter.ToolName) + @"""",
        RegexOptions.Multiline | RegexOptions.CultureInvariant);

    private static readonly Regex LogicalName = new(
        @"^\s*(?:public\s+|internal\s+)*const\s+string\s+" + EarlyBoundCodeWriter.LogicalNameConstant +
        @"\s*=\s*""([A-Za-z0-9_]+)""\s*;",
        RegexOptions.Multiline | RegexOptions.CultureInvariant);

    private static readonly Regex Namespace = new(
        @"^\s*namespace\s+([A-Za-z_][A-Za-z0-9_]*(?:\s*\.\s*[A-Za-z_][A-Za-z0-9_]*)*)",
        RegexOptions.Multiline | RegexOptions.CultureInvariant);
}
