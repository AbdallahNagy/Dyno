using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Tools.Agent.Components.Shared;
using Dyno.Api.Tools.Agent.Kernel;

namespace Dyno.Api.Tools.Agent.Components.Inspect;

/// <summary>A page of log rows, newest first. Logs grow without bound, so there is no total, only whether more exist.</summary>
public sealed record DebugListDto(string Kind, IReadOnlyList<object> Items, bool More, string? Note);

/// <summary>
/// The debugging reads of inspect_solution: plug-in trace logs, failed system jobs and cloud flow runs. Each lists
/// newest first, or describes one row by id with its full error text. They answer "why did it fail after deploy".
/// </summary>
public sealed class DebugInspector(IAgentClient client, Capabilities capabilities)
{
    public const int DefaultTop = 20;

    /// <summary>In a list, error text is cut to this many characters; the first lines name the error.</summary>
    public const int ListTextLimit = 600;

    /// <summary>asyncoperation statuscode: Failed, and Waiting (a workflow that hit an error and paused).</summary>
    private const int Failed = 31;
    private const int Waiting = 10;

    private static readonly string[] TraceColumns =
    [
        "typename", "messagename", "primaryentity", "mode", "operationtype", "depth", "performanceexecutionstarttime",
        "performanceexecutionduration", "exceptiondetails", "correlationid", "requestid", "pluginstepid", "createdon",
    ];

    private static readonly string[] JobColumns =
    [
        "name", "operationtype", "statecode", "statuscode", "errorcode", "friendlymessage", "message", "primaryentitytype",
        "regardingobjectid", "workflowactivationid", "correlationid", "depth", "createdon", "startedon", "completedon",
    ];

    private static readonly string[] RunColumns =
    [
        "name", "workflow", "status", "triggertype", "starttime", "endtime", "duration", "errorcode", "errormessage", "parentrunid",
    ];

    /// <summary>Plug-in trace logs: filter on the plug-in type name, table on the primary table.</summary>
    public async Task<object> PluginTraceAsync(InspectBody body, CancellationToken ct)
    {
        if (!capabilities.HasTable("plugintracelog"))
            throw NotSupported("This environment has no plug-in trace log (it needs Dynamics 365 9.0 or later).");
        if (body.Name is not null) return await OneAsync("plugintracelog", body.Name, TraceColumns, "messageblock", ct);

        var query = Newest("plugintracelog", TraceColumns, "createdon", body.Top);
        if (!string.IsNullOrWhiteSpace(body.Filter)) query.Criteria.AddCondition("typename", ConditionOperator.Like, $"%{body.Filter.Trim()}%");
        if (!string.IsNullOrWhiteSpace(body.Table)) query.Criteria.AddCondition("primaryentity", ConditionOperator.Equal, body.Table.Trim());
        var list = await ListAsync("plugintrace", query, body.Top, "exceptiondetails", ct);
        return list with { Note = await TraceNoteAsync(list.Items.Count, ct) };
    }

    /// <summary>System jobs that failed, or are waiting after an error: filter on the job name, table on its primary table.</summary>
    public async Task<object> SystemJobAsync(InspectBody body, CancellationToken ct)
    {
        if (body.Name is not null) return await OneAsync("asyncoperation", body.Name, JobColumns, null, ct);

        var query = Newest("asyncoperation", JobColumns, "createdon", body.Top);
        var failed = new FilterExpression(LogicalOperator.Or);
        failed.AddCondition("statuscode", ConditionOperator.Equal, Failed);
        var waiting = new FilterExpression(LogicalOperator.And);
        waiting.AddCondition("statuscode", ConditionOperator.Equal, Waiting);
        waiting.AddCondition("errorcode", ConditionOperator.NotNull);
        failed.AddFilter(waiting);
        query.Criteria.AddFilter(failed);
        if (!string.IsNullOrWhiteSpace(body.Filter)) query.Criteria.AddCondition("name", ConditionOperator.Like, $"%{body.Filter.Trim()}%");
        if (!string.IsNullOrWhiteSpace(body.Table)) query.Criteria.AddCondition("primaryentitytype", ConditionOperator.Equal, body.Table.Trim());
        return await ListAsync("systemjob", query, body.Top, "message", ct);
    }

    /// <summary>Cloud flow runs from the flowrun table: filter on the flow's name. Online only.</summary>
    public async Task<object> FlowRunAsync(InspectBody body, CancellationToken ct)
    {
        if (!capabilities.HasTable("flowrun"))
            throw NotSupported("This environment keeps no cloud flow run history in Dataverse (the flowrun table is online only).");
        if (body.Name is not null) return await OneAsync("flowrun", body.Name, RunColumns, null, ct);

        var query = Newest("flowrun", RunColumns, "starttime", body.Top);
        if (!string.IsNullOrWhiteSpace(body.Filter))
        {
            var flows = new QueryExpression("workflow") { NoLock = true, TopCount = 50, ColumnSet = new ColumnSet(false) };
            flows.Criteria.AddCondition("category", ConditionOperator.Equal, ComponentKinds.FlowCategory);
            flows.Criteria.AddCondition("name", ConditionOperator.Like, $"%{body.Filter.Trim()}%");
            var ids = (await client.RetrieveMultipleAsync(flows, ct)).Entities.Select(f => (object)f.Id).ToArray();
            if (ids.Length == 0) return new DebugListDto("flowrun", [], false, $"No cloud flow name contains '{body.Filter.Trim()}'.");
            query.Criteria.AddCondition("workflow", ConditionOperator.In, ids);
        }

        var list = await ListAsync("flowrun", query, body.Top, "errormessage", ct);
        return list.Items.Count > 0 ? list : list with
        {
            Note = "No runs found. Run history is kept for 28 days by default and only for flows in solutions.",
        };
    }

    private static QueryExpression Newest(string table, string[] columns, string timeColumn, int? top)
    {
        var limit = Limit(top);
        var query = new QueryExpression(table) { NoLock = true, TopCount = limit + 1, ColumnSet = new ColumnSet(columns) };
        query.Orders.Add(new OrderExpression(timeColumn, OrderType.Descending));
        return query;
    }

    private static int Limit(int? top) => top is null ? DefaultTop : Math.Clamp(top.Value, 1, RowInspect.MaxTop);

    private async Task<DebugListDto> ListAsync(string kind, QueryExpression query, int? top, string textColumn, CancellationToken ct)
    {
        var limit = Limit(top);
        var rows = (await client.RetrieveMultipleAsync(query, ct)).Entities;
        var items = rows.Take(limit).Select(row =>
        {
            var values = RowInspect.Plain(row, query.ColumnSet.Columns);
            if (values.TryGetValue(textColumn, out var text) && text is string full && full.Length > ListTextLimit)
                values[textColumn] = full[..ListTextLimit] + " … (cut; describe this one by id for the full text)";
            return (object)values;
        }).ToList();
        return new DebugListDto(kind, items, rows.Count > limit, null);
    }

    private async Task<object> OneAsync(string table, string name, string[] columns, string? extra, CancellationToken ct)
    {
        if (!Guid.TryParse(name, out var id))
            throw new AgentProblemException(AgentFaults.InvalidRequest("Give the id of one row from the list. To narrow the list, use filter."));
        string[] all = extra is null ? columns : [.. columns, extra];
        var query = new QueryExpression(table) { NoLock = true, TopCount = 1, ColumnSet = new ColumnSet(all) };
        query.Criteria.AddCondition(ComponentKinds.IdColumn(table), ConditionOperator.Equal, id);
        var row = (await client.RetrieveMultipleAsync(query, ct)).Entities.FirstOrDefault() ?? throw RowInspect.NotFound($"{table} {id}");
        return RowInspect.Plain(row, all);
    }

    /// <summary>Says why a trace list is empty or thin: tracing is off, or only exceptions are kept.</summary>
    private async Task<string?> TraceNoteAsync(int found, CancellationToken ct)
    {
        var query = new QueryExpression("organization") { NoLock = true, TopCount = 1, ColumnSet = new ColumnSet("plugintracelogsetting") };
        var org = (await client.RetrieveMultipleAsync(query, ct)).Entities.FirstOrDefault();
        return org?.GetAttributeValue<OptionSetValue>("plugintracelogsetting")?.Value switch
        {
            0 => found == 0
                ? "Plug-in trace logging is off in this environment, so nothing is recorded. The user can turn it on in System Settings, Customization tab."
                : "Plug-in trace logging is off now; these rows are from when it was on.",
            1 => "Plug-in trace logging keeps exceptions only.",
            _ => null,
        };
    }

    private static AgentProblemException NotSupported(string message) =>
        new(new AgentProblem(StatusCodes.Status400BadRequest, ApplyResult.NotSupportedCode, message));
}
