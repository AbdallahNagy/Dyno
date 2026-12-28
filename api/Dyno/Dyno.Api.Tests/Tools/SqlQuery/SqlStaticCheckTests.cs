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
    [InlineData("DECLARE @t TABLE (n int); INSERT INTO @t (n) SELECT 1; SELECT * FROM @t")]
    [InlineData("SET NOCOUNT ON; SELECT 1")]
    [InlineData("SELECT 'DELETE FROM account' AS text -- UPDATE account")]
    public void Reads_and_temporary_tables_may_run(string sql) => Assert.Null(SqlStaticCheck.Check(sql));

    [Theory]
    [InlineData("UPDATE account SET name = 'x'", "UPDATE")]
    [InlineData("DELETE FROM account", "DELETE")]
    [InlineData("DELETE TOP (1) FROM account", "DELETE")]
    [InlineData("INSERT INTO account (name) VALUES ('x')", "INSERT")]
    [InlineData("UPDATE a SET name = 'x' FROM account AS a", "UPDATE")]
    [InlineData("UPDATE a SET name = 'x' FROM account AS a INNER JOIN #t AS b ON a.name = b.name", "UPDATE")]
    [InlineData("WITH t AS (SELECT * FROM account) UPDATE t SET name = 'x'", "UPDATE")]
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
        var problem = SqlStaticCheck.Check(sql);

        Assert.Equal((SqlProblemCode.NotAllowed, statement, 1), (problem?.Code, problem?.Statement, problem?.Line));
        Assert.Equal($"Line 1 uses {statement}. Nothing was run.", problem!.Message);
    }

    [Theory]
    [InlineData("SELECT 1\nIF 1 = 1\n  UPDATE account SET name = 'x'")]
    [InlineData("WHILE 1 = 1\nBEGIN\n  UPDATE account SET name = 'x' END")]
    [InlineData("BEGIN TRY SELECT 1 END TRY\nBEGIN CATCH\n  UPDATE account SET name = 'x' END CATCH")]
    [InlineData("SELECT 1\nGO\nUPDATE account SET name = 'x'\nDELETE FROM account")]
    public void A_nested_change_is_found_and_its_line_named(string sql) =>
        Assert.Equal("Line 3 uses UPDATE. Nothing was run.", SqlStaticCheck.Check(sql)?.Message);

    [Fact]
    public void Sql_that_cannot_be_read_names_the_line()
    {
        var problem = SqlStaticCheck.Check("SELECT 1\nSELEC name FROM account");

        Assert.Equal((SqlProblemCode.Sql, 2), (problem?.Code, problem?.Line));
    }
}
