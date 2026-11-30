using Microsoft.Xrm.Sdk;
using Dyno.Api.Tools.Agent;
using Dyno.Api.Tools.Agent.Components.Inspect;
using Dyno.Api.Tools.Agent.Components.Shared;
using Dyno.Api.Tools.Agent.Kernel;
using Dyno.Api.Tools.SolutionLayers;
using Xunit;

namespace Dyno.Api.Tests.Tools.Agent.Components;

/// <summary>The debugging reads of inspect_solution: plug-in trace logs, failed system jobs and cloud flow runs.</summary>
public sealed class DebugInspectorTests
{
    private readonly RowWorld world = new();

    private SolutionInspector Inspector => new(world, world.Capabilities(), new SolutionLayersCache(), "test");

    private async Task<T> Inspect<T>(InspectBody body)
    {
        var result = await Inspector.InspectAsync(body, CancellationToken.None);
        Assert.True(result.Problem is null, result.Problem?.Message);
        return Assert.IsType<T>(result.Value);
    }

    private static DateTime At(int minute) => new(2026, 11, 28, 10, minute, 0, DateTimeKind.Utc);

    private void Trace(string type, int minute, string? exception = null, string table = "account") => world.Add(new Entity("plugintracelog", Guid.NewGuid())
    {
        ["typename"] = type, ["messagename"] = "Update", ["primaryentity"] = table, ["createdon"] = At(minute),
        ["exceptiondetails"] = exception, ["messageblock"] = "trace text",
    });

    [Fact]
    public async Task Plugin_traces_list_newest_first_cut_to_top_and_narrowed_by_type_and_table()
    {
        world.Features.Add("plugintracelog");
        Trace("Contoso.Plugins.Validate", 1);
        Trace("Contoso.Plugins.Validate", 3, table: "contact");
        Trace("Contoso.Plugins.Validate", 2);
        Trace("Contoso.Plugins.Other", 4);

        var list = await Inspect<DebugListDto>(new InspectBody { Kind = "plugintrace", Filter = "Validate", Table = "account", Top = 1 });

        var only = Assert.IsType<Dictionary<string, object?>>(Assert.Single(list.Items));
        Assert.Equal(At(2).ToString("O"), only["createdon"]);
        Assert.True(list.More);
        Assert.False(only.ContainsKey("messageblock"));
    }

    [Fact]
    public async Task A_long_exception_is_cut_in_a_list_and_whole_when_one_trace_is_described_by_id()
    {
        world.Features.Add("plugintracelog");
        var exception = new string('x', DebugInspector.ListTextLimit + 100);
        Trace("Contoso.Plugins.Validate", 1, exception);

        var list = await Inspect<DebugListDto>(new InspectBody { Kind = "plugintrace" });
        var row = Assert.IsType<Dictionary<string, object?>>(Assert.Single(list.Items));
        Assert.Contains("describe this one by id", (string)row["exceptiondetails"]!);

        var one = await Inspect<Dictionary<string, object?>>(new InspectBody { Kind = "plugintrace", Name = (string)row["id"]! });
        Assert.Equal(exception, one["exceptiondetails"]);
        Assert.Equal("trace text", one["messageblock"]);
    }

    [Fact]
    public async Task An_empty_trace_list_says_that_tracing_is_off()
    {
        world.Features.Add("plugintracelog");
        world.Table("organization").Single()["plugintracelogsetting"] = new OptionSetValue(0);

        var list = await Inspect<DebugListDto>(new InspectBody { Kind = "plugintrace" });

        Assert.Empty(list.Items);
        Assert.Contains("off", list.Note);
    }

    [Fact]
    public async Task Plugin_traces_are_not_supported_without_the_trace_table()
    {
        var result = await Inspector.InspectAsync(new InspectBody { Kind = "plugintrace" }, CancellationToken.None);

        Assert.Equal(ApplyResult.NotSupportedCode, result.Problem?.Code);
    }

    [Fact]
    public async Task System_jobs_list_only_failed_jobs_and_jobs_waiting_after_an_error()
    {
        Job("Failed one", 31, 1, error: -2147220891);
        Job("Waiting with error", 10, 2, error: -2147220970);
        Job("Waiting for a timer", 10, 3);
        Job("Succeeded", 30, 4);

        var list = await Inspect<DebugListDto>(new InspectBody { Kind = "systemjob" });

        Assert.Equal(["Waiting with error", "Failed one"], list.Items.Cast<Dictionary<string, object?>>().Select(r => r["name"]));
    }

    [Fact]
    public async Task Flow_runs_are_narrowed_by_the_flow_name()
    {
        world.Features.Add("flowrun");
        var invoices = world.Add(new Entity("workflow", Guid.NewGuid()) { ["name"] = "Send invoices", ["category"] = new OptionSetValue(ComponentKinds.FlowCategory) });
        var other = world.Add(new Entity("workflow", Guid.NewGuid()) { ["name"] = "Other", ["category"] = new OptionSetValue(ComponentKinds.FlowCategory) });
        Run(invoices, "Failed", 1);
        Run(other, "Failed", 2);
        Run(invoices, "Succeeded", 3);

        var list = await Inspect<DebugListDto>(new InspectBody { Kind = "flowrun", Filter = "invoice" });

        Assert.Equal(["Succeeded", "Failed"], list.Items.Cast<Dictionary<string, object?>>().Select(r => r["status"]));
    }

    [Fact]
    public async Task Flow_runs_for_a_name_no_flow_has_return_an_empty_list_that_says_so()
    {
        world.Features.Add("flowrun");

        var list = await Inspect<DebugListDto>(new InspectBody { Kind = "flowrun", Filter = "nothing" });

        Assert.Empty(list.Items);
        Assert.Contains("No cloud flow", list.Note);
    }

    [Fact]
    public async Task Describing_one_log_row_needs_its_id()
    {
        var result = await Inspector.InspectAsync(new InspectBody { Kind = "systemjob", Name = "Failed one" }, CancellationToken.None);

        Assert.Equal(AgentFaults.InvalidRequestCode, result.Problem?.Code);
    }

    private void Job(string name, int status, int minute, int? error = null) => world.Add(new Entity("asyncoperation", Guid.NewGuid())
    {
        ["name"] = name, ["statuscode"] = new OptionSetValue(status), ["createdon"] = At(minute), ["errorcode"] = error, ["message"] = "detail",
    });

    private void Run(Entity flow, string status, int minute) => world.Add(new Entity("flowrun", Guid.NewGuid())
    {
        ["name"] = Guid.NewGuid().ToString("N"), ["workflow"] = flow.ToEntityReference(), ["status"] = status, ["starttime"] = At(minute),
    });
}
