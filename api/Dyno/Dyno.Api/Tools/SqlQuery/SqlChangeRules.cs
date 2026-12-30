namespace Dyno.Api.Tools.SqlQuery;

/// <summary>A statement of the script that changes a Dataverse table, as <see cref="SqlStaticCheck"/> read it.</summary>
/// <param name="Operation">"INSERT", "UPDATE" or "DELETE".</param>
/// <param name="Table">The table's name as the script writes it.</param>
/// <param name="CanRepeat">Whether the script can jump back, so that the statement may run more than once.</param>
public sealed record SqlPlannedChange(int Line, string Operation, string Table, bool CanRepeat = false);

/// <summary>
/// The tables a statement may not change, because the change would not be what the statement says. Checked before the
/// script runs, and again with the table the engine arrived at.
/// </summary>
public static class SqlChangeRules
{
    public const string Insert = "INSERT";
    public const string Update = "UPDATE";
    public const string Delete = "DELETE";

    /// <summary>What to do instead, or null when the table may be changed.</summary>
    public static string? Refuse(string operation, string table) => table.ToLowerInvariant() switch
    {
        "activitypointer" => "This table stands for every kind of activity. Name the activity's own table, such as task or email.",
        "listmember" => "Change the members of a marketing list in the app.",
        "principalobjectaccess" => "Share or unshare the records in the app.",
        "solutioncomponent" => "Add or remove solution components in Power Apps.",
        "audit" or "deleteditemreference" => "Dataverse keeps this table itself.",
        "solution" when operation == Delete => "Deleting a solution uninstalls it with everything in it. Do that in Power Apps.",
        // For users who are not administrators the engine reopens a closed record, changes it and closes it again.
        "quote" or "salesorder" or "invoice" when operation == Update => "Closed records of this table need steps that SQL Query does not take. Use Bulk Data Updater.",
        _ => null,
    };

    /// <summary>What to do instead of setting the column, or null when it may be set.</summary>
    public static string? RefuseColumn(string table, string column) => (table.ToLowerInvariant(), column.ToLowerInvariant()) switch
    {
        // Resolving, winning and losing are messages of their own, which also create a closing activity.
        ("incident" or "opportunity", "statecode" or "statuscode") => "Resolve, close or reopen these records in the app.",
        (_, "importsequencenumber") => "Dataverse sets this column only when a record is created.",
        _ => null,
    };
}
