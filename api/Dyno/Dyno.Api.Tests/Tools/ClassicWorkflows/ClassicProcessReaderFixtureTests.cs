using System.Text.RegularExpressions;
using Dyno.Api.Tools.ClassicWorkflows;
using Xunit;

namespace Dyno.Api.Tests.Tools.ClassicWorkflows;

/// <summary>Reads the twelve exported definitions Dyno already tests its process writer with.</summary>
public sealed partial class ClassicProcessReaderFixtureTests
{
    private static readonly string Folder = Path.Combine(AppContext.BaseDirectory, "Tools", "Agent", "TestFixtures", "ClassicWorkflows", "Workflows");

    [GeneratedRegex("DisplayName=\"([A-Za-z]+Step[0-9]+)")]
    private static partial Regex DesignerStep();

    public static TheoryData<string> Files()
    {
        var data = new TheoryData<string>();
        foreach (var file in Directory.GetFiles(Folder, "*.xaml").Order(StringComparer.Ordinal)) data.Add(Path.GetFileName(file));
        return data;
    }

    [Fact]
    public void There_are_twelve_definitions() => Assert.Equal(12, Directory.GetFiles(Folder, "*.xaml").Length);

    [Theory]
    [MemberData(nameof(Files))]
    public void Every_step_and_branch_of_the_designer_appears_once(string file)
    {
        var xaml = File.ReadAllText(Path.Combine(Folder, file));
        var designer = DesignerStep().Matches(xaml).Select(m => m.Groups[1].Value).ToHashSet();
        var reading = ClassicProcessReader.Read(xaml);

        var steps = reading.AllSteps().ToList();
        Assert.Null(reading.Problem);
        Assert.Equal(
            designer.Where(id => !id.StartsWith("ConditionBranch", StringComparison.Ordinal)).Order(StringComparer.Ordinal),
            steps.Select(s => s.DesignerId!).Order(StringComparer.Ordinal));
        Assert.Equal(designer.Count(id => id.StartsWith("ConditionBranch", StringComparison.Ordinal)), steps.Sum(s => s.Branches?.Count ?? 0));
        Assert.Equal(Enumerable.Range(1, steps.Count), steps.Select(s => s.Number!.Value));
    }

    [Theory]
    [MemberData(nameof(Files))]
    public void Every_value_and_condition_is_read(string file)
    {
        var reading = ClassicProcessReader.Read(File.ReadAllText(Path.Combine(Folder, file)));
        Assert.Empty(reading.AllSteps().Where(s => s.Type == "unknown").Select(s => s.DesignerId));
        Assert.DoesNotContain("\"kind\":\"unknown\"", System.Text.Json.JsonSerializer.Serialize(reading.Steps, ClassicWorkflowsEndpoints.Json));
    }

    [Fact]
    public void All_definitions_together_hold_every_step_the_brief_counted()
    {
        var steps = Directory.GetFiles(Folder, "*.xaml").SelectMany(f => ClassicProcessReader.Read(File.ReadAllText(f)).AllSteps()).ToList();
        Assert.Equal(108, steps.Count + steps.Sum(s => s.Branches?.Count ?? 0));
        Assert.Equal(
            ["action", "assign", "childWorkflow", "condition", "create", "custom", "sendEmail", "setState", "stop", "update"],
            steps.Select(s => s.Type).Distinct().Order(StringComparer.Ordinal));
    }
}
