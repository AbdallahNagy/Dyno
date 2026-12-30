using System.Data.Common;
using System.ServiceModel;
using System.Text.RegularExpressions;
using Dyno.Api.Services;
using MarkMpn.Sql4Cds.Engine;
using Microsoft.Xrm.Sdk;

namespace Dyno.Api.Tools.SqlQuery;

/// <summary>Opens the engine with Dyno's settings, and runs one query to its end.</summary>
public static class SqlEngine
{
    public static Sql4CdsConnection Open(SqlEnvironment environment, SqlOrganizationService service)
    {
        var source = SqlDataSource.Create(environment, service);
        return new Sql4CdsConnection(new Dictionary<string, DataSource>(StringComparer.OrdinalIgnoreCase) { [source.Name] = source })
        {
            // The TDS endpoint has no way to take Dyno's token.
            UseTDSEndpoint = false,
            // These would also apply to temporary tables, which may be changed whole. SqlStaticCheck asks for a WHERE
            // clause where it matters.
            BlockUpdateWithoutWhere = false,
            BlockDeleteWithoutWhere = false,
            UseBulkDelete = false,
            BypassCustomPlugins = false,
            MaxDegreeOfParallelism = 1,
            // Larger batches go on after an error and lose count of the rows, and on elastic tables use other messages.
            BatchSize = 1,
            UseLocalTimeZone = false,
            ReturnEntityReferenceAsGuid = false,
        };
    }

    public static Sql4CdsCommand Command(Sql4CdsConnection connection, string sql)
    {
        var command = connection.CreateCommand();
        command.CommandText = sql;
        // The guard owns the time limit. The engine's own timeout looks like a cancel by the user.
        command.CommandTimeout = 0;
        return command;
    }

    /// <summary>Runs on the calling thread, which must be a <see cref="SqlThread"/>, until the query has ended, and always finishes the run.</summary>
    public static void Run(SqlQueryRun run, SqlRunWatch watch, SqlEnvironment environment, SqlOrganizationService service)
    {
        var guard = run.Guard;
        using var _ = guard.Enter();
        SqlProblemDto? problem = null;
        try
        {
            using var connection = Open(environment, service);
            using var command = Command(connection, run.Sql);
            var reading = false;
            Watch(connection, guard.Changes);
            connection.InfoMessage += (_, e) =>
            {
                // How many rows a statement had changed when it failed. PRINT has class 0.
                if (e.Message is { Class: 1, Number: 0 } && guard.Changes?.ReportsCount == true) return;
                run.AddMessage(SqlMessageKind.Info, e.Message.Message);
            };
            command.StatementCompleted += (_, e) =>
            {
                if (guard.Changes?.Complete() == true) return;
                // Result sets report their own count, which stays right when the row limit ends them.
                if (!reading && !string.IsNullOrWhiteSpace(e.Message)) run.AddMessage(SqlMessageKind.Info, e.Message.Trim('(', ')'));
            };

            using var stopping = watch.Cancels(command);
            DbDataReader? reader = null;
            try
            {
                reader = command.ExecuteReader();
                if (!reader.IsClosed)
                {
                    do
                    {
                        reading = true;
                        ReadResultSet(run, reader);
                        reading = false;
                    } while (!guard.IsStopped && reader.NextResult());
                }
            }
            catch (Exception ex)
            {
                problem = ToProblem(ex, environment);
            }
            finally
            {
                Close(command, reader);
                guard.Changes?.WaitForRow();
            }
        }
        catch (Exception ex)
        {
            problem = ToProblem(ex, environment);
        }
        finally
        {
            run.Finish(problem);
        }
    }

    /// <summary>
    /// The engine raises these events when it has read which rows a statement covers and before it changes the first
    /// one, and waits for the handler.
    /// </summary>
    private static void Watch(Sql4CdsConnection connection, SqlChanges? changes)
    {
        connection.PreInsert += (_, e) => e.Cancel |= !MayRun(SqlChangeRules.Insert, e);
        connection.PreUpdate += (_, e) => e.Cancel |= !MayRun(SqlChangeRules.Update, e);
        connection.PreDelete += (_, e) => e.Cancel |= !MayRun(SqlChangeRules.Delete, e);

        bool MayRun(string operation, ConfirmDmlStatementEventArgs e)
        {
            if (e.Metadata is not { } table)
            {
                changes?.SkipTemporary();
                return true;
            }

            // A read-only run gets to the adapter, which refuses the change and says so.
            if (changes is null) return true;
            // Rows of a many-to-many table are links between records, which have messages of their own.
            if (table.IsIntersect == true) return changes.Refuse(operation, table.LogicalName);
            return changes.Ask(operation, table.LogicalName, table.DisplayName?.UserLocalizedLabel?.Label, e.Count);
        }
    }

    private static void ReadResultSet(SqlQueryRun run, DbDataReader reader)
    {
        if (!run.HasRoomForSet()) return;
        var columns = new SqlColumnDto[reader.FieldCount];
        for (var i = 0; i < columns.Length; i++) columns[i] = new SqlColumnDto(reader.GetName(i) ?? "", reader.GetDataTypeName(i).ToLowerInvariant());

        var rows = new List<object?[]>();
        var truncated = false;
        long bytes = 0;
        while (reader.Read())
        {
            if (run.Guard.IsStopped) return;
            // One row past the limit shows that there are more. NextResult then moves on without reading them.
            if (rows.Count == run.MaxRows)
            {
                truncated = true;
                break;
            }

            var row = new object?[columns.Length];
            for (var i = 0; i < row.Length; i++)
            {
                row[i] = SqlValues.ToCell(reader.GetValue(i), columns[i].Type);
                bytes += SqlValues.BytesOf(row[i]);
            }
            // The row's own object and its place in the list.
            bytes += 32;
            if (!run.HasRoomFor(bytes))
            {
                run.Guard.TryStop(SqlStopKind.Limit, "The results are too large to keep. Dyno stopped the query. Select fewer columns or rows.");
                return;
            }
            rows.Add(row);
        }

        // A stop ends the engine's loops early, and what they had so far looks like a finished result.
        if (run.Guard.IsStopped) return;
        run.AddResultSet(columns, rows, truncated, bytes);
    }

    /// <summary>
    /// Disposing a reader reads what is left of the last result set, such as the pages past the row limit, and runs
    /// every later statement, unless cancelled first. By now nothing of that is wanted.
    /// </summary>
    private static void Close(Sql4CdsCommand command, DbDataReader? reader)
    {
        try
        {
            command.Cancel();
            reader?.Dispose();
        }
        catch (Exception)
        {
            // The reader reports the cancel above as an error.
        }
    }

    public static SqlProblemDto ToProblem(Exception exception, SqlEnvironment? environment = null)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is RegexMatchTimeoutException)
                return new SqlProblemDto(SqlProblemCode.Limit, "A LIKE pattern took too long to compare. Dyno stopped the query. Use fewer % signs, or compare shorter text.");
            if (current is SqlRunStoppedException stopped)
                return new SqlProblemDto(stopped.Reason.Kind switch
                {
                    SqlStopKind.Blocked => SqlProblemCode.NotAllowed,
                    SqlStopKind.Limit => SqlProblemCode.Limit,
                    _ => SqlProblemCode.Connection,
                }, stopped.Reason.Message);
        }

        var error = exception switch
        {
            Sql4CdsException { Errors: [var first, ..] } => first,
            QueryParseException { Errors: [var first, ..] } => first,
            NotSupportedQueryFragmentException { Errors: [var first, ..] } => first,
            _ => null,
        };
        int? line = LineOf(exception) ?? (error is { LineNumber: > 0 } ? error.LineNumber : null);

        // 207 is an unknown column and 208 an unknown table.
        if (error is { Number: 207 or 208 })
        {
            if (environment?.IsStale == true)
                return new SqlProblemDto(SqlProblemCode.Connection, "Dyno could not read the table definitions. Try again.", line);
            return new SqlProblemDto(SqlProblemCode.Sql, $"{exception.Message.TrimEnd('.')}. If it was added recently, refresh the Object Explorer.", line);
        }

        var message = SqlOrganizationService.FaultIn(exception) is { } fault ? DataverseErrorFormatter.Format(fault) : exception.Message;
        return new SqlProblemDto(SqlProblemCode.Sql, message, line);
    }

    /// <summary>
    /// The line of the part that is wrong. The engine's own line number is where the statement starts, which is not
    /// much help in a statement of many lines.
    /// </summary>
    private static int? LineOf(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is NotSupportedQueryFragmentException { Fragment.StartLine: > 0 and var line })
                return line;
        }

        return null;
    }
}
