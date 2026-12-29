using Dyno.Api.Services;
using Dyno.Api.Tests.Tools.SqlQuery.Support;
using Dyno.Api.Tools.SqlQuery;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;
using Xunit;

namespace Dyno.Api.Tests.Tools.SqlQuery;

/// <summary>Runs that change data: the question, the rows that may be sent after it, and what is said about them.</summary>
public sealed class SqlChangeTests
{
    private const string UpdateAll = "UPDATE account SET name = 'x' WHERE name <> 'x'";

    private static readonly SqlQueryLimits Limits = new() { TokenWait = TimeSpan.FromSeconds(5), WriteWait = TimeSpan.FromSeconds(5) };

    [Theory]
    [InlineData(UpdateAll, "UPDATE", 5, "Updated 5 rows in Account (account).")]
    [InlineData("DELETE FROM account WHERE name = 'x'", "DELETE", 5, "Deleted 5 rows from Account (account).")]
    [InlineData("INSERT INTO account (name) VALUES ('a'), ('b')", "INSERT", 2, "Inserted 2 rows into Account (account).")]
    [InlineData("INSERT INTO account (name) SELECT name FROM account", "INSERT", 5, "Inserted 5 rows into Account (account).")]
    public void Nothing_is_sent_before_the_user_allows_the_exact_change(string sql, string operation, int rows, string message)
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        using var runner = new SqlRunner(fake, Limits);
        var run = runner.StartChanging(sql);

        var question = SqlRunner.Question(run);
        Assert.Equal((operation, "account", "Account", rows, 1, SqlRunner.Url), (question.Operation, question.Table, question.DisplayName, question.Rows, question.Line, question.EnvironmentUrl));
        Assert.Equal(SqlRunStatus.Running, run.ToDto().Status);
        Assert.Empty(run.ToDto().Changes);
        Assert.Empty(fake.Changes);

        Assert.True(run.Guard.Changes!.Answer(question.Id, true));
        var result = SqlRunner.Finish(run).ToDto();

        Assert.Equal(SqlRunStatus.Completed, result.Status);
        Assert.Null(result.Confirmation);
        Assert.Equal(new SqlChangeDto(operation, "account", "Account", rows, rows, 0, 0, true), Assert.Single(result.Changes));
        Assert.Equal([message], result.Messages.Select(entry => entry.Text));
        Assert.Equal(rows, fake.Changes.Count);
        // One plain request for each row, and nothing that skips plug-ins.
        Assert.All(fake.Changes, request => Assert.Equal(["Target"], request.Parameters.Keys));
        Assert.All(fake.Changes, request => Assert.Equal(operation, request.RequestName.ToUpperInvariant().Replace("CREATE", "INSERT")));
    }

    [Fact]
    public void Refusing_changes_nothing_and_ends_the_whole_script()
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        using var runner = new SqlRunner(fake, Limits);
        var run = runner.StartChanging($"BEGIN TRY {UpdateAll} END TRY BEGIN CATCH DELETE FROM account WHERE name = 'x' END CATCH; SELECT name FROM account");

        Assert.True(run.Guard.Changes!.Answer(SqlRunner.Question(run).Id, false));
        var result = SqlRunner.Finish(run).ToDto();

        Assert.Equal(SqlRunStatus.Cancelled, result.Status);
        Assert.Null(result.Error);
        Assert.Contains("You did not allow UPDATE on Account (account).", Assert.Single(result.Messages).Text);
        Assert.Empty(result.Changes);
        Assert.Empty(result.ResultSets);
        Assert.Empty(fake.Changes);
    }

    [Fact]
    public void One_answer_is_for_every_statement_of_the_run()
    {
        var fake = new FakeSqlDataverse { Accounts = 2 };
        using var runner = new SqlRunner(fake, Limits);
        var run = runner.StartChanging($"{UpdateAll}\nDELETE FROM account WHERE name = 'x'\n{UpdateAll}\nDELETE FROM Account WHERE name = 'x'");

        var question = SqlRunner.Question(run);
        Assert.Equal(("UPDATE", 2, false), (question.Operation, question.Rows, question.CanRepeat));
        Assert.Equal([new SqlOtherChangeDto("UPDATE", "account", 1), new SqlOtherChangeDto("DELETE", "account", 2)], question.Others);
        Assert.False(run.Guard.Changes!.Answer(Guid.NewGuid(), true));
        Assert.Empty(fake.Changes);

        Assert.True(run.Guard.Changes.Answer(question.Id, true));
        // Would time out if anything else were asked.
        var result = SqlRunner.Finish(run).ToDto();

        Assert.Equal(SqlRunStatus.Completed, result.Status);
        Assert.Equal(
            [new SqlChangeDto("UPDATE", "account", "Account", 4, 4, 0, 0, true), new SqlChangeDto("DELETE", "account", "Account", 4, 4, 0, 0, true)],
            result.Changes);
        Assert.Equal(4, result.Messages.Count);
        Assert.Equal(8, fake.Changes.Count);
    }

    [Fact]
    public void A_loop_asks_once_and_the_next_run_asks_again()
    {
        var fake = new FakeSqlDataverse { Accounts = 1 };
        using var runner = new SqlRunner(fake, Limits);
        const string loop = "DECLARE @i int = 0; WHILE @i < 5 BEGIN INSERT INTO account (name) VALUES ('a'); SET @i = @i + 1; END";

        var run = runner.StartChanging(loop);
        var question = SqlRunner.Question(run);
        Assert.True(question.CanRepeat);
        Assert.Empty(question.Others);
        run.Guard.Changes!.Answer(question.Id, true);
        Assert.Equal((5, 5), (SqlRunner.Finish(run).ToDto().Changes[0].Changed, fake.Changes.Count));

        var next = runner.StartChanging(loop);
        SqlRunner.Question(next);
        next.Cancel();
        SqlRunner.Finish(next);
        Assert.Equal(5, fake.Changes.Count);
    }

    [Fact]
    public void A_later_statement_that_fails_is_told_apart_from_the_ones_before()
    {
        var fake = new FakeSqlDataverse { Accounts = 3 };
        FailUpdate(fake, 5, FakeSqlDataverse.Fault(-2147220891, "A plug-in said no."));
        using var runner = new SqlRunner(fake, Limits);

        var result = runner.Change($"{UpdateAll}; {UpdateAll}; DELETE FROM account WHERE name = 'x'");

        Assert.Equal(SqlRunStatus.Failed, result.Status);
        Assert.Equal(new SqlChangeDto("UPDATE", "account", "Account", 6, 4, 0, 0, true), Assert.Single(result.Changes));
        Assert.Equal(["Updated 3 rows in Account (account).", "Updated 1 of 3 rows in Account (account). 2 were not updated."], result.Messages.Take(2).Select(message => message.Text));
        Assert.DoesNotContain(fake.Changes, request => request is DeleteRequest);
    }

    [Fact]
    public void An_answer_does_not_lift_the_row_limit_of_a_later_statement()
    {
        var fake = new FakeSqlDataverse { Accounts = 11 };
        using var runner = new SqlRunner(fake, Limits with { ChangedRows = 10 });

        var result = runner.Change($"INSERT INTO account (name) VALUES ('a'); {UpdateAll}");

        Assert.Equal(SqlProblemCode.Limit, result.Error?.Code);
        Assert.IsType<CreateRequest>(Assert.Single(fake.Changes));
    }

    [Fact]
    public void The_line_is_left_out_when_two_statements_look_the_same()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse { Accounts = 1 }, Limits);
        var run = runner.StartChanging($"{UpdateAll}\n{UpdateAll}");

        Assert.Null(SqlRunner.Question(run).Line);
        run.Cancel();
        SqlRunner.Finish(run);
    }

    [Fact]
    public void Temporary_tables_and_statements_without_rows_ask_nothing()
    {
        var fake = new FakeSqlDataverse { Accounts = 0 };
        using var runner = new SqlRunner(fake, Limits);

        var result = SqlRunner.Finish(runner.StartChanging($"CREATE TABLE #t (n int); INSERT INTO #t (n) VALUES (1), (2); UPDATE #t SET n = 3; {UpdateAll}")).ToDto();

        Assert.Equal(SqlRunStatus.Completed, result.Status);
        Assert.Contains("Updated 0 rows in Account (account).", result.Messages.Select(message => message.Text));
        Assert.Contains(result.Messages, message => message.Text.StartsWith("2 #t", StringComparison.Ordinal));
        Assert.Empty(result.Changes);
        Assert.Empty(fake.Changes);
    }

    [Fact]
    public void A_row_that_fails_ends_the_statement_and_the_counts_are_exact()
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        FailUpdate(fake, 3, FakeSqlDataverse.Fault(-2147220891, "A plug-in said no."));
        using var runner = new SqlRunner(fake, Limits);

        var result = runner.Change(UpdateAll);

        Assert.Equal((SqlRunStatus.Failed, SqlProblemCode.Sql), (result.Status, result.Error?.Code));
        Assert.Contains("A plug-in said no.", result.Error?.Message);
        Assert.Equal(new SqlChangeDto("UPDATE", "account", "Account", 5, 2, 0, 0, true), Assert.Single(result.Changes));
        Assert.Equal(3, fake.Changes.Count);
        // One count, not Dyno's and the engine's.
        Assert.Equal(["Updated 2 of 5 rows in Account (account). 3 were not updated.", result.Error!.Message], result.Messages.Select(message => message.Text));
        Assert.Equal(SqlMessageKind.Warning, result.Messages[0].Kind);
    }

    [Fact]
    public void Sql_that_catches_the_failure_goes_on_and_the_rest_of_the_rows_stay_as_they_were()
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        FailUpdate(fake, 3, FakeSqlDataverse.Fault(-2147220891, "A plug-in said no."));
        using var runner = new SqlRunner(fake, Limits);

        var result = runner.Change($"BEGIN TRY {UpdateAll} END TRY BEGIN CATCH PRINT 'caught' END CATCH; SELECT COUNT(*) AS n FROM account");

        Assert.Equal(SqlRunStatus.Completed, result.Status);
        Assert.Equal(["Updated 2 of 5 rows in Account (account). 3 were not updated.", "caught", "1 row"], result.Messages.Select(message => message.Text));
        Assert.Equal(3, fake.Changes.Count);
    }

    [Fact]
    public void A_record_that_is_gone_is_counted_and_the_rest_goes_on()
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        var seen = 0;
        fake.BeforeAnswer = request =>
        {
            if (request is UpdateRequest { Target.Id: var id } && Interlocked.Increment(ref seen) == 2)
                throw FakeSqlDataverse.Fault(-2147220969, $"Entity 'Account' With Id = {id} Does Not Exist");
        };
        using var runner = new SqlRunner(fake, Limits);

        var result = runner.Change(UpdateAll);

        Assert.Equal(SqlRunStatus.Completed, result.Status);
        Assert.Equal((4, 1), (result.Changes[0].Changed, result.Changes[0].Missing));
        var message = Assert.Single(result.Messages);
        Assert.Equal((SqlMessageKind.Warning, "Updated 4 of 5 rows in Account (account). 1 no longer existed."), (message.Kind, message.Text));
    }

    /// <summary>The engine would go on after these codes and say nothing.</summary>
    [Theory]
    [InlineData(-2147220969)]
    [InlineData(-2147185406)]
    [InlineData(404)]
    public void Something_else_that_does_not_exist_is_an_error_of_the_row(int code)
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        FailUpdate(fake, 2, FakeSqlDataverse.Fault(code, $"Entity 'Contact' With Id = {Guid.NewGuid()} Does Not Exist"));
        using var runner = new SqlRunner(fake, Limits);

        var result = runner.Change(UpdateAll);

        Assert.Equal(SqlRunStatus.Failed, result.Status);
        Assert.Contains("Entity 'Contact' With Id", result.Error?.Message);
        Assert.EndsWith($"(0x{code:X8})", result.Error?.Message);
        Assert.Equal((1, 0, 2), (result.Changes[0].Changed, result.Changes[0].Missing, fake.Changes.Count));
        Assert.Equal("Updated 1 of 5 rows in Account (account). 4 were not updated.", result.Messages[0].Text);
    }

    [Fact]
    public void A_lost_connection_leaves_that_row_unknown_and_sends_it_only_once()
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        FailUpdate(fake, 3, new HttpRequestException("The connection was closed."));
        using var runner = new SqlRunner(fake, Limits);

        var result = runner.Change($"BEGIN TRY {UpdateAll} END TRY BEGIN CATCH SELECT 1 AS n END CATCH");

        Assert.Equal((SqlRunStatus.Failed, SqlProblemCode.Connection), (result.Status, result.Error?.Code));
        Assert.Equal((2, 1, 5), (result.Changes[0].Changed, result.Changes[0].Unknown, result.Changes[0].Rows));
        Assert.Contains("2 were not updated. For 1 Dataverse did not answer, so it may or may not be updated.", result.Messages[0].Text);
        Assert.Equal(3, fake.Changes.Count);
    }

    [Fact]
    public void Cancel_waits_for_the_row_that_was_sent_and_sends_no_more()
    {
        using var sent = new ManualResetEventSlim();
        using var answer = new ManualResetEventSlim();
        var fake = new FakeSqlDataverse { Accounts = 5 };
        fake.BeforeAnswer = request =>
        {
            if (request is not UpdateRequest || fake.Changes.Count < 2) return;
            sent.Set();
            answer.Wait(TimeSpan.FromSeconds(20));
        };
        using var runner = new SqlRunner(fake, Limits with { StopWait = TimeSpan.FromMilliseconds(100) });
        var run = runner.StartChanging(UpdateAll);
        run.Guard.Changes!.Answer(SqlRunner.Question(run).Id, true);
        Assert.True(sent.Wait(TimeSpan.FromSeconds(20)));

        run.Cancel();
        // Longer than a stop usually takes.
        Thread.Sleep(500);
        Assert.Equal(SqlRunStatus.Cancelling, run.ToDto().Status);
        answer.Set();
        var result = SqlRunner.Finish(run).ToDto();

        Assert.Equal((SqlRunStatus.Cancelled, 2, 0), (result.Status, result.Changes[0].Changed, result.Changes[0].Unknown));
        Assert.Equal("Updated 2 of 5 rows in Account (account). 3 were not updated.", Assert.Single(result.Messages).Text);
        Assert.Equal(2, fake.Changes.Count);
    }

    [Fact]
    public void A_row_that_is_not_answered_after_a_stop_is_reported_as_unknown()
    {
        using var answer = new ManualResetEventSlim();
        using var sent = new ManualResetEventSlim();
        var fake = new FakeSqlDataverse { Accounts = 5 };
        fake.BeforeAnswer = request =>
        {
            if (request is not UpdateRequest) return;
            sent.Set();
            answer.Wait(TimeSpan.FromSeconds(20));
        };
        using var runner = new SqlRunner(fake, Limits with { WriteWait = TimeSpan.FromMilliseconds(300), StopWait = TimeSpan.FromMilliseconds(100) });
        var run = runner.StartChanging(UpdateAll);
        run.Guard.Changes!.Answer(SqlRunner.Question(run).Id, true);
        Assert.True(sent.Wait(TimeSpan.FromSeconds(20)));

        run.Cancel();
        var result = SqlRunner.Finish(run).ToDto();
        answer.Set();

        Assert.Equal((0, 1), (result.Changes[0].Changed, result.Changes[0].Unknown));
        // The late answer does not change a result the user has already seen, and nothing follows it.
        Thread.Sleep(200);
        Assert.Equal(result.Changes, run.ToDto().Changes);
        Assert.Single(fake.Changes);
    }

    [Fact]
    public void Closing_the_query_ends_an_open_question_and_a_running_change()
    {
        var fake = new FakeSqlDataverse { Accounts = 500 };
        fake.BeforeAnswer = request =>
        {
            if (request is UpdateRequest) Thread.Sleep(20);
        };
        using var runner = new SqlRunner(fake, Limits);

        var asking = runner.StartChanging(UpdateAll);
        var question = SqlRunner.Question(asking);
        runner.Runs.Remove(asking.Id, runner.Connection);
        SqlRunner.Finish(asking);
        Assert.False(asking.Guard.Changes!.Answer(question.Id, true));
        Assert.Empty(fake.Changes);

        var running = runner.StartChanging(UpdateAll);
        running.Guard.Changes!.Answer(SqlRunner.Question(running).Id, true);
        Assert.True(SpinWait.SpinUntil(() => fake.Changes.Count >= 3, TimeSpan.FromSeconds(20)));
        runner.Runs.Remove(running.Id, runner.Connection);
        var changed = SqlRunner.Finish(running).ToDto().Changes[0].Changed;
        Assert.Equal(changed, fake.Changes.Count);
        Assert.InRange(changed, 3, 100);
    }

    [Fact]
    public void A_question_nobody_answers_ends_the_query()
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        using var runner = new SqlRunner(fake, Limits with { AnswerWait = TimeSpan.FromMilliseconds(200) });

        var result = SqlRunner.Finish(runner.StartChanging(UpdateAll)).ToDto();

        Assert.Equal((SqlRunStatus.Failed, SqlProblemCode.Limit), (result.Status, result.Error?.Code));
        Assert.Contains("Nobody answered", result.Error?.Message);
        Assert.Empty(fake.Changes);
    }

    [Fact]
    public void The_limits_of_a_query_do_not_cut_off_an_allowed_change_or_the_time_to_answer()
    {
        var fake = new FakeSqlDataverse { Accounts = 40 };
        fake.BeforeAnswer = request =>
        {
            if (request is UpdateRequest) Thread.Sleep(50);
        };
        using var runner = new SqlRunner(fake, Limits with { RunTime = TimeSpan.FromSeconds(1.5), Requests = 20 });
        var run = runner.StartChanging(UpdateAll);
        var question = SqlRunner.Question(run);
        Thread.Sleep(1_700);

        Assert.True(run.Guard.Changes!.Answer(question.Id, true));
        var result = SqlRunner.Finish(run).ToDto();

        Assert.Equal((SqlRunStatus.Completed, 40), (result.Status, result.Changes[0].Changed));
        // Waiting for the user is not time the query took.
        Assert.InRange(result.ElapsedMs, 1_900, 5_000);
    }

    [Fact]
    public void Too_many_rows_are_refused_without_a_question()
    {
        var fake = new FakeSqlDataverse { Accounts = 11 };
        using var runner = new SqlRunner(fake, Limits with { ChangedRows = 10 });

        var result = SqlRunner.Finish(runner.StartChanging(UpdateAll)).ToDto();

        Assert.Equal(SqlProblemCode.Limit, result.Error?.Code);
        Assert.Contains("covers 11 rows", result.Error?.Message);
        Assert.Empty(fake.Changes);
    }

    [Fact]
    public void A_token_that_expires_while_the_question_is_open_is_replaced()
    {
        var fake = new FakeSqlDataverse { Accounts = 3 };
        var old = SqlRunner.Token("me", 1_000, 1);
        var renewed = SqlRunner.Token("me", 2_000, 2);
        using var runner = new SqlRunner(fake, Limits) { Connection = new OnlineConnectionContext(SqlRunner.Url, old) };
        var refused = 0;
        fake.BeforeAnswer = request =>
        {
            if (request is not UpdateRequest || runner.Factory.CurrentToken() != old) return;
            Interlocked.Increment(ref refused);
            throw new HttpRequestException("Unauthorized", null, System.Net.HttpStatusCode.Unauthorized);
        };
        var run = runner.StartChanging(UpdateAll);
        run.Guard.Changes!.Answer(SqlRunner.Question(run).Id, true);
        Assert.True(SpinWait.SpinUntil(() => refused > 0, TimeSpan.FromSeconds(20)));

        // The app's next poll carries the new token.
        Assert.NotNull(runner.Runs.Get(run.Id, new OnlineConnectionContext(SqlRunner.Url, renewed)));
        var result = SqlRunner.Finish(run).ToDto();

        Assert.Equal((SqlRunStatus.Completed, 3, 0, 1), (result.Status, result.Changes[0].Changed, result.Changes[0].Unknown, refused));
    }

    [Fact]
    public void A_sign_in_that_is_not_renewed_ends_the_change_with_exact_counts()
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        FailUpdate(fake, 3, new HttpRequestException("Unauthorized", null, System.Net.HttpStatusCode.Unauthorized));
        using var runner = new SqlRunner(fake, Limits with { TokenWait = TimeSpan.Zero });

        var result = runner.Change(UpdateAll);

        Assert.Equal(SqlProblemCode.Connection, result.Error?.Code);
        Assert.Equal((2, 0), (result.Changes[0].Changed, result.Changes[0].Unknown));
    }

    [Fact]
    public void Another_user_cannot_see_or_answer_the_question()
    {
        using var runner = new SqlRunner(new FakeSqlDataverse { Accounts = 1 }, Limits) { Connection = new OnlineConnectionContext(SqlRunner.Url, SqlRunner.Token("me", 1_000)) };
        var run = runner.StartChanging(UpdateAll);
        SqlRunner.Question(run);

        Assert.Null(runner.Runs.Get(run.Id, new OnlineConnectionContext(SqlRunner.Url, SqlRunner.Token("you", 1_000))));
        Assert.Null(runner.Runs.Get(run.Id, new OnlineConnectionContext("https://other.crm.dynamics.com", SqlRunner.Token("me", 1_000))));
        run.Cancel();
        SqlRunner.Finish(run);
    }

    [Fact]
    public void Throttling_is_waited_out_and_the_row_sent_again()
    {
        var fake = new FakeSqlDataverse { Accounts = 3 };
        FailUpdate(fake, 2, FakeSqlDataverse.Throttled(TimeSpan.FromMilliseconds(50)));
        using var runner = new SqlRunner(fake, Limits);

        var result = runner.Change(UpdateAll);

        Assert.Equal((SqlRunStatus.Completed, 3), (result.Status, result.Changes[0].Changed));
        Assert.Equal(4, fake.Changes.Count);
    }

    [Fact]
    public void A_row_can_be_throttled_more_often_than_it_may_collide()
    {
        var fake = new FakeSqlDataverse { Accounts = 3 };
        var throttled = 0;
        fake.BeforeAnswer = request =>
        {
            if (request is UpdateRequest && Interlocked.Increment(ref throttled) <= 8) throw FakeSqlDataverse.Throttled(TimeSpan.FromMilliseconds(5));
        };
        using var runner = new SqlRunner(fake, Limits);

        var result = runner.Change(UpdateAll);

        Assert.Equal((SqlRunStatus.Completed, 3), (result.Status, result.Changes[0].Changed));
    }

    // The static check refuses these before they run. Here the second layer has to.
    [Fact]
    public void A_change_the_script_does_not_name_is_stopped()
    {
        var fake = new FakeSqlDataverse { Accounts = 5 };
        using var runner = new SqlRunner(fake, Limits);

        foreach (var planned in new[] { new SqlPlannedChange(1, "DELETE", "account"), new SqlPlannedChange(1, "UPDATE", "contact") })
        {
            var result = SqlRunner.Finish(runner.Runs.Start(runner.Connection, UpdateAll, null, [planned])).ToDto();
            Assert.Equal(SqlProblemCode.NotAllowed, result.Error?.Code);
        }

        Assert.Empty(fake.Changes);
    }

    [Fact]
    public void An_answer_opens_dataverse_for_that_change_only()
    {
        var id = Guid.NewGuid();
        Stopped(new DeleteRequest { Target = new EntityReference("account", id) });
        Stopped(new CreateRequest { Target = new Entity("account") });
        Stopped(new UpdateRequest { Target = new Entity("contact", id) });
        Stopped(new UpdateRequest { Target = new Entity("account", id), RequestName = "Delete" });
        Stopped(new OrganizationRequest("Update") { ["Target"] = new Entity("account", id) });
        Stopped(new UpdateRequest { Target = new Entity("account", id), ["BypassCustomPluginExecution"] = true });
        Stopped(new UpdateRequest { Target = new Entity("account", id), ["BypassBusinessLogicExecution"] = "CustomSync" });
        Stopped(new UpdateRequest { Target = new Entity("account", id) { RelatedEntities = { [new Relationship("account_parent_account")] = new EntityCollection([new Entity("account")]) } } });
        Stopped(new ExecuteMultipleRequest { Requests = [Update(id)] });
        Stopped(new ExecuteTransactionRequest { Requests = [Update(id), Update(Guid.NewGuid())] });
        Stopped(new ExecuteTransactionRequest { Requests = [Update(id), new DeleteRequest { Target = new EntityReference("account", id) }] });
        Stopped(new OrganizationRequest("BulkDelete"));
        Stopped(new OrganizationRequest("UpdateMultiple"));

        // One record's steps from one status to another.
        var (service, fake, _) = Allowed(2);
        service.Execute(new ExecuteTransactionRequest { Requests = [Update(id), Update(id)] });
        service.Execute(Update(id));
        // Two rows were allowed.
        Assert.Throws<SqlRunStoppedException>(() => service.Execute(Update(id)));
        Assert.Equal(2, fake.Changes.Count);

        // The next read shows that the statement has ended.
        (service, fake, _) = Allowed(2);
        service.Execute(Update(id));
        service.RetrieveMultiple(new FetchExpression("<fetch><entity name='account'/></fetch>"));
        Assert.Throws<SqlRunStoppedException>(() => service.Execute(Update(id)));
        Assert.Single(fake.Changes);

        static UpdateRequest Update(Guid id) => new() { Target = new Entity("account", id) };

        static void Stopped(OrganizationRequest request)
        {
            var (service, fake, guard) = Allowed(5);
            Assert.Throws<SqlRunStoppedException>(() => service.Execute(request));
            Assert.Equal(SqlStopKind.Blocked, guard.Reason?.Kind);
            Assert.Empty(fake.Sent);
        }

        static (SqlOrganizationService Service, FakeSqlDataverse Fake, SqlRunGuard Guard) Allowed(int rows)
        {
            var fake = new FakeSqlDataverse();
            var guard = new SqlRunGuard(Limits);
            var changes = guard.Allow([new SqlPlannedChange(1, "UPDATE", "account")], SqlRunner.Url);
            var asked = Task.Run(() => changes.Ask("UPDATE", "account", null, rows));
            Assert.True(SpinWait.SpinUntil(() => changes.Confirmation is not null, TimeSpan.FromSeconds(20)));
            Assert.True(changes.Answer(changes.Confirmation!.Id, true));
            Assert.True(asked.Result);
            return (new SqlOrganizationService(fake.AsService(), "example", new Version(9, 2), null, () => guard), fake, guard);
        }
    }

    /// <summary>The engine sends such a row again without end.</summary>
    [Fact]
    public void A_row_that_keeps_colliding_is_given_up()
    {
        var fake = new FakeSqlDataverse { Accounts = 1 };
        fake.BeforeAnswer = request =>
        {
            if (request is UpdateRequest) throw FakeSqlDataverse.Fault(-2147188475, "More than one concurrent request.");
        };
        using var runner = new SqlRunner(fake, Limits);

        var result = runner.Change(UpdateAll);

        Assert.Equal(SqlProblemCode.Limit, result.Error?.Code);
        Assert.Equal((0, 0, 6), (result.Changes[0].Changed, result.Changes[0].Unknown, fake.Changes.Count));
    }

    /// <summary>Fails the nth update once.</summary>
    private static void FailUpdate(FakeSqlDataverse fake, int number, Exception error)
    {
        var seen = 0;
        fake.BeforeAnswer = request =>
        {
            if (request is UpdateRequest && Interlocked.Increment(ref seen) == number) throw error;
        };
    }
}
