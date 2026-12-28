using Dyno.Api.Tests.Tools.SqlQuery.Support;
using Dyno.Api.Tools.SqlQuery;
using Xunit;

namespace Dyno.Api.Tests.Tools.SqlQuery;

/// <summary>
/// A stack overflow would end the test process, so these check that SQL at a limit works and that SQL just over it is
/// refused. How far the limits are from an overflow is measured in the tool's brief.
/// </summary>
public sealed class SqlSizeCheckTests
{
    /// <summary>The most conditions one OR list may have: 300 levels, less the 8 the rest of the query takes.</summary>
    public const int MostTerms = 292;

    [Fact]
    public async Task An_or_list_at_the_limit_runs_and_a_longer_one_is_told_to_use_in()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse());
        Assert.Null(await Check(Or(MostTerms)));
        Assert.Equal(SqlRunStatus.Completed, runner.Run(Or(MostTerms)).Status);

        var problem = await Check(Or(MostTerms + 1));

        Assert.Equal(new SqlProblemDto(SqlProblemCode.Sql, "Too many conditions are joined with OR. Use a list instead, such as name IN ('a', 'b', 'c').", 3), problem);

        static string Or(int terms) => $"SELECT name\nFROM account\nWHERE {Repeat(terms, " OR ", i => $"name = 'Account {i}'")}";
    }

    [Fact]
    public async Task Long_in_lists_work()
    {
        Assert.Null(await Check(In(45_000)));
        using var runner = new SqlRunner(new FakeSqlDataverse());
        Assert.Equal((SqlRunStatus.Completed, 25), (runner.Run(In(10_000)).Status, runner.Run(In(10_000)).ResultSets[0].RowCount));

        static string In(int values) => $"SELECT name FROM account WHERE name IN ({Repeat(values, ", ", i => $"'Account {i}'")})";
    }

    /// <summary>Everything here has fewer levels than the limit, and planning and running it works.</summary>
    [Theory]
    [MemberData(nameof(Shapes))]
    public async Task Sql_just_under_the_limits_completes(string name, string sql)
    {
        Assert.Null(await Check(sql));
        using var runner = new SqlRunner(new FakeSqlDataverse());

        var run = runner.Run(sql);

        Assert.True(run.Status == SqlRunStatus.Completed, $"{name}: {run.Error?.Message}");
    }

    public static TheoryData<string, string> Shapes => new()
    {
        { "sum", $"SELECT {Repeat(294, "+", _ => "1")} AS n" },
        { "parentheses", $"SELECT {Nest(100, "(", "1", ")")} AS n" },
        { "functions", $"SELECT {Nest(99, "UPPER(", "name", ")")} AS n FROM account" },
        { "CASE", $"SELECT {Nest(145, "CASE WHEN 1 = 1 THEN ", "1", " END")} AS n" },
        { "derived tables", $"{Nest(97, "SELECT n FROM (", "SELECT 1 AS n", ") AS t")}" },
        { "subqueries", $"SELECT {Nest(97, "(SELECT ", "1", ")")} AS n" },
        { "UNION", Repeat(293, " UNION ALL ", i => $"SELECT {i} AS n") },
        { "NOT", $"SELECT name FROM account WHERE {Nest(290, "NOT ", "name = 'x'", "")}" },
        { "blocks", Nest(290, "BEGIN ", "PRINT 'x'", " END") },
        { "ELSE IF", Nest(290, "IF 1 = 2 PRINT 'x' ELSE ", "PRINT 'y'", "") },
        { "expressions that use the one before", $"WITH c0 AS (SELECT 1 AS n){Repeat(90, "", i => $", c{i + 1} AS (SELECT n FROM c{i})")} SELECT n FROM c90" },
    };

    /// <summary>
    /// All of these would overflow the stack of an ordinary thread in the lexer, the parser, the check or the engine,
    /// or take so long to plan that the query never starts.
    /// </summary>
    [Theory]
    [InlineData("(", "1", ")", 101, "More than 100 parentheses are open at once")]
    [InlineData("- ", "1", "", 300, "nested too deeply")]
    [InlineData("- ", "1", "", 95_000, "nested too deeply")]
    [InlineData("CASE WHEN 1 = 1 THEN ", "1", " END", 150, "nested too deeply")]
    [InlineData("CASE WHEN 1 = 1 THEN ", "1", " END", 11_000, "nested too deeply")]
    [InlineData("(SELECT ", "1", ")", 100, "nested too deeply")]
    [InlineData("1 + ", "1", "", 45_000, "nested too deeply")]
    [InlineData("1 + ", "1", "", 60_000, "The SQL has more than 100,000 words, values and symbols")]
    [InlineData("/*", "", "*/", 100_000, "too many comments")]
    public async Task Sql_over_a_limit_is_refused(string before, string middle, string after, int times, string reason)
    {
        var problem = await Check($"SELECT 1 AS n;\nSELECT {Nest(times, before, middle, after)} AS n");

        Assert.Equal((SqlProblemCode.Sql, 2), (problem?.Code, problem?.Line));
        Assert.Contains(reason, problem!.Message);
    }

    [Fact]
    public async Task Expressions_that_multiply_each_other_are_refused()
    {
        Assert.Null(await Check(Doubling(7)));
        Assert.Contains("The common table expressions use each other too many times", (await Check(Doubling(8)))?.Message);
        Assert.Contains("The common table expressions use each other too many times", (await Check(Doubling(5_000)))?.Message);
        Assert.Contains("nested too deeply", (await Check(Chain(110)))?.Message);

        static string Doubling(int times) => $"WITH c0 AS (SELECT 1 AS n){Repeat(times, "", i => $", c{i + 1} AS (SELECT a.n FROM c{i} a CROSS JOIN c{i} b)")} SELECT n FROM c{times}";
        static string Chain(int times) => $"WITH c0 AS (SELECT 1 AS n){Repeat(times, "", i => $", c{i + 1} AS (SELECT n FROM c{i})")} SELECT n FROM c{times}";
    }

    [Fact]
    public async Task Text_that_the_engine_reads_as_xpath_is_limited_and_other_text_is_not()
    {
        Assert.Contains("The XPath has more than 4,000 characters", (await Check($"SELECT CAST('<a/>' AS xml).value('{Repeat(3_000, "+", _ => "1")}', 'int') AS n"))?.Message);
        Assert.Null(await Check($"SELECT '{new string('x', 500_000)}' AS n"));
        Assert.StartsWith("The SQL has more than 1,000,000 characters.", (await Check($"SELECT '{new string('x', 1_000_000)}' AS n"))?.Message);
    }

    private static Task<SqlProblemDto?> Check(string sql) => SqlThread.Run(() => SqlStaticCheck.Check(sql));

    private static string Repeat(int times, string separator, Func<int, string> part) => string.Join(separator, Enumerable.Range(0, times).Select(part));

    private static string Nest(int times, string before, string middle, string after) =>
        string.Concat(Enumerable.Repeat(before, times)) + middle + string.Concat(Enumerable.Repeat(after, times));
}
