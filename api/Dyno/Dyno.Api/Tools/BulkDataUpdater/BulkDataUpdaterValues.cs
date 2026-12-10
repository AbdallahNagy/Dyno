using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;

namespace Dyno.Api.Tools.BulkDataUpdater;

public sealed record ValueResult(object? Value, string? Error)
{
    public static ValueResult Ok(object? value) => new(value, null);

    public static ValueResult Fail(string error) => new(null, error);
}

/// <summary>
/// Turns the renderer's JSON values into typed SDK values from attribute metadata, checks them against the
/// column's limits, copies values between columns, renders <c>{column}</c> templates and compares typed values.
/// </summary>
public static partial class BulkDataUpdaterValues
{
    public static readonly System.DateTime MinDate = new(1753, 1, 1);
    public static readonly System.DateTime MaxDate = new(9999, 12, 31, 23, 59, 59);

    // ---------------------------------------------------------------- set value

    /// <summary>Converts a fixed value for "Set value". A missing or empty value is an error; Clear sets null.</summary>
    public static ValueResult FromJson(JsonElement? json, AttributeMetadata column)
    {
        if (json is not { } value || value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            return ValueResult.Fail("Enter a value, or use Clear to empty the column.");

        try
        {
            var converted = BulkDataUpdaterColumns.Kind(column) switch
            {
                ColumnKinds.Text or ColumnKinds.Memo => Text(value),
                ColumnKinds.Integer => Integer(value),
                ColumnKinds.BigInt => BigInt(value),
                ColumnKinds.Decimal => ValueResult.Ok(Number(value)),
                ColumnKinds.Double => ValueResult.Ok((double)Number(value)),
                ColumnKinds.Money => ValueResult.Ok(new Money(Number(value))),
                ColumnKinds.Boolean => value.ValueKind is JsonValueKind.True or JsonValueKind.False
                    ? ValueResult.Ok(value.GetBoolean())
                    : ValueResult.Fail("Choose Yes or No."),
                ColumnKinds.Choice => ValueResult.Ok(new OptionSetValue(Integer32(value))),
                ColumnKinds.Choices => Choices(value),
                ColumnKinds.DateTime => Date(value, (DateTimeAttributeMetadata)column),
                ColumnKinds.Lookup => Lookup(value),
                _ => ValueResult.Fail("This column type cannot be set."),
            };
            return converted.Error is not null ? converted : Check(converted.Value, column);
        }
        catch (Exception ex) when (ex is FormatException or OverflowException or InvalidOperationException)
        {
            return ValueResult.Fail("The value does not fit this column type.");
        }
    }

    private static ValueResult Text(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.String) return ValueResult.Fail("Enter text.");
        var text = value.GetString();
        return string.IsNullOrEmpty(text)
            ? ValueResult.Fail("Enter a value, or use Clear to empty the column.")
            : ValueResult.Ok(text);
    }

    private static ValueResult Integer(JsonElement value) => ValueResult.Ok(Integer32(value));

    private static int Integer32(JsonElement value) => value.ValueKind == JsonValueKind.String
        ? int.Parse(value.GetString()!, NumberStyles.Integer, CultureInfo.InvariantCulture)
        : value.GetInt32();

    private static ValueResult BigInt(JsonElement value) => ValueResult.Ok(value.ValueKind == JsonValueKind.String
        ? long.Parse(value.GetString()!, NumberStyles.Integer, CultureInfo.InvariantCulture)
        : value.GetInt64());

    private static decimal Number(JsonElement value) => value.ValueKind == JsonValueKind.String
        ? decimal.Parse(value.GetString()!, NumberStyles.Float, CultureInfo.InvariantCulture)
        : value.GetDecimal();

    private static ValueResult Choices(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Array) return ValueResult.Fail("Choose at least one option.");
        var options = value.EnumerateArray().Select(Integer32).Distinct().ToList();
        if (options.Count == 0) return ValueResult.Fail("Choose at least one option, or use Clear to empty the column.");
        return ValueResult.Ok(new OptionSetValueCollection(options.Select(o => new OptionSetValue(o)).ToList()));
    }

    private static ValueResult Lookup(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object
            || !value.TryGetProperty("id", out var idElement)
            || !value.TryGetProperty("logicalName", out var nameElement)
            || !Guid.TryParse(idElement.GetString(), out var id)
            || id == Guid.Empty
            || string.IsNullOrWhiteSpace(nameElement.GetString()))
        {
            return ValueResult.Fail("Choose a record.");
        }

        return ValueResult.Ok(new EntityReference(nameElement.GetString()!.Trim().ToLowerInvariant(), id));
    }

    /// <summary>
    /// UserLocal takes an ISO 8601 instant with an offset and is sent as UTC. DateOnly takes yyyy-MM-dd and is sent
    /// at midnight with no conversion. TimeZoneIndependent is sent exactly as given.
    /// </summary>
    public static ValueResult Date(JsonElement value, DateTimeAttributeMetadata column)
    {
        if (value.ValueKind != JsonValueKind.String) return ValueResult.Fail("Enter a date.");
        var text = value.GetString()!.Trim();
        var behavior = BulkDataUpdaterColumns.DateBehavior(column);
        System.DateTime date;
        switch (behavior)
        {
            case "DateOnly":
                if (!System.DateTime.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date))
                    return ValueResult.Fail("Enter a date as yyyy-MM-dd.");
                date = System.DateTime.SpecifyKind(date, DateTimeKind.Unspecified);
                break;
            case "TimeZoneIndependent":
                if (!System.DateTime.TryParseExact(
                        text,
                        ["yyyy-MM-dd", "yyyy-MM-ddTHH:mm", "yyyy-MM-ddTHH:mm:ss"],
                        CultureInfo.InvariantCulture,
                        DateTimeStyles.None,
                        out date))
                {
                    return ValueResult.Fail("Enter a date and time without a time zone.");
                }

                date = System.DateTime.SpecifyKind(date, DateTimeKind.Unspecified);
                break;
            default:
                if (!HasOffset().IsMatch(text)
                    || !DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.None, out var instant))
                {
                    return ValueResult.Fail("Enter a date and time with a time zone offset.");
                }

                date = instant.UtcDateTime;
                break;
        }

        return ValueResult.Ok(date);
    }

    // ---------------------------------------------------------------- limits

    /// <summary>Checks a typed value against the column's limits, so one bad value never fails a whole batch.</summary>
    public static ValueResult Check(object? value, AttributeMetadata column)
    {
        switch (value)
        {
            case null:
                return ValueResult.Ok(null);
            case string text when BulkDataUpdaterColumns.MaxLength(column) is int max && text.Length > max:
                return ValueResult.Fail($"The value is {text.Length:N0} characters; this column allows {max:N0}.");
            case int number when column is IntegerAttributeMetadata i
                                 && (number < (i.MinValue ?? int.MinValue) || number > (i.MaxValue ?? int.MaxValue)):
                return ValueResult.Fail($"The value must be from {i.MinValue ?? int.MinValue:N0} to {i.MaxValue ?? int.MaxValue:N0}.");
            case long number when column is BigIntAttributeMetadata b
                                  && (number < (b.MinValue ?? long.MinValue) || number > (b.MaxValue ?? long.MaxValue)):
                return ValueResult.Fail($"The value must be from {b.MinValue ?? long.MinValue:N0} to {b.MaxValue ?? long.MaxValue:N0}.");
            case decimal number:
                return CheckNumber((double)number, Places(number), column) ?? ValueResult.Ok(value);
            case double number:
                return CheckNumber(number, null, column) ?? ValueResult.Ok(value);
            case Money money:
                return CheckNumber((double)money.Value, Places(money.Value), column) ?? ValueResult.Ok(value);
            case OptionSetValue option when !HasOption(column, option.Value):
                return ValueResult.Fail($"{option.Value} is not an option of this column.");
            case OptionSetValueCollection options when options.FirstOrDefault(o => !HasOption(column, o.Value)) is { } missing:
                return ValueResult.Fail($"{missing.Value} is not an option of this column.");
            case System.DateTime date when date < MinDate || date > MaxDate:
                return ValueResult.Fail("Dates must be from 1753-01-01 to 9999-12-31.");
            case EntityReference reference when column is LookupAttributeMetadata lookup
                                                && !(lookup.Targets ?? []).Contains(reference.LogicalName, StringComparer.OrdinalIgnoreCase):
                return ValueResult.Fail($"This column cannot point to a {reference.LogicalName} record.");
            default:
                return ValueResult.Ok(value);
        }
    }

    private static ValueResult? CheckNumber(double number, int? places, AttributeMetadata column)
    {
        var min = BulkDataUpdaterColumns.MinValue(column);
        var max = BulkDataUpdaterColumns.MaxValue(column);
        if ((min is { } low && number < low) || (max is { } high && number > high))
        {
            return ValueResult.Fail(
                $"The value must be from {(min ?? double.MinValue).ToString("N0", CultureInfo.InvariantCulture)} to {(max ?? double.MaxValue).ToString("N0", CultureInfo.InvariantCulture)}.");
        }

        if (places is { } count && column is not DoubleAttributeMetadata
            && BulkDataUpdaterColumns.Precision(column) is { } precision && count > precision)
        {
            return ValueResult.Fail($"This column allows {precision} decimal places.");
        }

        return null;
    }

    private static int Places(decimal value)
    {
        var text = value.ToString(CultureInfo.InvariantCulture);
        var dot = text.IndexOf('.');
        return dot < 0 ? 0 : text.TrimEnd('0').Length - dot - 1;
    }

    private static bool HasOption(AttributeMetadata column, int value) =>
        BulkDataUpdaterColumns.Options(column)?.Any(o => o.Value == value) ?? true;

    // ---------------------------------------------------------------- copy

    /// <summary>
    /// Null when a value can be copied from <paramref name="source"/> into <paramref name="target"/> on the same
    /// record; otherwise the reason it cannot.
    /// </summary>
    public static string? CopyProblem(AttributeMetadata source, AttributeMetadata target)
    {
        if (string.Equals(source.LogicalName, target.LogicalName, StringComparison.OrdinalIgnoreCase))
            return "Choose a different column to copy from.";

        var from = BulkDataUpdaterColumns.Kind(source);
        var to = BulkDataUpdaterColumns.Kind(target);
        var incompatible = $"A {from} column cannot be copied into a {to} column.";
        switch (to)
        {
            case ColumnKinds.Text or ColumnKinds.Memo:
                return from is ColumnKinds.Text or ColumnKinds.Memo ? null : incompatible;
            case ColumnKinds.BigInt:
                return from is ColumnKinds.Integer or ColumnKinds.BigInt ? null : incompatible;
            case ColumnKinds.Integer or ColumnKinds.Decimal or ColumnKinds.Double or ColumnKinds.Money or ColumnKinds.Boolean:
                return from == to ? null : incompatible;
            case ColumnKinds.Choice or ColumnKinds.Choices:
            {
                if (from != to) return incompatible;
                if (BulkDataUpdaterColumns.OptionSet(source) is { IsGlobal: true } a
                    && BulkDataUpdaterColumns.OptionSet(target) is { IsGlobal: true } b
                    && string.Equals(a.Name, b.Name, StringComparison.OrdinalIgnoreCase))
                {
                    return null;
                }

                var targetValues = (BulkDataUpdaterColumns.Options(target) ?? []).Select(o => o.Value).ToHashSet();
                return (BulkDataUpdaterColumns.Options(source) ?? []).All(o => targetValues.Contains(o.Value))
                    ? null
                    : "Some options of the source column do not exist in the target column.";
            }
            case ColumnKinds.DateTime:
                if (from != to) return incompatible;
                return BulkDataUpdaterColumns.DateBehavior((DateTimeAttributeMetadata)source)
                       == BulkDataUpdaterColumns.DateBehavior((DateTimeAttributeMetadata)target)
                    ? null
                    : "Dates can only be copied between columns with the same time zone behavior.";
            case ColumnKinds.Lookup:
            {
                if (from != to) return incompatible;
                var targets = ((LookupAttributeMetadata)target).Targets ?? [];
                return (((LookupAttributeMetadata)source).Targets ?? []).All(t => targets.Contains(t, StringComparer.OrdinalIgnoreCase))
                    ? null
                    : "The source column can point to tables the target column does not accept.";
            }
            default:
                return incompatible;
        }
    }

    /// <summary>The value to write for a copy, typed for the target. Integer into BigInt widens to long.</summary>
    public static object? CopyValue(object? value, AttributeMetadata target) => Plain(value) switch
    {
        int number when target is BigIntAttributeMetadata => (long)number,
        string text when text.Length == 0 => null,
        OptionSetValue option => new OptionSetValue(option.Value),
        OptionSetValueCollection options => new OptionSetValueCollection(options.Select(o => new OptionSetValue(o.Value)).ToList()),
        EntityReference reference => new EntityReference(reference.LogicalName, reference.Id),
        Money money => new Money(money.Value),
        var other => other,
    };

    // ---------------------------------------------------------------- template

    [GeneratedRegex(@"\{([^{}]*)\}")]
    private static partial Regex Placeholder();

    [GeneratedRegex(@"(Z|[+-]\d{2}:?\d{2})$", RegexOptions.IgnoreCase)]
    private static partial Regex HasOffset();

    /// <summary>The logical names a template reads, in first-seen order.</summary>
    public static List<string> TemplateColumns(string template) =>
        Placeholder().Matches(template)
            .Select(m => m.Groups[1].Value.Trim().ToLowerInvariant())
            .Distinct()
            .ToList();

    /// <summary>
    /// Replaces each <c>{column}</c> with the record's value as Dataverse formats it (choice labels, lookup names),
    /// or its plain value when there is no formatted value. An empty column becomes empty text.
    /// </summary>
    public static string? RenderTemplate(string template, Entity record)
    {
        var text = Placeholder().Replace(template, match =>
        {
            var name = match.Groups[1].Value.Trim().ToLowerInvariant();
            return DisplayText(record, name);
        });
        return text.Length == 0 ? null : text;
    }

    public static string DisplayText(Entity record, string column)
    {
        if (record.FormattedValues.TryGetValue(column, out var formatted) && formatted is not null) return formatted;
        if (!record.Attributes.TryGetValue(column, out var raw)) return "";
        return Plain(raw) switch
        {
            null => "",
            EntityReference reference => reference.Name ?? reference.Id.ToString(),
            Money money => money.Value.ToString(CultureInfo.InvariantCulture),
            OptionSetValue option => option.Value.ToString(CultureInfo.InvariantCulture),
            OptionSetValueCollection options => string.Join(";", options.Select(o => o.Value)),
            System.DateTime date => date.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture),
            IFormattable formattable => formattable.ToString(null, CultureInfo.InvariantCulture),
            var other => other.ToString() ?? "",
        };
    }

    // ---------------------------------------------------------------- compare

    /// <summary>
    /// Typed comparison for "only if changed". Money by amount, lookups by table and id, multi-select as a set,
    /// dates as the stored instant (or the date for DateOnly), text exactly. Null and empty text are both empty.
    /// </summary>
    public static bool SameValue(object? current, object? next, AttributeMetadata column)
    {
        current = Normalize(Plain(current));
        next = Normalize(Plain(next));
        if (current is null || next is null) return current is null && next is null;

        return (current, next) switch
        {
            (string a, string b) => string.Equals(a, b, StringComparison.Ordinal),
            (OptionSetValue a, OptionSetValue b) => a.Value == b.Value,
            (OptionSetValueCollection a, OptionSetValueCollection b) =>
                a.Select(o => o.Value).ToHashSet().SetEquals(b.Select(o => o.Value)),
            (EntityReference a, EntityReference b) =>
                a.Id == b.Id && string.Equals(a.LogicalName, b.LogicalName, StringComparison.OrdinalIgnoreCase),
            (Money a, Money b) => a.Value == b.Value,
            (System.DateTime a, System.DateTime b) => SameDate(a, b, column),
            (int a, long b) => a == b,
            (long a, int b) => a == b,
            _ => Equals(current, next),
        };
    }

    private static bool SameDate(System.DateTime a, System.DateTime b, AttributeMetadata column)
    {
        var behavior = column is DateTimeAttributeMetadata d ? BulkDataUpdaterColumns.DateBehavior(d) : "UserLocal";
        return behavior switch
        {
            "DateOnly" => a.Date == b.Date,
            "TimeZoneIndependent" => a.Ticks == b.Ticks,
            _ => Utc(a) == Utc(b),
        };

        static System.DateTime Utc(System.DateTime value) =>
            value.Kind == DateTimeKind.Local ? value.ToUniversalTime() : System.DateTime.SpecifyKind(value, DateTimeKind.Utc);
    }

    private static object? Normalize(object? value) => value switch
    {
        string { Length: 0 } => null,
        OptionSetValueCollection { Count: 0 } => null,
        _ => value,
    };

    private static object? Plain(object? value) => value is AliasedValue aliased ? aliased.Value : value;
}
