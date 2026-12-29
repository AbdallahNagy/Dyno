using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.ClassicWorkflows;

public static class ClassicWorkflowsLimits
{
    public const int PageSize = 500;
    public const int MaxPages = 20;

    /// <summary>The most ids one In condition gets.</summary>
    public const int IdsPerQuery = 500;
}

public static class ClassicWorkflowsQueries
{
    public const int WorkflowCategory = 0;
    public const int ActionCategory = 3;
    public const int DefinitionType = 1;
    public const int RunningCopyType = 2;

    /// <summary>Columns of a process without its definition, which can be very large.</summary>
    private static readonly string[] Settings =
    [
        "name", "category", "primaryentity", "statecode", "mode", "scope", "runas", "ondemand", "subprocess",
        "triggeroncreate", "triggerondelete", "triggeronupdateattributelist", "createstage", "updatestage", "deletestage",
        "istransacted", "sdkmessageid", "ismanaged", "ownerid", "modifiedon", "modifiedby", "description",
    ];

    public static ColumnSet DefinitionColumns() => new([.. Settings, "type", "parentworkflowid", "iscrmuiworkflow", "xaml"]);

    public static ColumnSet XamlColumns() => new("category", "type", "parentworkflowid", "xaml");

    /// <summary>
    /// The definitions a person made in the designer: type 1 leaves out running copies and templates, and
    /// rendererobjecttypecode marks a process another feature generated.
    /// </summary>
    public static QueryExpression Processes()
    {
        var query = new QueryExpression("workflow")
        {
            ColumnSet = new ColumnSet(Settings),
            PageInfo = new PagingInfo { PageNumber = 1, Count = ClassicWorkflowsLimits.PageSize },
        };
        query.Criteria.AddCondition("type", ConditionOperator.Equal, DefinitionType);
        query.Criteria.AddCondition("category", ConditionOperator.In, WorkflowCategory, ActionCategory);
        query.Criteria.AddCondition("rendererobjecttypecode", ConditionOperator.Null);
        query.Criteria.AddCondition("componentstate", ConditionOperator.Equal, 0);
        query.Orders.Add(new OrderExpression("name", OrderType.Ascending));
        query.Orders.Add(new OrderExpression("workflowid", OrderType.Ascending));
        return query;
    }

    public static QueryExpression ByIds(string table, string idColumn, IEnumerable<Guid> ids, params string[] columns)
    {
        var query = new QueryExpression(table) { ColumnSet = new ColumnSet(columns) };
        query.Criteria.AddCondition(new ConditionExpression(idColumn, ConditionOperator.In, ids.Cast<object>().ToArray()));
        return query;
    }
}
