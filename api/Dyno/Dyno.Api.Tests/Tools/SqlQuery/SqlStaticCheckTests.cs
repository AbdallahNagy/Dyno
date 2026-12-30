using Dyno.Api.Tools.SqlQuery;
using Xunit;

namespace Dyno.Api.Tests.Tools.SqlQuery;

public sealed class SqlStaticCheckTests
{
    [Theory]
    [InlineData("SELECT TOP 10 name FROM account ORDER BY createdon DESC")]
    [InlineData("SELECT a.name, c.fullname FROM account a LEFT JOIN contact c ON a.primarycontactid = c.contactid")]
    [InlineData("WITH t AS (SELECT name FROM account) SELECT name FROM t UNION ALL SELECT fullname FROM contact")]
    [InlineData("SELECT logicalname FROM metadata.entity")]
    [InlineData("SELECT name FROM bin.account")]
    [InlineData("SELECT value FROM STRING_SPLIT('a,b', ',')")]
    [InlineData("SELECT * FROM OPENJSON('[1]')")]
    [InlineData("SELECT * FROM (VALUES (1), (2)) AS v(n)")]
    [InlineData("SELECT a.name FROM account a CROSS APPLY (SELECT TOP 1 fullname FROM contact) c")]
    [InlineData("DECLARE @n int = 1; WHILE @n < 3 BEGIN PRINT @n; SET @n += 1; END")]
    [InlineData("BEGIN TRY SELECT 1 END TRY BEGIN CATCH THROW END CATCH")]
    [InlineData("SELECT name INTO #t FROM account; SELECT * FROM #t; DROP TABLE #t")]
    [InlineData("CREATE TABLE #t (n int); INSERT INTO #t (n) VALUES (1); UPDATE #t SET n = 2; DELETE FROM #t")]
    [InlineData("SELECT 1 AS n INTO #t; UPDATE x SET n = 2 FROM #t AS x; DELETE x FROM #t AS x")]
    [InlineData("SELECT 1 AS n INTO #t; UPDATE X SET n = c.n FROM (account AS a INNER JOIN #t AS x ON a.name = x.n) CROSS JOIN #t AS c")]
    [InlineData("SELECT 1 AS n INTO #t; DELETE #t FROM #t INNER JOIN account AS a ON a.name = #t.n")]
    [InlineData("SELECT 1 AS n INTO #t; WITH a AS (SELECT name FROM account) INSERT INTO #t (n) SELECT name FROM a")]
    [InlineData("DECLARE @t TABLE (n int); INSERT INTO @t (n) SELECT 1; SELECT * FROM @t")]
    [InlineData("SET NOCOUNT ON; SELECT 1")]
    [InlineData("SELECT 'DELETE FROM account' AS text -- UPDATE account")]
    public void Reads_and_temporary_tables_may_run(string sql) => Assert.Null(Check(sql));

    [Theory]
    [InlineData("MERGE account USING contact ON 1 = 1 WHEN MATCHED THEN DELETE;", "MERGE")]
    [InlineData("SELECT name INTO copy FROM account", "SELECT INTO")]
    [InlineData("SELECT name INTO dbo.#copy FROM account", "SELECT INTO")]
    [InlineData("CREATE TABLE t (n int)", "CREATE TABLE")]
    [InlineData("DROP TABLE account", "DROP TABLE")]
    [InlineData("DROP TABLE #t, account", "DROP TABLE")]
    [InlineData("TRUNCATE TABLE account", "TRUNCATE TABLE")]
    [InlineData("ALTER TABLE account ADD n int", "ALTER TABLE")]
    [InlineData("CREATE VIEW v AS SELECT 1 AS n", "CREATE VIEW")]
    [InlineData("EXEC WhoAmI", "EXEC")]
    [InlineData("EXECUTE SetState @EntityMoniker = 1", "EXEC")]
    [InlineData("WhoAmI", "EXEC")]
    [InlineData("EXEC sp_executesql N'DELETE FROM account'", "EXEC")]
    [InlineData("EXEC ('DELETE FROM account')", "EXEC")]
    [InlineData("INSERT INTO #t EXEC WhoAmI", "EXEC")]
    [InlineData("SELECT * FROM WhoAmI()", "the function WhoAmI")]
    [InlineData("SELECT * FROM dbo.WhoAmI()", "the function WhoAmI")]
    [InlineData("SELECT a.name FROM account a CROSS APPLY dbo.InstantiateTemplate(a.accountid) t", "the function InstantiateTemplate")]
    [InlineData("SELECT * FROM OPENROWSET(BULK 'C:\\secret.txt', SINGLE_CLOB) AS f", "OPENROWSET")]
    [InlineData("SELECT * FROM OPENQUERY(other, 'SELECT 1')", "OPENQUERY")]
    [InlineData("SELECT * FROM GENERATE_SERIES(1, 10)", "the function GENERATE_SERIES")]
    [InlineData("BULK INSERT account FROM 'C:\\x.csv'", "BULK INSERT")]
    [InlineData("SELECT name FROM account OPTION (MAXDOP 8)", "OPTION")]
    [InlineData("SELECT name FROM account OPTION (USE HINT ('BYPASS_CUSTOM_PLUGIN_EXECUTION'))", "OPTION")]
    [InlineData("SELECT 1 FROM account a INNER HASH JOIN contact c ON a.primarycontactid = c.contactid", "a HASH join hint")]
    [InlineData("SELECT name FROM archive.account", "the archive schema")]
    [InlineData("WAITFOR DELAY '00:01'", "WAITFOR")]
    [InlineData("DECLARE c CURSOR FOR SELECT name FROM account", "a cursor")]
    [InlineData("EXECUTE AS USER = 'x'", "EXECUTE AS")]
    [InlineData("REVERT", "REVERT")]
    [InlineData("BEGIN TRANSACTION", "BEGIN TRANSACTION")]
    [InlineData("USE other", "USE")]
    public void Everything_else_is_refused(string sql, string statement)
    {
        var problem = Check(sql);

        Assert.Equal((SqlProblemCode.NotAllowed, statement, 1), (problem?.Code, problem?.Statement, problem?.Line));
        Assert.Equal($"Line 1 uses {statement}. Nothing was run.", problem!.Message);
    }

    [Theory]
    [InlineData("UPDATE account SET name = 'x'", "UPDATE")]
    [InlineData("DELETE FROM account", "DELETE")]
    [InlineData("DELETE TOP (1) FROM account", "DELETE")]
    [InlineData("INSERT INTO account (name) VALUES ('x')", "INSERT")]
    [InlineData("UPDATE a SET name = 'x' FROM account AS a", "UPDATE")]
    [InlineData("UPDATE a SET name = 'x' FROM account AS a INNER JOIN #t AS b ON a.name = b.name", "UPDATE")]
    public void A_change_is_refused_until_changes_are_allowed(string sql, string statement)
    {
        var problem = Check(sql);

        Assert.Equal((SqlProblemCode.ChangesOff, statement, 1), (problem?.Code, problem?.Statement, problem?.Line));
        Assert.Equal($"Line 1 uses {statement}. Nothing was run.", problem!.Message);
    }

    [Theory]
    [InlineData("UPDATE account SET name = 'x' WHERE name = 'y'", "UPDATE account 1")]
    [InlineData("DELETE FROM dbo.[account] WHERE name IS NULL", "DELETE account 1")]
    [InlineData("INSERT INTO account (name) VALUES ('x')", "INSERT account 1")]
    [InlineData("INSERT INTO contact (fullname) SELECT name FROM account AS contact", "INSERT contact 1")]
    [InlineData("UPDATE a SET name = c.fullname FROM account AS a INNER JOIN contact AS c ON a.primarycontactid = c.contactid WHERE c.fullname <> ''", "UPDATE account 1")]
    [InlineData("DELETE account FROM account AS a WHERE a.name = 'x'", "DELETE account 1")]
    [InlineData("WITH t AS (SELECT contactid FROM contact) DELETE FROM account WHERE primarycontactid IN (SELECT contactid FROM t)", "DELETE account 1")]
    [InlineData("SELECT 1 AS n INTO #t\nIF 1 = 1\nUPDATE account SET name = 'x' WHERE name = 'y'\nDELETE FROM #t\nDELETE FROM contact WHERE fullname = 'z'", "UPDATE account 3, DELETE contact 5")]
    [InlineData("SELECT name FROM account; CREATE TABLE #t (n int); UPDATE #t SET n = 1", "")]
    [InlineData("UPDATE lead SET statuscode = 1 WHERE leadid = 'x'", "UPDATE lead 1")]
    public void An_allowed_change_names_its_table(string sql, string expected)
    {
        var (problem, changes) = CheckWithChanges(sql);

        Assert.Null(problem);
        Assert.Equal(expected, string.Join(", ", changes.Select(change => $"{change.Operation} {change.Table} {change.Line}")));
    }

    [Theory]
    [InlineData("UPDATE account SET name = 'x'", "UPDATE without WHERE")]
    [InlineData("DELETE TOP (1) FROM account", "DELETE without WHERE")]
    [InlineData("UPDATE account SET name = 'x' WHERE 1 = 1", "a WHERE clause without a column on UPDATE")]
    [InlineData("DELETE FROM account WHERE @@ROWCOUNT = 0", "a WHERE clause without a column on DELETE")]
    // The real table would be another one than the statement names.
    [InlineData("WITH t AS (SELECT * FROM account) UPDATE t SET name = 'x' WHERE name = 'y'", "UPDATE on t")]
    [InlineData("WITH t AS (SELECT * FROM account) INSERT INTO t (name) VALUES ('x')", "INSERT on t")]
    [InlineData("DELETE t FROM (SELECT * FROM account) AS t WHERE t.name = 'x'", "DELETE on t")]
    [InlineData("DELETE x FROM account AS a WHERE a.name = 'x'", "DELETE on x")]
    [InlineData("DELETE account FROM account AS a INNER JOIN account AS b ON a.name = b.name WHERE a.name = 'x'", "DELETE on account")]
    [InlineData("DELETE FROM bin.account WHERE name = 'x'", "DELETE on account")]
    [InlineData("DELETE a FROM bin.account AS a WHERE a.name = 'x'", "DELETE on a")]
    [InlineData("UPDATE metadata.entity SET logicalname = 'x' WHERE logicalname = 'y'", "UPDATE on entity")]
    [InlineData("DELETE FROM other.dbo.account WHERE name = 'x'", "DELETE on account")]
    [InlineData("DELETE FROM [other].[org].dbo.account WHERE name = 'x'", "DELETE on account")]
    // The change would not be what the statement says.
    [InlineData("DELETE FROM ActivityPointer WHERE subject = 'x'", "DELETE on ActivityPointer")]
    [InlineData("INSERT INTO listmember (listid, entityid) VALUES ('x', 'y')", "INSERT on listmember")]
    [InlineData("INSERT INTO principalobjectaccess (objectid) VALUES ('x')", "INSERT on principalobjectaccess")]
    [InlineData("DELETE FROM solutioncomponent WHERE solutionid = 'x'", "DELETE on solutioncomponent")]
    [InlineData("DELETE FROM solution WHERE uniquename = 'x'", "DELETE on solution")]
    [InlineData("DELETE FROM audit WHERE createdon < '2020-01-01'", "DELETE on audit")]
    [InlineData("UPDATE quote SET name = 'x' WHERE name = 'y'", "UPDATE on quote")]
    [InlineData("UPDATE i SET i.statecode = 1 FROM incident AS i WHERE i.title = 'x'", "UPDATE of statecode on incident")]
    [InlineData("UPDATE account SET importsequencenumber = 1 WHERE name = 'x'", "UPDATE of importsequencenumber on account")]
    // Hints and the rest stay refused.
    [InlineData("UPDATE account WITH (NOLOCK) SET name = 'x' WHERE name = 'y'", "a table hint on UPDATE")]
    [InlineData("DELETE FROM account WHERE name = 'x' OPTION (USE HINT ('BYPASS_CUSTOM_PLUGIN_EXECUTION'))", "OPTION")]
    [InlineData("DELETE FROM account WHERE name = 'x' OPTION (USE HINT ('CONTINUE_ON_ERROR'))", "OPTION")]
    [InlineData("INSERT INTO account (name) EXEC WhoAmI", "EXEC")]
    [InlineData("INSERT INTO account (name) SELECT * FROM WhoAmI()", "the function WhoAmI")]
    [InlineData("INSERT INTO account (name) SELECT * FROM OPENROWSET(BULK 'C:\\secret.txt', SINGLE_CLOB) AS f", "OPENROWSET")]
    [InlineData("DELETE FROM account OUTPUT deleted.name INTO contact WHERE name = 'x'", "OUTPUT INTO")]
    [InlineData("MERGE account USING contact ON 1 = 1 WHEN MATCHED THEN DELETE;", "MERGE")]
    [InlineData("TRUNCATE TABLE account", "TRUNCATE TABLE")]
    [InlineData("EXEC ('DELETE FROM account')", "EXEC")]
    [InlineData("EXECUTE AS USER = 'x'", "EXECUTE AS")]
    [InlineData("SELECT name INTO copy FROM account", "SELECT INTO")]
    [InlineData("BEGIN TRANSACTION", "BEGIN TRANSACTION")]
    public void What_stays_refused_when_changes_are_allowed(string sql, string statement)
    {
        var (problem, changes) = CheckWithChanges(sql);

        Assert.Equal((SqlProblemCode.NotAllowed, statement), (problem?.Code, problem?.Statement));
        Assert.Empty(changes);
    }

    [Fact]
    public void Nobody_is_told_to_allow_changes_for_a_script_that_cannot_run_anyway() =>
        Assert.Equal((SqlProblemCode.NotAllowed, "EXEC", 2), Check("DELETE FROM account WHERE name = 'x'\nEXEC WhoAmI") is { } problem ? (problem.Code, problem.Statement, problem.Line) : default);

    [Theory]
    [InlineData("SELECT 1\nIF 1 = 1\n  UPDATE account SET name = 'x'")]
    [InlineData("WHILE 1 = 1\nBEGIN\n  UPDATE account SET name = 'x' END")]
    [InlineData("BEGIN TRY SELECT 1 END TRY\nBEGIN CATCH\n  UPDATE account SET name = 'x' END CATCH")]
    [InlineData("SELECT 1\nGO\nUPDATE account SET name = 'x'\nDELETE FROM account")]
    public void A_nested_change_is_found_and_its_line_named(string sql) =>
        Assert.Equal("Line 3 uses UPDATE. Nothing was run.", Check(sql)?.Message);

    /// <summary>
    /// The engine looks for the target of a change in more places than SQL Server does, and takes a real table when
    /// it finds nothing else. Each of these names a temporary table somewhere, but could mean something else.
    /// </summary>
    public static TheoryData<string, string> Disguised => new()
    {
        // The alias belongs to a subquery.
        { "DELETE account FROM account CROSS JOIN (SELECT * FROM #t AS account) AS z", "DELETE" },
        { "UPDATE account SET name = 'x' FROM account CROSS JOIN (SELECT * FROM #t AS account) AS z", "UPDATE" },
        { "DELETE account FROM account WHERE EXISTS (SELECT 1 FROM #t AS account)", "DELETE" },
        { "DELETE account FROM account CROSS APPLY (SELECT 1 AS n FROM #t AS account) AS z", "DELETE" },
        { "DELETE account FROM account INNER JOIN contact AS c ON EXISTS (SELECT 1 FROM #t AS account)", "DELETE" },
        { "WITH z AS (SELECT n FROM #t AS account) DELETE account FROM account CROSS JOIN z", "DELETE" },
        // The name is also that of a table, an alias, a derived table or a WITH expression.
        { "DELETE account FROM #t AS account CROSS JOIN account", "DELETE" },
        { "DELETE account FROM #t AS account CROSS JOIN dbo.account AS b", "DELETE" },
        { "DELETE account FROM #t AS account WHERE EXISTS (SELECT 1 FROM account)", "DELETE" },
        { "DELETE a FROM #t AS a CROSS JOIN account AS A", "DELETE" },
        { "DELETE a FROM #t AS a CROSS JOIN (SELECT accountid FROM account) AS a", "DELETE" },
        { "DELETE a FROM #t AS a CROSS JOIN (VALUES (1)) AS a(n)", "DELETE" },
        { "WITH a AS (SELECT accountid FROM account) DELETE a FROM #t AS a", "DELETE" },
        { "WITH a AS (SELECT accountid FROM account) UPDATE a SET n = 1 FROM #t AS a", "UPDATE" },
        // Not a table the statement itself lists.
        { "DELETE a FROM (SELECT * FROM #t) AS a", "DELETE" },
        { "DELETE a FROM (SELECT * FROM account) AS a CROSS JOIN #t", "DELETE" },
        { "UPDATE dbo.a SET n = 1 FROM #t AS a", "UPDATE" },
        { "DELETE other.dbo.#t", "DELETE" },
        { "INSERT INTO a (n) SELECT n FROM #t AS a", "INSERT" },
        // Something else has the name of a temporary table.
        { "WITH [#t] AS (SELECT accountid, name FROM account) INSERT INTO #t (name) VALUES ('x')", "WITH for a name that starts with #" },
        { "WITH [#t] AS (SELECT accountid, name FROM account) UPDATE #t SET name = 'x'", "WITH for a name that starts with #" },
        { "WITH [#t] AS (SELECT accountid, name FROM account) DELETE FROM #t", "WITH for a name that starts with #" },
        { "DELETE #t FROM account AS [#t]", "an alias that starts with #" },
        { "UPDATE #t SET name = 'x' FROM account AS #t", "an alias that starts with #" },
        { "DELETE #t FROM (SELECT * FROM account) AS #t", "an alias that starts with #" },
        { "DELETE #t FROM contact AS c INNER JOIN account AS #t ON c.contactid = #t.primarycontactid", "an alias that starts with #" },
        // The rows of a temporary table go on to a real one, or come from a change to one.
        { "INSERT INTO #t (n) OUTPUT inserted.n INTO account VALUES (1)", "OUTPUT INTO" },
        { "UPDATE #t SET n = 1 OUTPUT inserted.n INTO account (name)", "OUTPUT INTO" },
        { "DELETE FROM #t OUTPUT deleted.n INTO account", "OUTPUT INTO" },
        { "INSERT INTO #t (n) SELECT n FROM (UPDATE account SET name = 'x' OUTPUT inserted.name AS n) AS z", "a change inside FROM" },
    };

    [Theory]
    [MemberData(nameof(Disguised))]
    public void A_change_that_only_looks_temporary_is_refused(string sql, string statement)
    {
        var problem = Check(sql);

        // As a temporary table. Some of them are plain changes to a real table, which is what they are reported as.
        Assert.Contains(problem?.Code, new[] { SqlProblemCode.NotAllowed, SqlProblemCode.ChangesOff });
        Assert.StartsWith(statement, problem?.Statement);
    }

    private static (SqlProblemDto? Problem, IReadOnlyList<SqlPlannedChange> Changes) CheckWithChanges(string sql) =>
        SqlThread.Run(() => (SqlStaticCheck.Check(sql, true, out var changes), changes)).GetAwaiter().GetResult();

    private static SqlProblemDto? Check(string sql) => SqlThread.Run(() => SqlStaticCheck.Check(sql)).GetAwaiter().GetResult();

    [Fact]
    public void Sql_that_cannot_be_read_names_the_line()
    {
        var problem = Check("SELECT 1\nSELEC name FROM account");

        Assert.Equal((SqlProblemCode.Sql, 2), (problem?.Code, problem?.Line));
    }
}
