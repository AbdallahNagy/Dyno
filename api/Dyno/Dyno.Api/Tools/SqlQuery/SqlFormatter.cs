using MarkMpn.Sql4Cds.Engine;
using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>Lays SQL out again: one clause per line, keywords in capitals. Call it on <see cref="SqlThread"/>.</summary>
public static class SqlFormatter
{
    public static (string? Sql, SqlProblemDto? Problem) Format(string sql)
    {
        if (SqlSizeCheck.CheckText(sql) is { } tooLong) return (null, tooLong);
        var fragment = Parse(sql, out var errors);
        if (errors is [var first, ..]) return (null, new SqlProblemDto(SqlProblemCode.Sql, first.Message, first.Line > 0 ? first.Line : null));
        if (SqlSizeCheck.CheckTree(fragment) is { } tooDeep) return (null, tooDeep);
        // Nothing but comments has no statement to lay out.
        if (fragment is TSqlScript { Batches.Count: 0 }) return (sql, null);

        var formatted = QueryFormatter.Format(fragment);
        // The engine puts the comments back by matching words. If it ever loses one or breaks the SQL, the user's text must stay.
        var again = Parse(formatted, out errors);
        return errors.Count == 0 && Comments(again).SequenceEqual(Comments(Parse(sql, out _)))
            ? (formatted, null)
            : (null, new SqlProblemDto(SqlProblemCode.Sql, "This SQL cannot be formatted without changing it, so Dyno left it as it is."));
    }

    private static TSqlFragment Parse(string sql, out IList<ParseError> errors) => new TSql160Parser(true).Parse(new StringReader(sql), out errors);

    private static IEnumerable<string> Comments(TSqlFragment fragment) =>
        fragment.ScriptTokenStream
            .Where(token => token.TokenType is TSqlTokenType.SingleLineComment or TSqlTokenType.MultilineComment)
            .Select(token => token.Text.Trim());
}
