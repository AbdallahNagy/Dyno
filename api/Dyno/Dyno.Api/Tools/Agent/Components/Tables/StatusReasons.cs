using System.IO.Compression;
using System.Text;
using System.Xml.Linq;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Dyno.Api.Tools.Agent.Kernel;

namespace Dyno.Api.Tools.Agent.Components.Tables;

/// <summary>A status reason of a table: its value, the status (state) it belongs to, its label and where it may move.</summary>
public sealed record StatusReasonModel(int Value, int State, string Label, IReadOnlyList<int> To);

/// <summary>
/// Status reasons and their transitions. Status reasons are added with InsertStatusValue. Transitions and
/// EnforceStateTransitions cannot be written through the SDK or the Web API (Microsoft: "can only be set using the
/// application"), so they go through a solution, as the classic editor's export does: a temporary solution with only
/// the table and its statuscode column is exported, its customizations.xml gets the TransitionData and the
/// EnforceStateTransitions flag, it is imported back and deleted. One path for online and on-premises.
/// </summary>
public static class StatusReasons
{
    public const string Column = "statuscode";

    /// <summary>The temporary solution's name starts with this; a leftover one is safe to delete.</summary>
    public const string PackagePrefix = "DynoStatus";

    public const string TransitionsNamespace = "http://schemas.microsoft.com/crm/2009/WebServices";

    /// <summary>The status reasons of a table; a new custom table starts with Active (1) and Inactive (2).</summary>
    public static List<StatusReasonModel> Read(EntityMetadata? table, int language)
    {
        if (table is null) return [new(1, 0, "Active", []), new(2, 1, "Inactive", [])];
        var status = table.Attributes?.OfType<StatusAttributeMetadata>().FirstOrDefault(a => a.LogicalName == Column);
        return (status?.OptionSet?.Options ?? [])
            .OfType<StatusOptionMetadata>()
            .Where(o => o.Value is not null)
            .Select(o => new StatusReasonModel(o.Value!.Value, o.State ?? 0, Labels.Text(o.Label, language) ?? o.Value.Value.ToString(), ParseTransitions(o.TransitionData)))
            .ToList();
    }

    /// <summary>The statuses (statecode options) of a table: value and label. A new custom table has Active (0) and Inactive (1).</summary>
    public static List<(int Value, string Label)> States(EntityMetadata? table, int language)
    {
        if (table is null) return [(0, "Active"), (1, "Inactive")];
        var state = table.Attributes?.OfType<StateAttributeMetadata>().FirstOrDefault(a => a.LogicalName == "statecode");
        return (state?.OptionSet?.Options ?? [])
            .Where(o => o.Value is not null)
            .Select(o => (o.Value!.Value, Labels.Text(o.Label, language) ?? o.Value.Value.ToString()))
            .ToList();
    }

    public static bool HasStatus(EntityMetadata? table) =>
        table is null || table.Attributes?.OfType<StatusAttributeMetadata>().Any(a => a.LogicalName == Column) == true;

    /// <summary>The tostatusid values of a TransitionData document; none when it is empty.</summary>
    public static IReadOnlyList<int> ParseTransitions(string? data)
    {
        if (string.IsNullOrWhiteSpace(data)) return [];
        try
        {
            return XElement.Parse(data).Descendants()
                .Where(e => e.Name.LocalName == "allowedtransition")
                .Select(e => int.TryParse((string?)e.Attribute("tostatusid"), out var to) ? to : (int?)null)
                .OfType<int>()
                .ToList();
        }
        catch (System.Xml.XmlException)
        {
            return [];
        }
    }

    /// <summary>TransitionData as the platform writes it; empty when the status reason allows no moves.</summary>
    public static string TransitionXml(int source, IReadOnlyList<int> targets)
    {
        if (targets.Count == 0) return "";
        var text = new StringBuilder($"<allowedtransitions xmlns=\"{TransitionsNamespace}\">");
        foreach (var target in targets) text.Append($"<allowedtransition sourcestatusid=\"{source}\" tostatusid=\"{target}\" />");
        return text.Append("</allowedtransitions>").ToString();
    }

    /// <summary>
    /// Active status reasons that cannot reach an inactive one through <paramref name="moves"/>. Microsoft requires
    /// a path from each, so enforced transitions never leave a row stuck active.
    /// </summary>
    public static List<int> Stuck(IReadOnlyList<StatusReasonModel> reasons, IReadOnlyDictionary<int, IReadOnlyList<int>> moves)
    {
        var state = reasons.ToDictionary(r => r.Value, r => r.State);
        var stuck = new List<int>();
        foreach (var reason in reasons.Where(r => r.State == 0))
        {
            var seen = new HashSet<int> { reason.Value };
            var todo = new Stack<int>([reason.Value]);
            while (todo.Count > 0)
            {
                foreach (var next in moves.GetValueOrDefault(todo.Pop()) ?? [])
                {
                    if (seen.Add(next)) todo.Push(next);
                }
            }

            if (seen.All(v => state.GetValueOrDefault(v) == 0)) stuck.Add(reason.Value);
        }

        return stuck;
    }

    /// <summary>
    /// The solution file with the transitions and the enforcement flag written into its customizations.xml. Every
    /// status reason in <paramref name="moves"/> must be in the file.
    /// </summary>
    public static byte[] Rewrite(byte[] file, IReadOnlyDictionary<int, IReadOnlyList<int>> moves, bool enforce)
    {
        using var output = new MemoryStream();
        using (var source = new ZipArchive(new MemoryStream(file), ZipArchiveMode.Read))
        using (var target = new ZipArchive(output, ZipArchiveMode.Create, leaveOpen: true))
        {
            foreach (var entry in source.Entries)
            {
                var copy = target.CreateEntry(entry.FullName, CompressionLevel.Optimal);
                using var from = entry.Open();
                using var to = copy.Open();
                if (!string.Equals(entry.FullName, "customizations.xml", StringComparison.OrdinalIgnoreCase))
                {
                    from.CopyTo(to);
                    continue;
                }

                var document = XDocument.Load(from, LoadOptions.PreserveWhitespace);
                Rewrite(document, moves, enforce);
                using var writer = new StreamWriter(to, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
                document.Save(writer, SaveOptions.DisableFormatting);
            }
        }

        return output.ToArray();
    }

    public static void Rewrite(XDocument document, IReadOnlyDictionary<int, IReadOnlyList<int>> moves, bool enforce)
    {
        var column = document.Descendants("attribute").FirstOrDefault(a =>
            string.Equals((string?)a.Attribute("PhysicalName"), Column, StringComparison.OrdinalIgnoreCase)
            || string.Equals(a.Element("LogicalName")?.Value, Column, StringComparison.OrdinalIgnoreCase))
            ?? throw Fault("The exported table has no statuscode column.");
        var written = new HashSet<int>();
        foreach (var status in column.Descendants("status"))
        {
            if (!int.TryParse((string?)status.Attribute("value"), out var value) || !moves.TryGetValue(value, out var targets)) continue;
            status.SetAttributeValue("TransitionData", TransitionXml(value, targets));
            written.Add(value);
        }

        var missing = moves.Keys.Where(v => !written.Contains(v)).Order().ToList();
        if (missing.Count > 0) throw Fault($"The exported statuscode column has no status reason {string.Join(", ", missing)}.");

        var flag = document.Descendants("EnforceStateTransitions").ToList();
        if (flag.Count != 1) throw Fault("The exported table has no EnforceStateTransitions setting.");
        flag[0].Value = enforce ? "1" : "0";
    }

    /// <summary>Writes the transitions through a temporary solution made with the target solution's publisher.</summary>
    public static async Task SaveAsync(
        IAgentClient client,
        Capabilities capabilities,
        string table,
        PublisherInfo publisher,
        IReadOnlyDictionary<int, IReadOnlyList<int>> moves,
        bool enforce,
        Func<TimeSpan, CancellationToken, Task>? delay,
        CancellationToken ct)
    {
        var entity = ((RetrieveEntityResponse)await client.ExecuteAsync(
            new RetrieveEntityRequest { LogicalName = table, EntityFilters = EntityFilters.Entity }, ct)).EntityMetadata;
        var column = ((RetrieveAttributeResponse)await client.ExecuteAsync(
            new RetrieveAttributeRequest { EntityLogicalName = table, LogicalName = Column }, ct)).AttributeMetadata;

        var name = $"{PackagePrefix}{Guid.NewGuid():N}";
        var solution = new Entity("solution")
        {
            ["uniquename"] = name,
            ["friendlyname"] = $"Dyno status transitions ({table}), temporary",
            ["version"] = "1.0.0.0",
            ["publisherid"] = new EntityReference("publisher", publisher.Id),
        };
        var solutionId = await client.CreateAsync(solution, ct);
        try
        {
            foreach (var (id, type) in new[] { (entity.MetadataId!.Value, 1), (column.MetadataId!.Value, 2) })
            {
                await client.ExecuteAsync(new AddSolutionComponentRequest
                {
                    ComponentId = id,
                    ComponentType = type,
                    SolutionUniqueName = name,
                    AddRequiredComponents = false,
                    DoNotIncludeSubcomponents = true,
                }, ct);
            }

            var jobs = new AsyncJobs(client, delay);
            var exported = await jobs.ExportAsync(name, managed: false, capabilities, ct);
            var file = Rewrite(exported, moves, enforce);
            var outcome = await jobs.ImportAsync(file, new ImportOptions(OverwriteUnmanagedCustomizations: true, PublishWorkflows: false), null, ct);
            if (!outcome.Succeeded) throw Fault($"Saving the status reason transitions of {table} failed: {outcome.Message}");
        }
        finally
        {
            await client.DeleteAsync("solution", solutionId, CancellationToken.None);
        }
    }

    private static AgentProblemException Fault(string message) =>
        new(new AgentProblem(StatusCodes.Status502BadGateway, "DataverseFault", message));
}
