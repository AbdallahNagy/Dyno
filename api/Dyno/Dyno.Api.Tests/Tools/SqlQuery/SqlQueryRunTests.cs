using System.Diagnostics;
using System.Net;
using System.Text.RegularExpressions;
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

    [Theory]
    [InlineData(null, 1_000)]
    [InlineData(0, 1)]
    [InlineData(37, 37)]
    [InlineData(5_000_000, 100_000)]
    public void Any_row_limit_works_up_to_the_highest(int? asked, int rows)
    {
        using var runner = new SqlRunner(new FakeSqlDataverse { Accounts = 112_000 });

        var run = runner.Run("SELECT name FROM account", asked, set: 0);

        Assert.Null(run.Error);
        Assert.Equal((rows, true), (Assert.Single(run.ResultSets).RowCount, run.ResultSets[0].Truncated));
        Assert.Equal(rows, run.Page!.Rows.Count);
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
    [InlineData("SELECT name\nFROM account\nWHERE nope = 1", 3)]
    [InlineData("SELECT 1\nSELECT a.name\nFROM account a\nINNER JOIN nope n ON n.id = a.accountid", 4)]
    [InlineData("SELECT name\nFROM account\nWHERE accountid IN (\n  SELECT nope FROM account)", 4)]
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
        using var runner = new SqlRunner(new FakeSqlDataverse(), new SqlQueryLimits { ResultSets = 5, Messages = 8, KeptBytes = 3_000 });

        var sets = runner.Run("WHILE 1 = 1 SELECT 1 AS n");
        Assert.Equal((5, SqlProblemCode.Limit), (sets.ResultSets.Count, sets.Error?.Code));
        Assert.StartsWith("This query returned more than 5 result sets.", sets.Error?.Message);
        // The limit itself is still allowed.
        var most = runner.Run(string.Concat(Enumerable.Repeat("SELECT 1 AS n; ", 5)));
        Assert.Equal((5, SqlRunStatus.Completed), (most.ResultSets.Count, most.Status));

        var messages = runner.Run("DECLARE @n int = 0; WHILE @n < 50 BEGIN PRINT @n; SET @n += 1; END");
        Assert.Equal((SqlRunStatus.Completed, 9), (messages.Status, messages.Messages.Count));
        Assert.Equal("Later messages are not shown.", messages.Messages[^1].Text);

        var large = runner.Run($"SELECT '{new string('x', 2_000)}' AS n");
        Assert.Equal(("The results are too large to keep. Dyno stopped the query. Select fewer columns or rows.", 0), (large.Error?.Message, large.ResultSets.Count));
    }

    [Fact]
    public void Long_messages_are_cut_and_all_of_them_together_are_limited()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse());
        var text = new string('x', 100_000);

        var one = runner.Run($"PRINT '{text}'; PRINT 'after'");
        Assert.Equal([$"{text[..10_000]}… (cut at 10,000 characters)", "after"], one.Messages.Select(message => message.Text));

        var run = runner.Runs.Start(runner.Connection, $"DECLARE @n int = 0; WHILE @n < 500 BEGIN PRINT '{text}'; SET @n += 1; END", null);
        var many = SqlRunner.Finish(run).ToDto();
        Assert.Equal((SqlRunStatus.Completed, "Later messages are not shown."), (many.Status, many.Messages[^1].Text));
        Assert.InRange(many.Messages.Sum(message => message.Text.Length), 900_000, 1_010_000);
        Assert.InRange(run.KeptBytes, 1_800_000, 2_000_000);

        var error = runner.Run($"THROW 50000, '{text}', 1").Error;
        Assert.InRange(error!.Message.Length, 1, 10_100);
    }

    [Fact]
    public void Finished_results_share_a_limit_and_the_ones_not_read_for_longest_go_first()
    {
        // One result takes about 20 KB.
        using var runner = new SqlRunner(new FakeSqlDataverse(), new SqlQueryLimits { FinishedBytes = 50_000 });
        var sql = $"SELECT '{new string('x', 10_000)}' AS n";
        var first = Start();
        var second = Start();
        // The user looks at the first one again.
        Assert.NotNull(runner.Runs.Get(first.Id, runner.Connection));

        var third = Start();

        Assert.Null(runner.Runs.Get(second.Id, runner.Connection));
        Assert.NotNull(runner.Runs.Get(first.Id, runner.Connection));
        Assert.Single(runner.Runs.Get(third.Id, runner.Connection)!.ToDto(set: 0).Page!.Rows);

        SqlQueryRun Start()
        {
            var run = SqlRunner.Finish(runner.Runs.Start(runner.Connection, sql, null));
            Assert.InRange(run.KeptBytes, 20_000, 21_000);
            // The clock must move on between them.
            Thread.Sleep(30);
            return run;
        }
    }

    [Fact]
    public void One_result_over_the_shared_limit_is_kept_until_the_next_one()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse(), new SqlQueryLimits { FinishedBytes = 1_000 });

        var run = SqlRunner.Finish(runner.Runs.Start(runner.Connection, $"SELECT '{new string('x', 10_000)}' AS n", null));
        runner.Runs.DropUnused();

        Assert.NotNull(runner.Runs.Get(run.Id, runner.Connection));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void A_pattern_that_takes_for_ever_ends_on_cancel_and_at_the_time_limit(bool cancel)
    {
        var fake = new FakeSqlDataverse();
        using var runner = new SqlRunner(fake, new SqlQueryLimits { RunTime = cancel ? TimeSpan.FromMinutes(5) : TimeSpan.FromSeconds(1), StopWait = TimeSpan.FromMilliseconds(200) });
        var clock = Stopwatch.StartNew();
        // Comparing takes minutes here, because .NET had used regular expressions before a test could set their limit.
        var run = runner.Runs.Start(runner.Connection, $"SELECT 1 AS n WHERE '{new string('a', 300)}' LIKE '%a%a%a%a%a%b'", null);
        if (cancel)
        {
            Thread.Sleep(1_000);
            run.Cancel();
        }

        var ended = SqlRunner.Finish(run).ToDto();

        Assert.Equal((cancel ? SqlRunStatus.Cancelled : SqlRunStatus.Failed, cancel ? null : SqlProblemCode.Limit), (ended.Status, ended.Error?.Code));
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(10), $"It took {clock.Elapsed}.");
        // The next query is not affected.
        Assert.Equal(SqlRunStatus.Completed, runner.Run("SELECT 'a%' AS n WHERE 'abc' LIKE 'a%c'").Status);
    }

    [Fact]
    public void A_pattern_over_the_regular_expression_limit_is_explained()
    {
        // The engine wraps what a comparison throws.
        var problem = SqlEngine.ToProblem(new InvalidOperationException("The Regex engine has timed out.", new RegexMatchTimeoutException()));

        Assert.Equal((SqlProblemCode.Limit, "A LIKE pattern took too long to compare. Dyno stopped the query. Use fewer % signs, or compare shorter text."), (problem.Code, problem.Message));
    }

    /// <summary>Planning cannot be cancelled in the engine. This takes minutes to plan and sends nothing meanwhile.</summary>
    [Fact]
    public void Cancel_ends_planning()
    {
        var fake = new FakeSqlDataverse();
        using var runner = new SqlRunner(fake, new SqlQueryLimits { StopWait = TimeSpan.FromMinutes(1) });
        var exists = string.Join(" AND ", Enumerable.Range(0, 30).Select(i => $"EXISTS (SELECT 1 FROM contact c{i} WHERE c{i}.contactid = account.primarycontactid)"));
        var run = runner.Runs.Start(runner.Connection, $"SELECT name FROM account WHERE {exists}", null);
        Thread.Sleep(1_500);
        Assert.False(run.IsFinished);

        run.Cancel();

        Assert.Equal(SqlRunStatus.Cancelled, SqlRunner.Finish(run).ToDto().Status);
        // The thread has ended too, and the tables it knew are still known.
        Assert.True(SpinWait.SpinUntil(() => fake.Closed == 1, TimeSpan.FromSeconds(10)));
        var reads = fake.Sent.OfType<RetrieveEntityRequest>().Count();
        Assert.Equal(SqlRunStatus.Completed, runner.Run("SELECT name FROM account").Status);
        Assert.Equal(reads, fake.Sent.OfType<RetrieveEntityRequest>().Count());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Cancel_and_the_time_limit_hold_while_the_connection_opens(bool cancel)
    {
        using var open = new ManualResetEventSlim();
        var fake = new FakeSqlDataverse();
        using var runner = new SqlRunner(fake, new SqlQueryLimits { RunTime = cancel ? TimeSpan.FromMinutes(5) : TimeSpan.FromMilliseconds(300), StopWait = TimeSpan.FromMinutes(1) });
        runner.Factory.BeforeCreate = open.Wait;
        // The first run waits for the shared client, the second for its own.
        for (var clients = 0; clients < 2; clients++)
        {
            var run = runner.Runs.Start(runner.Connection, "SELECT name FROM account", null);
            if (cancel)
            {
                Thread.Sleep(200);
                run.Cancel();
            }

            var ended = SqlRunner.Finish(run).ToDto();
            Assert.Equal((cancel ? SqlRunStatus.Cancelled : SqlRunStatus.Failed, cancel ? null : SqlProblemCode.Limit), (ended.Status, ended.Error?.Code));
            open.Set();
            Assert.True(SpinWait.SpinUntil(() => runner.Factory.Created == clients + 1, TimeSpan.FromSeconds(10)));
            open.Reset();
        }

        // The shared client serves later runs. The other one came too late and is closed.
        Assert.True(SpinWait.SpinUntil(() => fake.Closed == 1, TimeSpan.FromSeconds(10)));
        open.Set();
        Assert.Equal(cancel ? SqlRunStatus.Completed : null, cancel ? runner.Run("SELECT name FROM account").Status : null);
        Assert.Equal(cancel ? 3 : 2, runner.Factory.Created);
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
    public void Signing_in_again_replaces_a_token_even_when_the_new_one_expires_earlier()
    {
        var token = new SqlAccessToken();
        token.Update(Issued(100, 5_400));
        token.Update(Issued(200, 3_900));
        Assert.Equal(Issued(200, 3_900).AccessToken, token.Current);

        // One that was issued earlier and arrives late does not.
        token.Update(Issued(100, 5_400));
        Assert.Equal(Issued(200, 3_900).AccessToken, token.Current);

        // Unless Dataverse refused the newer one. Then anything else is better, and it does not come back.
        token.Reject(Issued(200, 3_900).AccessToken);
        Assert.Equal(Issued(200, 3_900).AccessToken, token.Current);
        token.Update(Issued(100, 5_400));
        Assert.Equal(Issued(100, 5_400).AccessToken, token.Current);
        token.Update(Issued(200, 3_900));
        Assert.Equal(Issued(100, 5_400).AccessToken, token.Current);

        static OnlineConnectionContext Issued(int issued, int expires) => new(SqlRunner.Url, SqlRunner.Token("ann", expires, issued));
    }

    [Fact]
    public void A_token_that_dataverse_refused_is_replaced_by_the_next_one_whatever_it_says()
    {
        var fake = new FakeSqlDataverse();
        using var runner = new SqlRunner(fake) { Connection = Online("ann", 5_400) };
        fake.BeforeAnswer = request =>
        {
            if (request is RetrieveMultipleRequest { Query: FetchExpression } && runner.Factory.CurrentToken() == SqlRunner.Token("ann", 5_400))
                throw new HttpRequestException("Unauthorized", null, HttpStatusCode.Unauthorized);
        };
        var run = runner.Runs.Start(runner.Connection, "SELECT name FROM account", null);
        Assert.True(SpinWait.SpinUntil(() => fake.Queries.Count == 1, TimeSpan.FromSeconds(20)));

        // Without an issue time, only the refusal tells that the earlier one is no use.
        Assert.True(SpinWait.SpinUntil(() =>
        {
            runner.Runs.Get(run.Id, Online("ann", 3_900));
            return run.IsFinished;
        }, TimeSpan.FromSeconds(20)));

        Assert.Equal(SqlRunStatus.Completed, run.ToDto().Status);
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
    public void Refresh_closes_the_client_once_nothing_uses_it()
    {
        var fake = new FakeSqlDataverse();
        using var runner = new SqlRunner(fake);
        for (var i = 0; i < 5; i++)
        {
            runner.Run("SELECT name FROM account");
            runner.Environments.Forget(runner.Connection);
        }
        Assert.True(SpinWait.SpinUntil(() => fake.Closed == 10, TimeSpan.FromSeconds(10)), $"{runner.Factory.Created} opened, {fake.Closed} closed.");

        // A run that is still going keeps it.
        using var answer = new ManualResetEventSlim();
        fake.BeforeAnswer = request =>
        {
            if (request is RetrieveMultipleRequest { Query: FetchExpression }) answer.Wait();
        };
        var before = fake.Queries.Count;
        var run = runner.Runs.Start(runner.Connection, "SELECT name FROM account; SELECT fullname FROM contact", null);
        Assert.True(SpinWait.SpinUntil(() => fake.Queries.Count > before, TimeSpan.FromSeconds(20)));
        runner.Environments.Forget(runner.Connection);
        Thread.Sleep(100);
        Assert.Equal(10, fake.Closed);

        answer.Set();
        Assert.Equal(SqlRunStatus.Completed, SqlRunner.Finish(run).ToDto().Status);
        Assert.True(SpinWait.SpinUntil(() => fake.Closed == 12, TimeSpan.FromSeconds(10)));
    }

    [Fact]
    public void A_lost_connection_closes_the_client_when_the_next_run_connects_again()
    {
        var fake = new FakeSqlDataverse { BeforeAnswer = request => { if (request is RetrieveEntityRequest) throw new HttpRequestException("offline"); } };
        using var runner = new SqlRunner(fake);
        Assert.Equal(SqlProblemCode.Connection, runner.Run("SELECT name FROM account").Error?.Code);

        fake.BeforeAnswer = null;
        Assert.Equal(SqlRunStatus.Completed, runner.Run("SELECT name FROM account").Status);

        Assert.True(SpinWait.SpinUntil(() => fake.Closed == 3, TimeSpan.FromSeconds(10)));
        Assert.Equal(4, runner.Factory.Created);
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
