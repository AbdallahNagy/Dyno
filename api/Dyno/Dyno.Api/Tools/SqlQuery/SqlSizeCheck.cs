using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>
/// Refuses SQL that is too long or too deeply nested. The parser and the engine call themselves once for each level,
/// and a stack overflow cannot be caught: it ends the sidecar for every tool. The limits and the point where each
/// step breaks are measured in the tool's brief. Everything here must run on <see cref="SqlThread"/>.
/// </summary>
public static class SqlSizeCheck
{
    public const int MostCharacters = 1_000_000;
    /// <summary>Words, values and symbols. Keeps the parser safe whatever the SQL looks like, since no level takes less than one.</summary>
    public const int MostTokens = 100_000;
    /// <summary>The lexer calls itself for a comment inside a comment.</summary>
    public const int MostComments = 5_000;
    /// <summary>The time some shapes take to parse grows quickly with this, and parsing cannot be cancelled.</summary>
    public const int MostParentheses = 100;
    /// <summary>Levels in the parsed SQL. Each term of a + b + c or a OR b OR c is one more level.</summary>
    public const int MostLevels = 300;
    /// <summary>The engine plans a common table expression again for each use, so uses of uses multiply.</summary>
    public const int MostExpansions = 500;
    /// <summary>The XPath reader calls itself too, and the parser sees only a string.</summary>
    public const int MostXPathCharacters = 4_000;

    /// <summary>What must hold before the parser may see the SQL.</summary>
    public static SqlProblemDto? CheckText(string sql)
    {
        if (sql.Length > MostCharacters)
            return new SqlProblemDto(SqlProblemCode.Sql, $"The SQL has more than {MostCharacters:N0} characters. Split it into shorter scripts.");

        // Also counts those inside text, which is more than the lexer nests and never less.
        var comments = 0;
        for (var at = sql.IndexOf("/*", StringComparison.Ordinal); at >= 0; at = sql.IndexOf("/*", at + 2, StringComparison.Ordinal))
        {
            if (++comments > MostComments) return Problem(LineAt(sql, at), "The SQL has too many comments. Remove some of them.");
        }

        var tokens = 0;
        var open = 0;
        foreach (var token in new TSql160Parser(true).GetTokenStream(new StringReader(sql), out IList<ParseError> _))
        {
            if (token.TokenType is TSqlTokenType.WhiteSpace or TSqlTokenType.SingleLineComment or TSqlTokenType.MultilineComment) continue;
            if (++tokens > MostTokens)
                return Problem(token.Line, $"The SQL has more than {MostTokens:N0} words, values and symbols. Split it into shorter scripts.");
            if (token.TokenType == TSqlTokenType.LeftParenthesis && ++open > MostParentheses)
                return Problem(token.Line, $"More than {MostParentheses} parentheses are open at once. Simplify the query.");
            if (token.TokenType == TSqlTokenType.RightParenthesis && open > 0) open--;
        }

        return null;
    }

    /// <summary>What must hold before the engine may plan the SQL.</summary>
    public static SqlProblemDto? CheckTree(TSqlFragment script)
    {
        var levels = new LevelVisitor();
        script.Accept(levels);
        return levels.Problem;
    }

    private static SqlProblemDto Problem(int line, string message) => new(SqlProblemCode.Sql, message, line);

    private static int LineAt(string sql, int offset) => sql.AsSpan(0, offset).Count('\n') + 1;

    /// <summary>Counts how deep the parsed SQL goes, with every common table expression in the place it is used.</summary>
    private sealed class LevelVisitor(Dictionary<string, (int Levels, int Expansions)>? outer = null) : TSqlFragmentVisitor
    {
        private readonly Stack<TSqlFragment> _around = new();
        private Dictionary<string, (int Levels, int Expansions)> _expressions = outer ?? [];
        private int _levels;
        private int _expansions;

        public SqlProblemDto? Problem { get; private set; }

        public override void Visit(TSqlFragment node)
        {
            if (Problem is not null || node.FirstTokenIndex < 0) return;

            // Parents come before what is inside them, and siblings do not overlap.
            while (_around.TryPeek(out var top) && (node.FirstTokenIndex < top.FirstTokenIndex || node.LastTokenIndex > top.LastTokenIndex)) _around.Pop();
            _around.Push(node);
            Reach(_around.Count, node);

            switch (node)
            {
                case StatementWithCtesAndXmlNamespaces statement:
                    _expansions = 0;
                    _expressions = new(StringComparer.OrdinalIgnoreCase);
                    foreach (var expression in statement.WithCtesAndXmlNamespaces?.CommonTableExpressions ?? [])
                    {
                        var inner = new LevelVisitor(_expressions);
                        expression.QueryExpression.Accept(inner);
                        if ((Problem = inner.Problem) is not null) return;
                        _expressions[expression.ExpressionName.Value] = (inner._levels, inner._expansions);
                    }
                    break;
                case NamedTableReference { SchemaObject.Identifiers: [var name] } when _expressions.TryGetValue(name.Value, out var used)
                        // Those inside the list of expressions were counted above.
                        && !_around.Any(around => around is CommonTableExpression):
                    _expansions += used.Expansions + 1;
                    if (_expansions > MostExpansions)
                        Problem = SqlSizeCheck.Problem(node.StartLine, "The common table expressions use each other too many times. Put the first ones in a temporary table.");
                    else
                        Reach(_around.Count + used.Levels, node);
                    break;
                case FunctionCall { CallTarget: not null } call when call.Parameters.Any(parameter => parameter is StringLiteral { Value.Length: > MostXPathCharacters }):
                    Problem = SqlSizeCheck.Problem(node.StartLine, $"The XPath has more than {MostXPathCharacters:N0} characters. Simplify it.");
                    break;
            }
        }

        private void Reach(int levels, TSqlFragment node)
        {
            _levels = Math.Max(_levels, levels);
            if (_levels <= MostLevels) return;
            Problem = _around.Count(IsOr) > MostLevels / 2
                ? SqlSizeCheck.Problem(node.StartLine, "Too many conditions are joined with OR. Use a list instead, such as name IN ('a', 'b', 'c').")
                : SqlSizeCheck.Problem(node.StartLine, $"The SQL is nested too deeply or joins too many terms. Dyno accepts {MostLevels} levels. Split it, for example with a temporary table or a variable.");
        }

        private static bool IsOr(TSqlFragment node) => node is BooleanBinaryExpression { BinaryExpressionType: BooleanBinaryExpressionType.Or };
    }
}
