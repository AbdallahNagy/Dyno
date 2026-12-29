using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// Reads the SQL before anything runs and refuses whatever is not known to only read. It covers what
/// <see cref="SqlMessagePolicy"/> cannot see, such as local files, and names the line, so the user learns about a
/// mistake before half the script has run.
/// </summary>
public static class SqlStaticCheck
{
    /// <summary>What is wrong with the SQL, or null when it may run. Call it on <see cref="SqlThread"/>.</summary>
    public static SqlProblemDto? Check(string sql)
    {
        if (SqlSizeCheck.CheckText(sql) is { } tooLong) return tooLong;

        // Quoted identifiers match the engine's own parser setting.
        var fragment = new TSql160Parser(true).Parse(new StringReader(sql), out var errors);
        if (errors.Count > 0)
            return new SqlProblemDto(SqlProblemCode.Sql, errors[0].Message, errors[0].Line > 0 ? errors[0].Line : null);
        if (SqlSizeCheck.CheckTree(fragment) is { } tooDeep) return tooDeep;

        var visitor = new ReadOnlyVisitor();
        fragment.Accept(visitor);
        return visitor.First is { } found
            ? new SqlProblemDto(SqlProblemCode.NotAllowed, $"Line {found.Line} uses {found.What}. Nothing was run.", found.Line, found.What)
            : null;
    }

    private sealed class ReadOnlyVisitor : TSqlFragmentVisitor
    {
        private int _firstOffset = int.MaxValue;

        public (int Line, string What)? First { get; private set; }

        /// <summary>Everything that is a statement comes through here. Only the ones listed may run.</summary>
        public override void Visit(TSqlStatement node)
        {
            switch (node)
            {
                case BeginEndBlockStatement or IfStatement or WhileStatement or TryCatchStatement
                    or BreakStatement or ContinueStatement or GoToStatement or LabelStatement or ReturnStatement
                    or DeclareVariableStatement or SetVariableStatement or DeclareTableVariableStatement
                    or PrintStatement or ThrowStatement or RaiseErrorStatement
                    or SetCommandStatement or PredicateSetStatement:
                    break;
                case SelectStatement select:
                    if (select.Into is { } into && !IsTemporary(into)) Refuse(into, "SELECT INTO");
                    break;
                case CreateTableStatement create:
                    if (!IsTemporary(create.SchemaObjectName)) Refuse(node, "CREATE TABLE");
                    break;
                case DropTableStatement drop:
                    if (!drop.Objects.All(IsTemporary)) Refuse(node, "DROP TABLE");
                    break;
                case InsertStatement insert:
                    CheckChange(insert, insert.InsertSpecification, null, "INSERT");
                    break;
                case UpdateStatement update:
                    CheckChange(update, update.UpdateSpecification, update.UpdateSpecification.FromClause, "UPDATE");
                    break;
                case DeleteStatement delete:
                    CheckChange(delete, delete.DeleteSpecification, delete.DeleteSpecification.FromClause, "DELETE");
                    break;
                default:
                    Refuse(node, NameOf(node));
                    break;
            }

            // Hints can raise the parallelism Dyno sets, skip plug-ins, or send undocumented options to Dataverse.
            if (node is StatementWithCtesAndXmlNamespaces { OptimizerHints: [var hint, ..] }) Refuse(hint, "OPTION");
        }

        /// <summary>A name that starts with # must always be a temporary table, so a change to it stays in this script.</summary>
        public override void Visit(CommonTableExpression node)
        {
            if (IsHash(node.ExpressionName)) Refuse(node, "WITH for a name that starts with #");
        }

        /// <summary>Rows can also come from functions, files and other servers.</summary>
        public override void Visit(TableReference node)
        {
            if (node is TableReferenceWithAlias { Alias: { } alias } && IsHash(alias)) Refuse(alias, "an alias that starts with #");

            switch (node)
            {
                case NamedTableReference named:
                    if (Is(named.SchemaObject.SchemaIdentifier, "archive")) Refuse(node, "the archive schema");
                    break;
                case QualifiedJoin join:
                    if (join.JoinHint != JoinHint.None) Refuse(node, $"a {join.JoinHint.ToString().ToUpperInvariant()} join hint");
                    break;
                case UnqualifiedJoin or JoinParenthesisTableReference or OdbcQualifiedJoinTableReference or QueryDerivedTable or InlineDerivedTable
                    or VariableTableReference or PivotedTableReference or UnpivotedTableReference or OpenJsonTableReference:
                    break;
                case GlobalFunctionTableReference function:
                    if (!Is(function.Name, "string_split")) Refuse(node, $"the function {function.Name.Value}");
                    break;
                case SchemaObjectFunctionTableReference function:
                    // Without a schema, or in dbo, the function is a Dataverse message, and a message can change data.
                    if (!Is(function.SchemaObject.SchemaIdentifier, "sys"))
                        Refuse(node, $"the function {function.SchemaObject.BaseIdentifier.Value}");
                    break;
                default:
                    Refuse(node, NameOf(node));
                    break;
            }
        }

        /// <summary>INSERT INTO #temp EXEC ... is an INSERT whose rows come from a message.</summary>
        public override void Visit(ExecuteSpecification node) => Refuse(node, "EXEC");

        private void Refuse(TSqlFragment node, string what)
        {
            // Outer fragments are visited first; report what comes first in the text.
            if (node.StartOffset >= _firstOffset) return;
            _firstOffset = node.StartOffset;
            First = (node.StartLine, what);
        }

        private static bool Is(Identifier? identifier, string name) =>
            identifier is not null && identifier.Value.Equals(name, StringComparison.OrdinalIgnoreCase);

        private static bool IsTemporary(SchemaObjectName name) =>
            name.Identifiers.Count == 1 && name.BaseIdentifier.Value.StartsWith('#');

        /// <summary>Only a temporary table or a table variable may be changed, and only when nothing else can be meant.</summary>
        private void CheckChange(TSqlStatement statement, DataModificationSpecification change, FromClause? from, string what)
        {
            var allowed = change.Target switch
            {
                VariableTableReference => true,
                NamedTableReference named => IsTemporary(named.SchemaObject) || (from is not null && IsAliasOfTemporary(named, from, statement)),
                _ => false,
            };
            if (!allowed) Refuse(change, what);
            if (change.OutputIntoClause?.IntoTable is { } into && into is not VariableTableReference && !(into is NamedTableReference output && IsTemporary(output.SchemaObject)))
                Refuse(into, "OUTPUT INTO");
        }

        /// <summary>
        /// UPDATE t SET ... FROM #temp AS t. The engine looks for the name in more places than SQL Server does, and
        /// otherwise takes a real table of that name. So the name must be used exactly once in the statement besides
        /// the target, as the alias of a temporary table in the statement's own FROM.
        /// </summary>
        private static bool IsAliasOfTemporary(NamedTableReference target, FromClause from, TSqlStatement statement)
        {
            if (target.SchemaObject.Identifiers.Count != 1) return false;
            var name = target.SchemaObject.BaseIdentifier.Value;
            if (!from.TableReferences.SelectMany(Joined).Any(table => Is(table.Alias, name) && IsTemporary(table.SchemaObject))) return false;

            var names = new NameVisitor(name, target);
            statement.Accept(names);
            return names.Count == 1;
        }

        /// <summary>The tables a FROM lists or joins itself, not those inside its subqueries.</summary>
        private static IEnumerable<NamedTableReference> Joined(TableReference table) => table switch
        {
            NamedTableReference named => [named],
            JoinTableReference join => Joined(join.FirstTableReference).Concat(Joined(join.SecondTableReference)),
            JoinParenthesisTableReference parenthesis => Joined(parenthesis.Join),
            _ => [],
        };

        private static bool IsHash(Identifier identifier) => identifier.Value.StartsWith('#');

        /// <summary>The words the statement starts with, such as EXEC or CREATE VIEW.</summary>
        private static string NameOf(TSqlFragment node)
        {
            // The word EXEC may be left out of a script's first statement.
            if (node is ExecuteStatement) return "EXEC";
            if (node is DataModificationTableReference) return "a change inside FROM";

            var words = new List<string>();
            for (var i = node.FirstTokenIndex; i >= 0 && i <= node.LastTokenIndex && words.Count < 2; i++)
            {
                var token = node.ScriptTokenStream[i];
                if (token.TokenType is TSqlTokenType.WhiteSpace or TSqlTokenType.SingleLineComment or TSqlTokenType.MultilineComment) continue;
                if (!token.Text.All(char.IsLetter)) break;
                words.Add(token.Text.ToUpperInvariant());
                if (words[0] is not ("CREATE" or "ALTER" or "DROP" or "BEGIN" or "DECLARE" or "BULK" or "TRUNCATE" or "EXECUTE")) break;
            }

            return words switch
            {
                [] => "a statement that is not a query",
                ["DECLARE", _] => "a cursor",
                _ => string.Join(' ', words),
            };
        }
    }

    /// <summary>Counts how often a table, an alias or a WITH expression has the name, apart from the target itself.</summary>
    private sealed class NameVisitor(string name, TableReference target) : TSqlFragmentVisitor
    {
        public int Count { get; private set; }

        public override void Visit(CommonTableExpression node) => Add(node.ExpressionName);

        public override void Visit(TableReference node)
        {
            if (ReferenceEquals(node, target)) return;
            if (node is TableReferenceWithAlias { Alias: { } alias }) Add(alias);
            if (node is NamedTableReference named) Add(named.SchemaObject.BaseIdentifier);
        }

        private void Add(Identifier? identifier)
        {
            if (string.Equals(identifier?.Value, name, StringComparison.OrdinalIgnoreCase)) Count++;
        }
    }
}
