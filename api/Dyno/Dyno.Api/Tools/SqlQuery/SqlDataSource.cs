using MarkMpn.Sql4Cds.Engine;
using MarkMpn.Sql4Cds.Engine.ExecutionPlan;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tools.SqlQuery;

public static class SqlDataSource
{
    /// <param name="service">The run's own connection. The table sizes read for planning belong to the run too.</param>
    public static DataSource Create(SqlEnvironment environment, SqlOrganizationService service)
    {
        var sizes = new TableSizeCache(service, environment.Metadata, environment.Version);
        return environment.IsOnPremises
            ? new OnPremisesDataSource(environment, service, sizes)
            : new DataSource(environment.Name, service, environment.Metadata, sizes, NoMessages.Instance, environment.Version);
    }

    /// <summary>
    /// On-premises build numbers are higher than the online builds that introduced newer FetchXML, so the engine
    /// assumes it is there. That has not been confirmed on a server, so those parts run in memory instead.
    /// </summary>
    private sealed class OnPremisesDataSource(SqlEnvironment environment, SqlOrganizationService service, ITableSizeCache sizes)
        : DataSource(environment.Name, service, environment.Metadata, sizes, NoMessages.Instance, environment.Version)
    {
        public override bool ColumnComparisonAvailable => false;
        public override bool CrossTableColumnComparisonAvailable => false;
        public override bool OrderByEntityNameAvailable => false;
        public override List<JoinOperator> JoinOperatorsAvailable { get; } = [JoinOperator.Inner, JoinOperator.LeftOuter];
    }
}

/// <summary>
/// Knows no Dataverse messages, so SQL cannot call one as a function, and the engine does not read their
/// definitions.
/// </summary>
public sealed class NoMessages : IMessageCache
{
    public static readonly NoMessages Instance = new();

    public bool TryGetValue(string name, out Message message)
    {
        message = null!;
        return false;
    }

    public IEnumerable<Message> GetAllMessages(bool lazy) => [];

    public bool IsMessageAvailable(string entityLogicalName, string messageName) => false;
}
