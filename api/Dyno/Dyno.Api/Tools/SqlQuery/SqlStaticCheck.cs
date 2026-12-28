using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// Reads the SQL before anything runs and refuses whatever is not known to only read. It covers what
/// <see cref="SqlMessagePolicy"/> cannot see, such as local files, and names the line, so the user learns about a
/// mistake before half the script has run.
/// </summary>
public static class SqlStaticCheck
{
    /// <summary>What is wrong with the SQL, or null when it may run.</summary>
    public static SqlProblemDto? Check(string sql)
    {
        // Quoted identifiers match the engine's own parser setting.
        var fragment = new TSql160Parser(true).Parse(new StringReader(sql), out var errors);
        if (errors.Count > 0)
            return new SqlProblemDto(SqlProblemCode.Sql, errors[0].Message, errors[0].Line > 0 ? errors[0].Line : null);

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
                    if (!IsTemporary(insert.InsertSpecification.Target, null)) Refuse(insert.InsertSpecification, "INSERT");
                    break;
                case UpdateStatement update:
                    if (!IsTemporary(update.UpdateSpecification.Target, update.UpdateSpecification.FromClause)) Refuse(update.UpdateSpecification, "UPDATE");
                    break;
                case DeleteStatement delete:
                    if (!IsTemporary(delete.DeleteSpecification.Target, delete.DeleteSpecification.FromClause)) Refuse(delete.DeleteSpecification, "DELETE");
                    break;
                default:
                    Refuse(node, NameOf(node));
                    break;
            }

            // Hints can raise the parallelism Dyno sets, skip plug-ins, or send undocumented options to Dataverse.
            if (node is StatementWithCtesAndXmlNamespaces { OptimizerHints: [var hint, ..] }) Refuse(hint, "OPTION");
        }

        /// <summary>Rows can also come from functions, files and other servers.</summary>
        public override void Visit(TableReference node)
        {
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

        private static bool IsTemporary(TableReference target, FromClause? from)
        {
            if (target is VariableTableReference) return true;
            if (target is not NamedTableReference named) return false;
            if (IsTemporary(named.SchemaObject)) return true;

            // UPDATE t SET ... FROM #temp AS t
            if (named.SchemaObject.Identifiers.Count != 1 || from is null) return false;
            var aliases = new AliasVisitor(named.SchemaObject.BaseIdentifier.Value);
            from.Accept(aliases);
            return aliases.Matches is [var only] && only is NamedTableReference source && IsTemporary(source.SchemaObject);
        }

        /// <summary>The words the statement starts with, such as EXEC or CREATE VIEW.</summary>
        private static string NameOf(TSqlFragment node)
        {
            // The word EXEC may be left out of a script's first statement.
            if (node is ExecuteStatement) return "EXEC";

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

    private sealed class AliasVisitor(string alias) : TSqlFragmentVisitor
    {
        public List<TableReferenceWithAlias> Matches { get; } = [];

        public override void Visit(TableReferenceWithAlias node)
        {
            if (string.Equals(node.Alias?.Value, alias, StringComparison.OrdinalIgnoreCase)) Matches.Add(node);
        }
    }
}
