using System.Diagnostics;
using System.Net;
using Dyno.Api.Services;
using Dyno.Api.Tests.Tools.SqlQuery.Support;
using Dyno.Api.Tools.SqlQuery;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;
using Xunit;

namespace Dyno.Api.Tests.Tools.SqlQuery;

public sealed class SqlQueryRunTests
{
    [Fact]
    public void Returns_columns_rows_and_the_table_an_id_belongs_to()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse { Accounts = 2 });

        var run = runner.Run("SELECT accountid, name, name, primarycontactid, versionnumber, createdon, statecode, 1.50 FROM account", set: 0);

        Assert.Equal((SqlRunStatus.Completed, null), (run.Status, run.Error));
        var set = Assert.Single(run.ResultSets);
        Assert.Equal(["accountid", "name", "name", "primarycontactid", "versionnumber", "createdon", "statecode", ""], set.Columns.Select(column => column.Name));
        Assert.False(set.Truncated);
        Assert.Equal([new SqlRecordCellDto(FakeSqlDataverse.AccountId(0).ToString(), "account"), "Account 0", "Account 0", null], run.Page!.Rows[0][..4]);
        Assert.Equal([new SqlRecordCellDto(FakeSqlDataverse.AccountId(1).ToString(), "contact"), "9007199254740993", "2026-01-02 03:04:05", "0", "1.50"], run.Page.Rows[1][3..]);
        Assert.Equal(["2 rows"], run.Messages.Select(message => message.Text));
    }

    [Fact]
    public void Several_statements_give_several_result_sets_and_messages_in_order()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse());

        var run = runner.Run("PRINT 'first'; SELECT 1 AS a; SELECT name AS b FROM account; PRINT 'last'");

        Assert.Equal(["a", "b"], run.ResultSets.Select(set => Assert.Single(set.Columns).Name));
        Assert.Equal(["first", "1 row", "25 rows", "last"], run.Messages.Select(message => message.Text));
    }

    [Fact]
    public void A_script_without_a_query_has_no_result_set()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse());

        var run = runner.Run("PRINT 'only this'");

        Assert.Equal(SqlRunStatus.Completed, run.Status);
        Assert.Empty(run.ResultSets);
        Assert.Equal("only this", Assert.Single(run.Messages).Text);
    }

    [Fact]
    public void The_row_limit_of_the_last_result_stops_reading_too()
    {
        var fake = new FakeSqlDataverse { Accounts = 25_000 };
        using var runner = new SqlRunner(fake);

        var run = runner.Run("SELECT name FROM account", 1_000);

        Assert.Equal((SqlRunStatus.Completed, true), (run.Status, Assert.Single(run.ResultSets).Truncated));
        Assert.Single(fake.QueriesOf("account"));
    }

    [Fact]
    public void The_row_limit_stops_reading_that_result_and_later_statements_still_run()
    {
        var fake = new FakeSqlDataverse { Accounts = 25_000 };
        using var runner = new SqlRunner(fake);

        var run = runner.Run("SELECT name FROM account; SELECT 'done' AS n", 1_000);

        Assert.Equal(SqlRunStatus.Completed, run.Status);
        Assert.Equal([(1_000, true), (1, false)], run.ResultSets.Select(set => (set.RowCount, set.Truncated)));
        Assert.Contains(run.Messages, message => message.Text == "Stopped at 1,000 rows.");
        Assert.Single(fake.QueriesOf("account"));
    }

    [Fact]
    public void A_result_of_exactly_the_row_limit_is_complete()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse { Accounts = 25 });

        Assert.Equal((25, false), runner.Run("SELECT name FROM account", 25).ResultSets.Select(set => (set.RowCount, set.Truncated)).Single());
        Assert.Equal((24, true), runner.Run("SELECT name FROM account", 24).ResultSets.Select(set => (set.RowCount, set.Truncated)).Single());
    }

    [Fact]
    public void Temporary_tables_work_without_a_write()
    {
        var fake = new FakeSqlDataverse();
        using var runner = new SqlRunner(fake);

        var run = runner.Run("CREATE TABLE #t (name nvarchar(100)); INSERT INTO #t (name) SELECT name FROM account; UPDATE #t SET name = 'x'; SELECT COUNT(*) AS n FROM #t WHERE name = 'x'", set: 0);

        Assert.Null(run.Error);
        Assert.Equal("25", Assert.Single(run.Page!.Rows)[0]);
        Assert.DoesNotContain(fake.Sent, request => SqlMessagePolicy.Refuse(request) is not null);
    }

    [Theory]
    [InlineData("SELECT 1\nSELECT 1 / 0", 2)]
    [InlineData("SELECT 1\n\nSELECT nope FROM account", 3)]
    [InlineData("\n\n\nSELECT name FROM nope", 4)]
    public void An_error_names_its_line(string sql, int line)
    {
        using var runner = new SqlRunner(new FakeSqlDataverse());

        var run = runner.Run(sql);

        Assert.Equal((SqlRunStatus.Failed, SqlProblemCode.Sql, line), (run.Status, run.Error?.Code, run.Error?.Line));
        Assert.Equal((SqlMessageKind.Error, line), (run.Messages[^1].Kind, run.Messages[^1].Line));
    }

    [Fact]
    public void An_error_keeps_the_result_sets_before_it()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse());

        var run = runner.Run("SELECT 1 AS a; SELECT 1 / 0 AS b");

        Assert.Equal(SqlRunStatus.Failed, run.Status);
        Assert.Equal("a", Assert.Single(run.ResultSets).Columns[0].Name);
    }

    [Fact]
    public void A_missing_privilege_shows_what_dataverse_said()
    {
        var fake = new FakeSqlDataverse
        {
            BeforeAnswer = request =>
            {
                if (request is RetrieveMultipleRequest { Query: FetchExpression }) throw FakeSqlDataverse.Fault(unchecked((int)0x80040220), "Principal user is missing prvReadAccount privilege");
            },
        };
        using var runner = new SqlRunner(fake);

        var run = runner.Run("SELECT name FROM account");

        Assert.Equal(SqlProblemCode.Sql, run.Error?.Code);
        Assert.Contains("missing prvReadAccount", run.Error!.Message);
    }

    // SQL can catch the error Dyno raises. The run must end anyway, with Dyno's reason.
    [Theory]
    [InlineData("SELECT COUNT(*) FROM account a CROSS JOIN account b")]
    [InlineData("BEGIN TRY SELECT name FROM account ORDER BY statecode END TRY BEGIN CATCH SELECT 1 AS caught END CATCH; SELECT name FROM account")]
    public void Reading_too_many_records_ends_the_run_and_shows_no_partial_rows(string sql)
    {
        var fake = new FakeSqlDataverse { Accounts = 25_000 };
        using var runner = new SqlRunner(fake, new SqlQueryLimits { RecordsRead = 12_000 });

        var run = runner.Run(sql);

        Assert.Equal((SqlRunStatus.Failed, SqlProblemCode.Limit), (run.Status, run.Error?.Code));
        Assert.StartsWith("This query reads too many records. Dyno stopped it, because joins and totals would be wrong.", run.Error!.Message);
        Assert.Empty(run.ResultSets);
        Assert.Equal(3, fake.QueriesOf("account").Count);
    }

    [Fact]
    public void Requests_and_time_are_limited_too()
    {
        using var requests = new SqlRunner(new FakeSqlDataverse { Accounts = 25_000 }, new SqlQueryLimits { Requests = 4 });
        Assert.StartsWith("This query needs more than 4 requests", requests.Run("SELECT name FROM account ORDER BY statecode").Error?.Message);

        using var time = new SqlRunner(new FakeSqlDataverse(), new SqlQueryLimits { RunTime = TimeSpan.FromMilliseconds(200) });
        var run = time.Run("WHILE 1 = 1 BEGIN DECLARE @n int; SET @n = 1; END");
        Assert.Equal(SqlProblemCode.Limit, run.Error?.Code);
        Assert.Contains("Dyno stopped it", run.Error!.Message);
    }

    [Fact]
    public void A_loop_cannot_fill_memory_with_result_sets_or_messages()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse(), new SqlQueryLimits { ResultSets = 5, Messages = 8, KeptCharacters = 1_000 });

        var sets = runner.Run("WHILE 1 = 1 SELECT 1 AS n");
        Assert.Equal((5, SqlProblemCode.Limit), (sets.ResultSets.Count, sets.Error?.Code));

        var messages = runner.Run("DECLARE @n int = 0; WHILE @n < 50 BEGIN PRINT @n; SET @n += 1; END");
        Assert.Equal((SqlRunStatus.Completed, 9), (messages.Status, messages.Messages.Count));
        Assert.Equal("Later messages are not shown.", messages.Messages[^1].Text);

        var large = runner.Run($"SELECT '{new string('x', 2_000)}' AS n");
        Assert.Equal(("The results are too large to keep. Dyno stopped the query. Select fewer columns or rows.", 0), (large.Error?.Message, large.ResultSets.Count));
    }

    [Fact]
    public void A_cancelled_total_is_dropped_and_earlier_results_stay()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse { Accounts = 5_000 });
        var run = runner.Runs.Start(runner.Connection, "SELECT 'kept' AS n; SELECT COUNT(*) AS n FROM account a CROSS JOIN account b CROSS JOIN account c", null);
        Assert.True(SpinWait.SpinUntil(() => run.ToDto().ResultSets.Count == 1, TimeSpan.FromSeconds(20)));
        Thread.Sleep(300);

        run.Cancel();

        var ended = SqlRunner.Finish(run).ToDto(set: 0);
        Assert.Equal((SqlRunStatus.Cancelled, null), (ended.Status, ended.Error));
        Assert.Equal("kept", Assert.Single(Assert.Single(ended.Page!.Rows)));
        Assert.Single(ended.ResultSets);
    }

    [Fact]
    public void Cancel_does_not_wait_for_the_request_in_flight_and_keeps_its_client_until_it_ends()
    {
        using var answer = new ManualResetEventSlim();
        using var asked = new ManualResetEventSlim();
        var fake = new FakeSqlDataverse();
        fake.BeforeAnswer = request =>
        {
            if (request is not RetrieveMultipleRequest { Query: FetchExpression }) return;
            asked.Set();
            answer.Wait();
        };
        using var runner = new SqlRunner(fake);
        var run = runner.Runs.Start(runner.Connection, "SELECT name FROM account", null);
        Assert.True(asked.Wait(TimeSpan.FromSeconds(20)));

        run.Cancel();

        Assert.Equal(SqlRunStatus.Cancelled, SqlRunner.Finish(run).ToDto().Status);
        Assert.Equal(0, fake.Closed);
        answer.Set();
        Assert.True(SpinWait.SpinUntil(() => fake.Closed == 1, TimeSpan.FromSeconds(20)));
    }

    [Fact]
    public void Cancel_ends_a_loop_that_sends_nothing()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse());
        var run = runner.Runs.Start(runner.Connection, "DECLARE @n bigint = 0; WHILE 1 = 1 BEGIN TRY SET @n += 1 END TRY BEGIN CATCH SET @n = 0 END CATCH", null);
        Thread.Sleep(200);

        run.Cancel();

        Assert.Equal(SqlRunStatus.Cancelled, SqlRunner.Finish(run).ToDto().Status);
    }

    [Fact]
    public void Throttling_is_waited_out_and_shown_as_progress()
    {
        var refusals = 1;
        var fake = new FakeSqlDataverse();
        fake.BeforeAnswer = request =>
        {
            if (request is RetrieveMultipleRequest { Query: FetchExpression } && Interlocked.Decrement(ref refusals) >= 0) throw FakeSqlDataverse.Throttled(TimeSpan.FromSeconds(1));
        };
        using var runner = new SqlRunner(fake);
        var watch = Stopwatch.StartNew();
        var run = runner.Runs.Start(runner.Connection, "SELECT name FROM account", null);

        Assert.True(SpinWait.SpinUntil(() => run.ToDto().Progress?.WaitSeconds == 1, TimeSpan.FromSeconds(20)));

        Assert.Equal(SqlRunStatus.Completed, SqlRunner.Finish(run).ToDto().Status);
        Assert.True(watch.Elapsed >= TimeSpan.FromSeconds(1));
        Assert.Equal(25, run.ToDto().ResultSets[0].RowCount);
    }

    [Fact]
    public void Throttling_that_does_not_end_stops_the_run_after_a_few_tries()
    {
        var fake = new FakeSqlDataverse
        {
            BeforeAnswer = request =>
            {
                if (request is RetrieveMultipleRequest { Query: FetchExpression }) throw FakeSqlDataverse.Throttled(TimeSpan.Zero);
            },
        };
        using var runner = new SqlRunner(fake, new SqlQueryLimits { ThrottleRetries = 3 });

        var run = runner.Run("SELECT name FROM account");

        Assert.Equal(SqlProblemCode.Limit, run.Error?.Code);
        Assert.Equal(4, fake.Queries.Count);
    }

    [Fact]
    public void A_lost_connection_is_reported_as_such_and_trying_again_works()
    {
        var down = true;
        var fake = new FakeSqlDataverse();
        fake.BeforeAnswer = request =>
        {
            if (down && request is RetrieveEntityRequest) throw new HttpRequestException("The remote name could not be resolved");
        };
        using var runner = new SqlRunner(fake);

        var failed = runner.Run("SELECT name FROM account");
        Assert.Equal(SqlProblemCode.Connection, failed.Error?.Code);
        Assert.Contains("remote name could not be resolved", failed.Error!.Message);

        down = false;
        Assert.Equal(SqlRunStatus.Completed, runner.Run("SELECT name FROM account").Status);
    }

    [Fact]
    public void An_expired_token_is_renewed_once_by_the_next_poll()
    {
        var fake = new FakeSqlDataverse();
        using var runner = new SqlRunner(fake) { Connection = Online("ann", 1) };
        fake.BeforeAnswer = request =>
        {
            if (request is RetrieveMultipleRequest { Query: FetchExpression } && runner.Factory.CurrentToken() == SqlRunner.Token("ann", 1))
                throw new HttpRequestException("Unauthorized", null, HttpStatusCode.Unauthorized);
        };
        var run = runner.Runs.Start(runner.Connection, "SELECT name FROM account", null);
        Assert.True(SpinWait.SpinUntil(() => fake.Queries.Count == 1, TimeSpan.FromSeconds(20)));

        Assert.NotNull(runner.Runs.Get(run.Id, Online("ann", 2)));

        Assert.Equal(SqlRunStatus.Completed, SqlRunner.Finish(run).ToDto().Status);
        // An older token that arrives late does not replace it.
        runner.Runs.Get(run.Id, Online("ann", 1));
        Assert.Equal(SqlRunner.Token("ann", 2), runner.Factory.CurrentToken());
    }

    [Fact]
    public void A_refused_sign_in_is_not_reported_as_an_sql_error()
    {
        var fake = new FakeSqlDataverse { BeforeAnswer = request => { if (request is RetrieveMultipleRequest { Query: FetchExpression }) throw new HttpRequestException("no", null, HttpStatusCode.Unauthorized); } };
        using var runner = new SqlRunner(fake, new SqlQueryLimits { TokenWait = TimeSpan.FromMilliseconds(50) });

        var run = runner.Run("SELECT name FROM account");

        Assert.Equal((SqlProblemCode.Connection, "Dataverse did not accept the sign-in. Sign in to this connection again, then try again."), (run.Error?.Code, run.Error?.Message));
    }

    [Fact]
    public void Pages_without_a_cookie_give_one_warning()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse { Accounts = 12_000, SendsPagingCookies = false });

        var run = runner.Run("SELECT name FROM account", 10_000);

        Assert.Single(run.Messages, message => message.Kind == SqlMessageKind.Warning && message.Text.Contains("may be incomplete"));
    }

    [Fact]
    public void A_run_is_visible_only_to_its_environment_and_user()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse()) { Connection = Online("ann", 1) };
        var run = SqlRunner.Finish(runner.Runs.Start(runner.Connection, "SELECT 1 AS n", null));

        Assert.NotNull(runner.Runs.Get(run.Id, Online("ann", 5)));
        Assert.Null(runner.Runs.Get(run.Id, Online("bob", 5)));
        Assert.Null(runner.Runs.Get(run.Id, new OnlineConnectionContext("https://other.crm.dynamics.com", SqlRunner.Token("ann", 1))));

        runner.Runs.Remove(run.Id, Online("bob", 5));
        Assert.NotNull(runner.Runs.Get(run.Id, Online("ann", 5)));
        runner.Runs.Remove(run.Id, Online("ann", 5));
        Assert.Null(runner.Runs.Get(run.Id, Online("ann", 5)));
    }

    [Fact]
    public void Table_definitions_are_remembered_per_user_until_refreshed()
    {
        var fake = new FakeSqlDataverse();
        using var runner = new SqlRunner(fake) { Connection = Online("ann", 1) };

        runner.Run("SELECT name FROM account");
        runner.Run("SELECT name FROM account");
        Assert.Equal(1, Reads());

        runner.Connection = Online("bob", 1);
        runner.Run("SELECT name FROM account");
        Assert.Equal(2, Reads());

        runner.Environments.Forget(runner.Connection);
        runner.Run("SELECT name FROM account");
        Assert.Equal(3, Reads());

        int Reads() => fake.Sent.OfType<RetrieveEntityRequest>().Count(request => request.LogicalName == "account");
    }

    [Fact]
    public void Old_results_are_dropped_when_there_are_many()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse());
        var first = SqlRunner.Finish(runner.Runs.Start(runner.Connection, "PRINT 'x'", null));
        for (var i = 0; i < SqlQueryRuns.MostRuns; i++) SqlRunner.Finish(runner.Runs.Start(runner.Connection, "PRINT 'x'", null));

        runner.Runs.DropUnused();

        Assert.Null(runner.Runs.Get(first.Id, runner.Connection));
    }

    private static OnlineConnectionContext Online(string user, int expires) => new(SqlRunner.Url, SqlRunner.Token(user, expires));
}
