using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.ClassicWorkflows;

public sealed class ClassicWorkflowsService(IClassicWorkflowsClient client, int maxPages = ClassicWorkflowsLimits.MaxPages)
{
    public Task<ClassicWorkflowsResult<ClassicProcessListResponse>> GetProcessesAsync(CancellationToken cancellationToken) =>
        Run(async () =>
        {
            var query = ClassicWorkflowsQueries.Processes();
            var rows = new List<Entity>();
            var truncated = false;
            while (true)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var page = await client.RetrieveMultipleAsync(query, cancellationToken);
                rows.AddRange(page.Entities);
                if (!page.MoreRecords) break;
                if (query.PageInfo.PageNumber >= maxPages)
                {
                    truncated = true;
                    break;
                }

                query.PageInfo.PageNumber++;
                query.PageInfo.PagingCookie = page.PagingCookie;
            }

            var messages = await MessageNames(rows, null, cancellationToken);
            return ClassicWorkflowsResult<ClassicProcessListResponse>.Ok(
                new ClassicProcessListResponse(rows.Select(row => ClassicWorkflowsMapper.Process(row, messages)).ToList(), truncated));
        });

    public Task<ClassicWorkflowsResult<ClassicProcessResponse>> GetProcessAsync(Guid id, CancellationToken cancellationToken) =>
        Run(async () =>
        {
            if (await Definition(id, ClassicWorkflowsQueries.DefinitionColumns(), cancellationToken) is not { } row)
                return ClassicWorkflowsResult<ClassicProcessResponse>.Fail(ClassicWorkflowsFaults.NotFound());

            var notes = new List<string>();
            var messages = await MessageNames([row], notes, cancellationToken);
            var process = ClassicWorkflowsMapper.Process(row, messages);
            var madeInDesigner = row.GetAttributeValue<bool?>("iscrmuiworkflow") != false;
            var xaml = row.GetAttributeValue<string>("xaml");
            if (string.IsNullOrWhiteSpace(xaml))
                return ClassicWorkflowsResult<ClassicProcessResponse>.Ok(new ClassicProcessResponse(process, "missing", null, madeInDesigner, [], [], notes));

            var reading = ClassicProcessReader.Read(xaml);
            await NameReferences(reading, row.Id, notes, cancellationToken);
            return ClassicWorkflowsResult<ClassicProcessResponse>.Ok(new ClassicProcessResponse(
                process,
                reading.Problem is null ? "read" : "unreadable",
                reading.Problem,
                madeInDesigner,
                reading.Arguments,
                reading.Steps,
                notes));
        });

    public Task<ClassicWorkflowsResult<ClassicDefinitionResponse>> GetXamlAsync(Guid id, CancellationToken cancellationToken) =>
        Run(async () => await Definition(id, ClassicWorkflowsQueries.XamlColumns(), cancellationToken) is { } row
            ? ClassicWorkflowsResult<ClassicDefinitionResponse>.Ok(
                new ClassicDefinitionResponse(row.GetAttributeValue<string>("xaml") is { } xaml && !string.IsNullOrWhiteSpace(xaml) ? xaml : null))
            : ClassicWorkflowsResult<ClassicDefinitionResponse>.Fail(ClassicWorkflowsFaults.NotFound()));

    /// <summary>
    /// The definition row for an id, or null when the id is another kind of process. The id of a running copy leads to
    /// the definition it was made from.
    /// </summary>
    private async Task<Entity?> Definition(Guid id, ColumnSet columns, CancellationToken cancellationToken)
    {
        var row = await client.RetrieveAsync("workflow", id, columns, cancellationToken);
        if (ClassicWorkflowsMapper.Option(row, "type") == ClassicWorkflowsQueries.RunningCopyType
            && row.GetAttributeValue<EntityReference>("parentworkflowid") is { } definition)
            row = await client.RetrieveAsync("workflow", definition.Id, columns, cancellationToken);
        return ClassicWorkflowsMapper.Option(row, "category") is ClassicWorkflowsQueries.WorkflowCategory or ClassicWorkflowsQueries.ActionCategory ? row : null;
    }

    /// <summary>
    /// The callable names of actions. Read on their own, because a join would fail the whole list for a person who
    /// cannot read sdkmessage; without them an action is shown without its message name.
    /// </summary>
    private async Task<IReadOnlyDictionary<Guid, string>> MessageNames(IEnumerable<Entity> rows, List<string>? notes, CancellationToken cancellationToken)
    {
        var ids = rows
            .Where(row => ClassicWorkflowsMapper.Option(row, "category") == ClassicWorkflowsQueries.ActionCategory)
            .Select(ClassicWorkflowsMapper.MessageId).OfType<Guid>();
        var found = await Rows("sdkmessage", "sdkmessageid", ids, ["name"], "The message name could not be read", notes, cancellationToken);
        return found?.Where(m => m.GetAttributeValue<string>("name") is not null).ToDictionary(m => m.Id, m => m.GetAttributeValue<string>("name"))
            ?? [];
    }

    private async Task NameReferences(ClassicProcessReading reading, Guid self, List<string> notes, CancellationToken cancellationToken)
    {
        var steps = reading.AllSteps().ToList();
        var children = steps.Select(s => s.ChildWorkflow).OfType<ClassicReference>().ToList();
        if (children.Count > 0)
        {
            var rows = await Rows("workflow", "workflowid", Ids(children), ["name", "category", "type", "parentworkflowid"],
                "The names of child workflows could not be read", notes, cancellationToken);
            foreach (var child in children)
            {
                if (rows is null || !Guid.TryParse(child.Id, out var id)) continue;
                var row = rows.FirstOrDefault(r => r.Id == id);
                child.Found = row is not null;
                if (row is null) continue;
                child.Name = row.GetAttributeValue<string>("name");
                // An older definition can hold the id of the running copy.
                if (ClassicWorkflowsMapper.Option(row, "type") == ClassicWorkflowsQueries.RunningCopyType
                    && row.GetAttributeValue<EntityReference>("parentworkflowid") is { } definition)
                    id = definition.Id;
                child.Id = id.ToString("D");
                child.IsSelf = id == self ? true : null;
            }
        }

        var templates = steps.Select(s => s.Template).OfType<ClassicReference>().ToList();
        if (templates.Count == 0) return;
        var titles = await Rows("template", "templateid", Ids(templates), ["title"], "The names of email templates could not be read", notes, cancellationToken);
        foreach (var template in templates)
        {
            if (titles is null || !Guid.TryParse(template.Id, out var id)) continue;
            var row = titles.FirstOrDefault(r => r.Id == id);
            template.Found = row is not null;
            template.Name = row?.GetAttributeValue<string>("title");
        }
    }

    private static IEnumerable<Guid> Ids(IEnumerable<ClassicReference> references) =>
        references.Select(r => Guid.TryParse(r.Id, out var id) ? id : (Guid?)null).OfType<Guid>();

    /// <summary>Rows that only add names. When they cannot be read, the answer is null and a note says so; nothing fails.</summary>
    private async Task<List<Entity>?> Rows(
        string table, string idColumn, IEnumerable<Guid> ids, string[] columns, string problem, List<string>? notes, CancellationToken cancellationToken)
    {
        var rows = new List<Entity>();
        try
        {
            foreach (var chunk in ids.Distinct().Chunk(ClassicWorkflowsLimits.IdsPerQuery))
                rows.AddRange((await client.RetrieveMultipleAsync(ClassicWorkflowsQueries.ByIds(table, idColumn, chunk, columns), cancellationToken)).Entities);
            return rows;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            notes?.Add($"{problem}: {ClassicWorkflowsFaults.From(e) switch
            {
                { Code: "PrivilegeDenied" } => $"you do not have read access to the {table} table.",
                var other => other.Message,
            }}");
            return null;
        }
    }

    private static async Task<ClassicWorkflowsResult<T>> Run<T>(Func<Task<ClassicWorkflowsResult<T>>> read)
    {
        try
        {
            return await read();
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            return ClassicWorkflowsResult<T>.Fail(ClassicWorkflowsFaults.From(e));
        }
    }
}
