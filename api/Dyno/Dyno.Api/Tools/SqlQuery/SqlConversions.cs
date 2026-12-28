using System.Reflection;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using MarkMpn.Sql4Cds.Engine;
using MarkMpn.Sql4Cds.Engine.ExecutionPlan;
using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>Converts between SQL and FetchXML. Neither direction runs the query, but both read table definitions.</summary>
public static partial class SqlConversions
{
    /// <summary>The namespace the engine marks its own notes with. Dataverse does not accept it.</summary>
    private static readonly XNamespace Generator = "MarkMpn.SQL4CDS";

    private static readonly HashSet<string> EngineOnlyFunctions = typeof(FetchXmlConditionMethods)
        .GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly)
        .Select(method => method.Name)
        .ToHashSet(StringComparer.OrdinalIgnoreCase);

    public static SqlToFetchXmlDto ToFetchXml(string sql, SqlEnvironment environment, SqlOrganizationService service)
    {
        using var connection = SqlEngine.Open(environment, service);
        using var command = SqlEngine.Command(connection, sql);
        var queries = new List<SqlFetchXmlDto>();
        var statements = command.GeneratePlan(false);
        var complete = statements.Length > 0;
        foreach (var statement in statements)
        {
            // Anything between the statement and one FetchXML query is work Dyno does after the records arrive.
            complete &= statement.GetSources().ToList() is [IFetchXmlExecutionPlanNode];
            Collect(statement);
        }

        return new SqlToFetchXmlDto(queries, complete);

        void Collect(IExecutionPlanNode node)
        {
            if (node is IFetchXmlExecutionPlanNode fetch)
            {
                var (query, hasVariables) = Clean(fetch.FetchXmlString);
                queries.Add(query);
                complete &= !hasVariables;
            }

            foreach (var source in node.GetSources()) Collect(source);
        }
    }

    public static FetchXmlToSqlDto ToSql(string fetchXml, SqlEnvironment environment, SqlOrganizationService service)
    {
        var sql = FetchXml2Sql.Convert(service, environment.Metadata, fetchXml, new FetchXml2SqlOptions(), out _).Trim();
        var functions = new FunctionVisitor();
        new TSql160Parser(true).Parse(new StringReader(sql), out _)?.Accept(functions);
        var engineOnly = functions.Names.Where(EngineOnlyFunctions.Contains).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        return new FetchXmlToSqlDto(sql, engineOnly.Count == 0
            ? []
            : [$"The SQL uses {string.Join(", ", engineOnly)}. Only SQL 4 CDS and tools built on it understand {(engineOnly.Count == 1 ? "this function" : "these functions")}."]);
    }

    /// <summary>What is wrong with the FetchXML, or null. The engine's own message for bad XML does not help.</summary>
    public static string? CheckFetchXml(string? fetchXml)
    {
        if (string.IsNullOrWhiteSpace(fetchXml)) return "Enter the FetchXML to convert.";
        try
        {
            var root = XDocument.Parse(fetchXml).Root!;
            if (root.Name.LocalName != "fetch") return "The FetchXML must start with a fetch element.";
            return root.Elements("entity").Count() == 1 && !string.IsNullOrWhiteSpace((string?)root.Element("entity")!.Attribute("name"))
                ? null
                : "The fetch element must contain one entity element with a name.";
        }
        catch (XmlException ex)
        {
            return $"This is not valid XML. {ex.Message}";
        }
    }

    private static (SqlFetchXmlDto Query, bool HasVariables) Clean(string fetchXml)
    {
        var root = XDocument.Parse(fetchXml).Root!;
        var hasVariables = false;
        foreach (var element in root.DescendantsAndSelf())
        {
            hasVariables |= Variable().IsMatch((string?)element.Attribute("value") ?? "")
                || (element.Name.LocalName == "value" && Variable().IsMatch(element.Value));
            element.Attributes().Where(attribute => attribute.Name.Namespace == Generator || (attribute.IsNamespaceDeclaration && attribute.Value == Generator.NamespaceName)).Remove();
        }

        return (new SqlFetchXmlDto((string?)root.Element("entity")?.Attribute("name") ?? "", root.ToString()), hasVariables);
    }

    private sealed class FunctionVisitor : TSqlFragmentVisitor
    {
        public List<string> Names { get; } = [];

        public override void Visit(FunctionCall node) => Names.Add(node.FunctionName.Value);
    }

    [GeneratedRegex(@"^@\w+$")]
    private static partial Regex Variable();
}
