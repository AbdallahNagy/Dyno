using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// Reads the SQL before anything runs and refuses whatever is not known to only read, or, when the user allows
/// changes, to change one named table. It covers what <see cref="SqlMessagePolicy"/> cannot see, such as local files,
/// and names the line, so the user learns about a mistake before half the script has run.
/// </summary>
public static class SqlStaticCheck
{
    /// <summary>What is wrong with SQL that should only read, or null when it may run. Call it on <see cref="SqlThread"/>.</summary>
    public static SqlProblemDto? Check(string sql) => Check(sql, false, out _);

    /// <param name="changes">The statements that change a Dataverse table, when they are allowed.</param>
    public static SqlProblemDto? Check(string sql, bool allowChanges, out IReadOnlyList<SqlPlannedChange> changes)
    {
        changes = [];
        if (SqlSizeCheck.CheckText(sql) is { } tooLong) return tooLong;

        // Quoted identifiers match the engine's own parser setting.
        var fragment = new TSql160Parser(true).Parse(new StringReader(sql), out var errors);
        if (errors.Count > 0)
            return new SqlProblemDto(SqlProblemCode.Sql, errors[0].Message, errors[0].Line > 0 ? errors[0].Line : null);
        if (SqlSizeCheck.CheckTree(fragment) is { } tooDeep) return tooDeep;

        var visitor = new StatementVisitor(allowChanges);
        fragment.Accept(visitor);
        if (visitor.First is { } found)
        {
            var text = $"Line {found.Line} uses {found.What}. Nothing was run.";
            return new SqlProblemDto(SqlProblemCode.NotAllowed, found.Advice is null ? text : $"{text} {found.Advice}", found.Line, found.What);
        }

        // Last, so that nobody turns changes on for a script that cannot run anyway.
        if (!allowChanges && visitor.Changes is [var change, ..])
            return new SqlProblemDto(SqlProblemCode.ChangesOff, $"Line {change.Line} uses {change.Operation}. Nothing was run.", change.Line, change.Operation);
        changes = visitor.CanRepeat ? [.. visitor.Changes.Select(change => change with { CanRepeat = true })] : visitor.Changes;
        return null;
    }

    private sealed class StatementVisitor(bool allowChanges) : TSqlFragmentVisitor
    {
        private int _firstOffset = int.MaxValue;

        public (int Line, string What, string? Advice)? First { get; private set; }

        public List<SqlPlannedChange> Changes { get; } = [];

        /// <summary>Whether the script holds a loop, or a GOTO, which can make one.</summary>
        public bool CanRepeat { get; private set; }

        /// <summary>Everything that is a statement comes through here. Only the ones listed may run.</summary>
        public override void Visit(TSqlStatement node)
        {
            CanRepeat |= node is WhileStatement or GoToStatement;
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
                    CheckChange(insert, insert.InsertSpecification, null, null, SqlChangeRules.Insert);
                    break;
                case UpdateStatement update:
                    CheckChange(update, update.UpdateSpecification, update.UpdateSpecification.FromClause, update.UpdateSpecification.WhereClause, SqlChangeRules.Update);
                    break;
                case DeleteStatement delete:
                    CheckChange(delete, delete.DeleteSpecification, delete.DeleteSpecification.FromClause, delete.DeleteSpecification.WhereClause, SqlChangeRules.Delete);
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

        private void Refuse(TSqlFragment node, string what, string? advice = null)
        {
            // Outer fragments are visited first; report what comes first in the text.
            if (node.StartOffset >= _firstOffset) return;
            _firstOffset = node.StartOffset;
            First = (node.StartLine, what, advice);
        }

        private static bool Is(Identifier? identifier, string name) =>
            identifier is not null && identifier.Value.Equals(name, StringComparison.OrdinalIgnoreCase);

        private static bool IsTemporary(SchemaObjectName name) =>
            name.Identifiers.Count == 1 && name.BaseIdentifier.Value.StartsWith('#');

        /// <summary>
        /// Temporary tables and table variables may always be changed. For anything else the statement must say plainly
        /// which table it changes, and which rows.
        /// </summary>
        private void CheckChange(TSqlStatement statement, DataModificationSpecification change, FromClause? from, WhereClause? where, string operation)
        {
            if (change.OutputIntoClause?.IntoTable is { } into && into is not VariableTableReference && !(into is NamedTableReference output && IsTemporary(output.SchemaObject)))
                Refuse(into, "OUTPUT INTO");
            if (change.Target is VariableTableReference) return;
            if (change.Target is not NamedTableReference target)
            {
                Refuse(change, operation);
                return;
            }

            if (IsTemporary(target.SchemaObject) || (from is not null && IsAliasOfTemporary(target, from, statement))) return;

            var table = TableOf(target, from, statement);
            if (CheckTable(change, target, table, where, operation)) Changes.Add(new SqlPlannedChange(change.StartLine, operation, table!));
        }

        private bool CheckTable(DataModificationSpecification change, NamedTableReference target, string? table, WhereClause? where, string operation)
        {
            if (table is null)
                return Refused(target, $"{operation} on {target.SchemaObject.BaseIdentifier.Value}", "Name a Dataverse table, or the alias that the statement's own FROM gives to one.");
            if (SqlChangeRules.Refuse(operation, table) is { } advice)
                return Refused(change, $"{operation} on {table}", advice);
            foreach (var column in (change as UpdateSpecification)?.SetClauses.OfType<AssignmentSetClause>().Select(set => set.Column?.MultiPartIdentifier?.Identifiers.LastOrDefault()) ?? [])
            {
                if (column is not null && SqlChangeRules.RefuseColumn(table, column.Value) is { } other)
                    return Refused(column, $"{operation} of {column.Value} on {table}", other);
            }

            // What the user can still put right matters once changes are on.
            if (!allowChanges) return true;
            if (target.TableHints is [var hint, ..]) return Refused(hint, $"a table hint on {operation}", "Remove the hint.");
            if (operation == SqlChangeRules.Insert) return true;
            if (where?.SearchCondition is null)
                return Refused(change, $"{operation} without WHERE", "Add a WHERE clause that says which rows to change.");
            var columns = new ColumnVisitor();
            where.SearchCondition.Accept(columns);
            return columns.Found || Refused(where, $"a WHERE clause without a column on {operation}", "Say which rows to change by comparing a column.");
        }

        private bool Refused(TSqlFragment node, string what, string? advice = null)
        {
            Refuse(node, what, advice);
            return false;
        }

        /// <summary>
        /// The Dataverse table a statement changes, or null when that is not plain to see. The engine would also change
        /// a table through a WITH name or a subquery, or in the recycle bin.
        /// </summary>
        private static string? TableOf(NamedTableReference target, FromClause? from, TSqlStatement statement)
        {
            var name = target.SchemaObject.BaseIdentifier.Value;
            if (!IsInDbo(target.SchemaObject) || (statement as StatementWithCtesAndXmlNamespaces)?.WithCtesAndXmlNamespaces?.CommonTableExpressions.Any(with => Is(with.ExpressionName, name)) == true) return null;
            if (from is null) return name;

            var tables = from.TableReferences.SelectMany(Listed).ToList();
            var found = target.SchemaObject.SchemaIdentifier is null ? tables.Where(table => Is(table.Alias, name)).ToList() : [];
            if (found.Count == 0) found = [.. tables.Where(table => table is NamedTableReference named && Is(named.SchemaObject.BaseIdentifier, name))];
            return found is [NamedTableReference only] && IsInDbo(only.SchemaObject) && !IsHash(only.SchemaObject.BaseIdentifier)
                ? only.SchemaObject.BaseIdentifier.Value
                : null;
        }

        /// <summary>The names a FROM gives to tables and to subqueries.</summary>
        private static IEnumerable<TableReferenceWithAlias> Listed(TableReference table) => table switch
        {
            JoinTableReference join => Listed(join.FirstTableReference).Concat(Listed(join.SecondTableReference)),
            JoinParenthesisTableReference parenthesis => Listed(parenthesis.Join),
            TableReferenceWithAlias named => [named],
            _ => [],
        };

        private static bool IsInDbo(SchemaObjectName name) =>
            name.ServerIdentifier is null && name.DatabaseIdentifier is null && (name.SchemaIdentifier is null || Is(name.SchemaIdentifier, "dbo"));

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

    private sealed class ColumnVisitor : TSqlFragmentVisitor
    {
        public bool Found { get; private set; }

        public override void Visit(ColumnReferenceExpression node) => Found = true;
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
