using System.IO.Compression;
using System.Xml.Linq;
using Dyno.Api.Tools.Agent;
using Dyno.Api.Tools.Agent.Components.Processes;
using Xunit;

namespace Dyno.Api.Tests.Tools.Agent.Components;

/// <summary>The solution file process_apply imports must look like a classic designer export, byte for byte where the import cares.</summary>
public sealed class ProcessPackageTests
{
    private static readonly PublisherInfo Publisher = new(Guid.NewGuid(), "contoso", "contoso", 10000, "Contoso");

    private static ProcessDefinition Process(ProcessKind kind) => new()
    {
        Id = Guid.NewGuid(),
        Name = "Notify owner",
        Kind = kind,
        PrimaryEntity = "account",
        Xaml = ProcessXamlTests.Fixture("LocalPermitSLAPermitOfficer"),
        UniqueName = kind == ProcessKind.Action ? "NotifyOwner" : null,
    };

    [Theory]
    [InlineData(ProcessKind.Workflow)]
    [InlineData(ProcessKind.Action)]
    public void No_entry_starts_with_a_byte_order_mark(ProcessKind kind)
    {
        using var zip = Open(ProcessPackage.Build("DynoProcessTest", Publisher, "9.2.26112.0", onPremises: false, Process(kind)));

        Assert.Equal(4, zip.Entries.Count);
        foreach (var entry in zip.Entries)
        {
            var bytes = Read(entry);
            Assert.True(bytes.Length > 0, entry.FullName);
            Assert.Equal((byte)'<', bytes[0]);
        }
    }

    [Fact]
    public void The_xaml_entry_is_the_process_xaml_and_parses_from_its_first_character()
    {
        var process = Process(ProcessKind.Workflow);
        using var zip = Open(ProcessPackage.Build("DynoProcessTest", Publisher, "9.2.26112.0", onPremises: false, process));

        var customizations = XDocument.Parse(Text(zip.GetEntry("customizations.xml")!));
        var fileName = customizations.Descendants("XamlFileName").Single().Value;
        var xaml = Text(zip.GetEntry(fileName.TrimStart('/'))!);

        Assert.Equal(process.Xaml, xaml);
        // As the import reads it: the text as it stands, with nothing before the root element.
        Assert.Equal("Activity", XDocument.Parse(xaml).Root!.Name.LocalName);
    }

    [Theory]
    [InlineData(ProcessKind.Workflow)]
    [InlineData(ProcessKind.Action)]
    public void A_file_for_on_premises_is_marked_so_and_has_only_the_elements_its_exports_have(ProcessKind kind)
    {
        var process = Process(kind);
        using var zip = Open(ProcessPackage.Build("DynoProcessTest", Publisher, "9.1.48.4", onPremises: true, process));

        var root = XDocument.Parse(Text(zip.GetEntry("solution.xml")!)).Root!;
        var workflow = XDocument.Parse(Text(zip.GetEntry("customizations.xml")!)).Descendants("Workflow").Single();
        Assert.Equal("OnPremise", (string?)root.Attribute("generatedBy"));
        Assert.Equal("9.1", (string?)root.Attribute("SolutionPackageVersion"));
        Assert.Empty(workflow.Elements().Select(e => e.Name.LocalName).Except(OnPremisesWorkflowElements));
    }

    [Fact]
    public void A_file_for_online_is_marked_so_and_keeps_the_online_elements()
    {
        using var zip = Open(ProcessPackage.Build("DynoProcessTest", Publisher, "9.2.26112.0", onPremises: false, Process(ProcessKind.Workflow)));

        var workflow = XDocument.Parse(Text(zip.GetEntry("customizations.xml")!)).Descendants("Workflow").Single();
        Assert.Equal("CrmLive", (string?)XDocument.Parse(Text(zip.GetEntry("solution.xml")!)).Root!.Attribute("generatedBy"));
        Assert.Equal("0", workflow.Element("ModernFlowType")!.Value);
        Assert.Equal("1", workflow.Element("IsCustomProcessingStepAllowedForOtherPublishers")!.Value);
    }

    /// <summary>
    /// The Workflow element's children in CustomizationsSolution.xsd of the on-premises SDK (9.0.0.2090), and the one a
    /// 9.1.48 server adds to its own exports.
    /// </summary>
    private static readonly string[] OnPremisesWorkflowElements =
    [
        "XamlFileName", "ImageFileName", "Type", "Subprocess", "Category", "Mode", "LanguageCode", "Scope", "OnDemand",
        "TriggerOnUpdateAttributeList", "TriggerOnCreate", "TriggerOnDelete", "AsyncAutodelete", "SyncWorkflowLogOnFailure",
        "StateCode", "StatusCode", "CreateStage", "UpdateStage", "DeleteStage", "Rank", "processorder", "processroleassignment",
        "RunAs", "SdkMessageId", "UniqueName", "IsTransacted", "IntroducedVersion", "IsCustomizable", "RendererObjectTypeCode",
        "BusinessProcessType", "IsCustomProcessingStepAllowedForOtherPublishers", "FormId", "PrimaryEntity", "LocalizedNames", "Descriptions", "labels", "ProcessTriggers",
    ];

    private static ZipArchive Open(byte[] file) => new(new MemoryStream(file), ZipArchiveMode.Read);

    private static byte[] Read(ZipArchiveEntry entry)
    {
        using var stream = entry.Open();
        using var copy = new MemoryStream();
        stream.CopyTo(copy);
        return copy.ToArray();
    }

    // Decodes without skipping a byte order mark, so a stray one shows up as U+FEFF and fails the parse.
    private static string Text(ZipArchiveEntry entry) => new System.Text.UTF8Encoding(false).GetString(Read(entry));
}
