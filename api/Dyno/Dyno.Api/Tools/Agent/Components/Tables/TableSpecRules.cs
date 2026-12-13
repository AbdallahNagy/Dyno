using System.Text.Json;
using System.Text.RegularExpressions;

namespace Dyno.Api.Tools.Agent.Components.Tables;

/// <summary>
/// Checks a table spec before anything is read, so a bad spec fails with one message that says what to change,
/// instead of a half-built plan. These rules do not depend on the environment.
/// </summary>
public static partial class TableSpecRules
{
    public const int MaxTextLength = 4000;
    public const int MaxMemoLength = 1_048_576;
    public const int MaxFileSizeKb = 10_485_760;
    public const int MaxOptions = 400;
    public const int MaxKeyColumns = 16;
    public const int MaxRuleBranches = 10;

    [GeneratedRegex("^[A-Za-z][A-Za-z0-9_]*$")]
    private static partial Regex SchemaNamePattern();

    [GeneratedRegex("^[a-z][a-z0-9_]*$")]
    private static partial Regex LogicalNamePattern();

    public static void Validate(TableApplySpec spec)
    {
        if (string.IsNullOrWhiteSpace(spec.Solution)) throw Invalid("solution is required.");
        if (spec.Table is null) throw Invalid("table is required.");
        SchemaName(spec.Table.SchemaName, "table.schemaName");

        var primary = spec.Table.PrimaryName;
        if (primary?.SchemaName is { } primaryName) SchemaName(primaryName, "table.primaryName.schemaName");
        if (primary?.MaxLength is { } primaryLength) InRange(primaryLength, 1, MaxTextLength, "table.primaryName.maxLength");

        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (primary?.SchemaName is { } reserved) names.Add(reserved);
        foreach (var (column, index) in (spec.Columns ?? []).Select((c, i) => (c, i)))
        {
            var at = $"columns[{index}]";
            if (column is null) throw Invalid($"{at} is empty.");
            SchemaName(column.SchemaName, $"{at}.schemaName");
            if (!names.Add(column.SchemaName))
            {
                throw Invalid(primary?.SchemaName is { } p && string.Equals(p, column.SchemaName, StringComparison.OrdinalIgnoreCase)
                    ? $"{at}: {column.SchemaName} is the primary name column; set it under table.primaryName."
                    : $"{at}: column {column.SchemaName} is listed twice.");
            }

            Column(column, at);
        }

        var relationships = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (relationship, index) in (spec.ManyToMany ?? []).Select((r, i) => (r, i)))
        {
            var at = $"manyToMany[{index}]";
            if (relationship is null) throw Invalid($"{at} is empty.");
            SchemaName(relationship.SchemaName, $"{at}.schemaName");
            LogicalName(relationship.Table, $"{at}.table");
            if (!relationships.Add(relationship.SchemaName)) throw Invalid($"{at}: relationship {relationship.SchemaName} is listed twice.");
        }

        var keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (key, index) in (spec.Keys ?? []).Select((k, i) => (k, i)))
        {
            var at = $"keys[{index}]";
            if (key is null) throw Invalid($"{at} is empty.");
            SchemaName(key.SchemaName, $"{at}.schemaName");
            if (!keys.Add(key.SchemaName)) throw Invalid($"{at}: key {key.SchemaName} is listed twice.");
            if (key.Columns is not { Count: > 0 } || key.Columns.Count > MaxKeyColumns)
                throw Invalid($"{at}.columns needs from 1 to {MaxKeyColumns} column logical names.");
            foreach (var name in key.Columns) LogicalName(name, $"{at}.columns");
            if (key.Columns.Distinct(StringComparer.OrdinalIgnoreCase).Count() != key.Columns.Count)
                throw Invalid($"{at}.columns lists a column twice.");
        }

        var ruleNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (rule, index) in (spec.DuplicateRules ?? []).Select((r, i) => (r, i)))
        {
            var at = $"duplicateRules[{index}]";
            if (rule is null || string.IsNullOrWhiteSpace(rule.Name)) throw Invalid($"{at}.name is required.");
            if (!ruleNames.Add(rule.Name.Trim())) throw Invalid($"{at}: duplicate rule '{rule.Name}' is listed twice.");
            if (rule.MatchingTable is { } matching) LogicalName(matching, $"{at}.matchingTable");
            if (rule.Conditions is not { Count: > 0 }) throw Invalid($"{at}.conditions needs at least one condition.");
            var pairs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var (condition, c) in rule.Conditions.Select((x, i) => (x, i)))
            {
                var where = $"{at}.conditions[{c}]";
                if (condition is null) throw Invalid($"{where} is empty.");
                LogicalName(condition.Column, $"{where}.column");
                if (condition.MatchingColumn is { } other) LogicalName(other, $"{where}.matchingColumn");
                if (!pairs.Add($"{condition.Column}|{condition.MatchingColumn ?? condition.Column}")) throw Invalid($"{where}: column {condition.Column} is compared twice.");
                var match = condition.Match ?? DuplicateMatch.Exact;
                if (!DuplicateRules.CanCreate(match))
                    throw Invalid($"{where}.match {DuplicateRules.MatchName(match)} is not accepted by Dataverse (0x80048415). Use exact to compare choice columns.");
                if (DuplicateRules.HasCharacters(match))
                {
                    if (condition.Characters is not { } characters) throw Invalid($"{where}.characters is required for {DuplicateRules.MatchName(match)}.");
                    InRange(characters, 1, 1000, $"{where}.characters");
                }
                else if (condition.Characters is not null)
                {
                    throw Invalid($"{where}.characters is only for firstCharacters and lastCharacters.");
                }
            }
        }

        var businessRules = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (rule, index) in (spec.BusinessRules ?? []).Select((r, i) => (r, i)))
        {
            var at = $"businessRules[{index}]";
            if (rule is null || string.IsNullOrWhiteSpace(rule.Name)) throw Invalid($"{at}.name is required.");
            if (!businessRules.Add(rule.Name.Trim())) throw Invalid($"{at}: business rule '{rule.Name}' is listed twice.");
            if (rule.Branches is not { Count: > 0 }) throw Invalid($"{at}.branches needs at least one branch.");
            if (rule.Branches.Count > MaxRuleBranches) throw Invalid($"{at}.branches can have at most {MaxRuleBranches} branches.");
            foreach (var (branch, b) in rule.Branches.Select((x, i) => (x, i)))
            {
                var where = $"{at}.branches[{b}]";
                if (branch?.When is not { Count: > 0 }) throw Invalid($"{where}.when needs at least one condition.");
                if (branch.When.Count > BusinessRules.MaxConditions) throw Invalid($"{where}.when can have at most {BusinessRules.MaxConditions} conditions.");
                foreach (var (when, c) in branch.When.Select((x, i) => (x, i)))
                {
                    var condition = $"{where}.when[{c}]";
                    if (when is null) throw Invalid($"{condition} is empty.");
                    LogicalName(when.Column, $"{condition}.column");
                    var valued = when.Operator is not (BusinessRuleOperator.HasValue or BusinessRuleOperator.NoValue);
                    if (valued && when.Value is not { ValueKind: not JsonValueKind.Null })
                        throw Invalid($"{condition}.value is required for {OperatorName(when.Operator)}.");
                    if (!valued && when.Value is { ValueKind: not JsonValueKind.Null })
                        throw Invalid($"{condition}.value is not used with {OperatorName(when.Operator)}.");
                }

                RuleActions(branch.Then, $"{where}.then", required: true, nested: false);
            }

            RuleActions(rule.Otherwise, $"{at}.otherwise", required: false, nested: false);
        }

        var reasonLabels = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var reasonValues = new HashSet<int>();
        foreach (var (reason, index) in (spec.Table.StatusReasons ?? []).Select((r, i) => (r, i)))
        {
            var at = $"table.statusReasons[{index}]";
            if (reason is null || string.IsNullOrWhiteSpace(reason.Label)) throw Invalid($"{at}.label is required.");
            if (!reasonLabels.Add(reason.Label.Trim())) throw Invalid($"{at}: status reason '{reason.Label}' is listed twice.");
            if (reason.Value is { } value && !reasonValues.Add(value)) throw Invalid($"{at}: status reason value {value} is listed twice.");
            if (reason.To?.Any(string.IsNullOrWhiteSpace) == true) throw Invalid($"{at}.to has an empty entry.");
        }
    }

    private static void Column(ColumnDefinition column, string at)
    {
        var type = column.Type;
        void Only(bool given, string property, string types, params ColumnType[] allowed)
        {
            if (given && !allowed.Contains(type))
                throw Invalid($"{at}.{property} is only for {types} columns, and {column.SchemaName} is {TableColumns.TypeName(type)}.");
        }

        Only(column.MaxLength is not null, "maxLength", "text and memo", ColumnType.Text, ColumnType.Memo);
        Only(column.Format is not null, "format", "text", ColumnType.Text);
        Only(column.MinValue is not null, "minValue", "integer, decimal, float and money", ColumnType.Integer, ColumnType.Decimal, ColumnType.Float, ColumnType.Money);
        Only(column.MaxValue is not null, "maxValue", "integer, decimal, float and money", ColumnType.Integer, ColumnType.Decimal, ColumnType.Float, ColumnType.Money);
        Only(column.Precision is not null, "precision", "decimal, float and money", ColumnType.Decimal, ColumnType.Float, ColumnType.Money);
        Only(column.Behavior is not null, "behavior", "datetime and dateonly", ColumnType.DateTime, ColumnType.DateOnly);
        Only(column.Options is not null, "options", "choice and multichoice", ColumnType.Choice, ColumnType.MultiChoice);
        Only(column.GlobalChoice is not null, "globalChoice", "choice and multichoice", ColumnType.Choice, ColumnType.MultiChoice);
        Only(column.TrueLabel is not null, "trueLabel", "boolean", ColumnType.Boolean);
        Only(column.FalseLabel is not null, "falseLabel", "boolean", ColumnType.Boolean);
        Only(column.Target is not null, "target", "lookup", ColumnType.Lookup);
        Only(column.RelationshipName is not null, "relationshipName", "lookup", ColumnType.Lookup);
        Only(column.Targets is not null, "targets", "lookup", ColumnType.Lookup);
        Only(column.RelationshipBehavior is not null, "relationshipBehavior", "lookup and customer", ColumnType.Lookup, ColumnType.Customer);
        Only(column.AutoNumberFormat is not null, "autoNumberFormat", "text", ColumnType.Text);
        if (column.AutoNumberFormat is { } autoNumber && !autoNumber.Contains("{SEQNUM:", StringComparison.Ordinal))
            throw Invalid($"{at}.autoNumberFormat needs a sequence number, for example {{SEQNUM:5}}.");
        Only(column.MaxSizeInKb is not null, "maxSizeInKb", "file", ColumnType.File);

        if (column.MaxLength is { } length)
            InRange(length, 1, type == ColumnType.Memo ? MaxMemoLength : MaxTextLength, $"{at}.maxLength");
        if (column.Precision is { } precision)
        {
            InRange(precision, 0, MaxPrecision(type), $"{at}.precision");
        }

        if (column.MinValue is { } min && column.MaxValue is { } maxValue && min > maxValue)
            throw Invalid($"{at}.minValue is above maxValue.");
        if (type == ColumnType.Integer)
        {
            foreach (var (value, name) in new[] { (column.MinValue, "minValue"), (column.MaxValue, "maxValue") })
            {
                if (value is { } v && (v != Math.Floor(v) || v < int.MinValue || v > int.MaxValue))
                    throw Invalid($"{at}.{name} must be a whole number from {int.MinValue} to {int.MaxValue}.");
            }
        }

        var limit = TableColumns.Limit(type);
        if (limit is { } range)
        {
            foreach (var (value, name) in new[] { (column.MinValue, "minValue"), (column.MaxValue, "maxValue") })
            {
                if (value is { } v && (v < range.Min || v > range.Max))
                    throw Invalid($"{at}.{name} must be from {TableColumns.Number(range.Min)} to {TableColumns.Number(range.Max)}.");
            }
        }

        if (type == ColumnType.DateTime && column.Behavior == DateBehavior.DateOnly)
            throw Invalid($"{at}: behavior dateOnly needs type dateonly.");
        if (column.MaxSizeInKb is { } size) InRange(size, 1, MaxFileSizeKb, $"{at}.maxSizeInKb");
        if (column.TrueLabel is { Length: 0 } || column.FalseLabel is { Length: 0 })
            throw Invalid($"{at}: trueLabel and falseLabel cannot be empty.");

        if (type is ColumnType.Choice or ColumnType.MultiChoice)
        {
            if (column.Options is not null && column.GlobalChoice is not null)
                throw Invalid($"{at}: give options or globalChoice, not both.");
            if (column.Options is { } options) Options(options, $"{at}.options");
        }

        if (type == ColumnType.Lookup)
        {
            if (column.Targets is { } targets)
            {
                if (column.Target is not null) throw Invalid($"{at}: give target or targets, not both.");
                if (targets.Count < 2) throw Invalid($"{at}.targets needs two or more tables; for one table use target.");
                foreach (var name in targets) LogicalName(name, $"{at}.targets");
                if (targets.Distinct(StringComparer.OrdinalIgnoreCase).Count() != targets.Count) throw Invalid($"{at}.targets lists a table twice.");
                if (column.RelationshipName is not null) throw Invalid($"{at}: a multi-table lookup names its relationships itself; leave relationshipName out.");
                if (column.RelationshipBehavior == LookupBehavior.Parental) throw Invalid($"{at}: a multi-table lookup cannot be parental.");
            }
            else
            {
                if (string.IsNullOrWhiteSpace(column.Target)) throw Invalid($"{at}.target is required for a lookup.");
                LogicalName(column.Target!, $"{at}.target");
            }

            if (column.RelationshipName is { } relationship) SchemaName(relationship, $"{at}.relationshipName");
        }
    }

    private static void Options(List<OptionDefinition> options, string at)
    {
        if (options.Count is < 1 or > MaxOptions) throw Invalid($"{at} needs from 1 to {MaxOptions} options.");
        var values = new HashSet<int>();
        var labels = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (option, index) in options.Select((o, i) => (o, i)))
        {
            if (option is null || string.IsNullOrWhiteSpace(option.Label)) throw Invalid($"{at}[{index}].label is required.");
            if (option.Value is { } value && !values.Add(value)) throw Invalid($"{at}: value {value} is used twice.");
            if (!labels.Add(option.Label)) throw Invalid($"{at}: label '{option.Label}' is used twice.");
        }
    }

    private static void SchemaName(string? value, string at)
    {
        if (string.IsNullOrWhiteSpace(value) || !SchemaNamePattern().IsMatch(value))
            throw Invalid($"{at} must be a schema name: letters, digits and underscores, starting with a letter.");
    }

    private static string OperatorName(BusinessRuleOperator op) => JsonSerializer.Serialize(op).Trim('"');

    private static string ActionName(BusinessRuleActionKind kind) => JsonSerializer.Serialize(kind).Trim('"');

    private static void RuleActions(List<BusinessRuleAction>? actions, string at, bool required, bool nested)
    {
        if (required && actions is not { Count: > 0 }) throw Invalid($"{at} needs at least one action.");
        foreach (var (action, a) in (actions ?? []).Select((x, i) => (x, i)))
        {
            var where = $"{at}[{a}]";
            if (action is null) throw Invalid($"{where} is empty.");
            LogicalName(action.Column, $"{where}.column");
            var kind = action.Action;
            var name = ActionName(kind);
            if (nested && kind != BusinessRuleActionKind.SetValue) throw Invalid($"{where}: a recommendation's apply list only takes setValue actions.");
            var hasValue = action.Value is { ValueKind: not JsonValueKind.Null };
            var hasFrom = !string.IsNullOrWhiteSpace(action.FromColumn);
            var hasMessage = !string.IsNullOrWhiteSpace(action.Message);
            var hasDetails = !string.IsNullOrWhiteSpace(action.Details);
            switch (kind)
            {
                case BusinessRuleActionKind.SetValue:
                    if (hasValue == hasFrom) throw Invalid($"{where}: setValue needs either value or fromColumn.");
                    if (hasFrom) LogicalName(action.FromColumn, $"{where}.fromColumn");
                    break;
                case BusinessRuleActionKind.SetDefault:
                    if (!hasValue) throw Invalid($"{where}.value is required for setDefault.");
                    if (hasFrom) throw Invalid($"{where}.fromColumn is only for setValue.");
                    break;
                default:
                    if (hasValue) throw Invalid($"{where}.value is only for setValue and setDefault.");
                    if (hasFrom) throw Invalid($"{where}.fromColumn is only for setValue.");
                    break;
            }

            if (kind is BusinessRuleActionKind.ShowError or BusinessRuleActionKind.Recommend)
            {
                if (!hasMessage) throw Invalid($"{where}.message is required for {name}.");
            }
            else if (hasMessage)
            {
                throw Invalid($"{where}.message is only for showError and recommend.");
            }

            if (kind == BusinessRuleActionKind.Recommend)
            {
                if (!hasDetails) throw Invalid($"{where}.details is required for recommend.");
                if (action.Apply is not { Count: > 0 }) throw Invalid($"{where}.apply needs at least one setValue action.");
                RuleActions(action.Apply, $"{where}.apply", required: true, nested: true);
            }
            else if (hasDetails || action.Apply is not null)
            {
                throw Invalid($"{where}: details and apply are only for recommend.");
            }
        }
    }

    /// <summary>The largest precision a spec may set for a decimal, float or money column.</summary>
    internal static int MaxPrecision(ColumnType type) => type switch { ColumnType.Decimal => 10, ColumnType.Float => 5, _ => 4 };

    private static void LogicalName(string? value, string at)
    {
        if (string.IsNullOrWhiteSpace(value) || !LogicalNamePattern().IsMatch(value))
            throw Invalid($"{at} must be a logical name in lower case, for example account.");
    }

    private static void InRange(int value, int min, int max, string at)
    {
        if (value < min || value > max) throw Invalid($"{at} must be from {min} to {max}.");
    }

    internal static AgentProblemException Invalid(string message) => new(AgentFaults.InvalidRequest(message));
}
