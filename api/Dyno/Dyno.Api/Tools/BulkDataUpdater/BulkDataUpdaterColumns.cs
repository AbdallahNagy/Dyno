using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;

namespace Dyno.Api.Tools.BulkDataUpdater;

/// <summary>Column kinds the tool can read, compare and write. Anything else is "other".</summary>
public static class ColumnKinds
{
    public const string Text = "text";
    public const string Memo = "memo";
    public const string Integer = "integer";
    public const string BigInt = "bigint";
    public const string Decimal = "decimal";
    public const string Double = "double";
    public const string Money = "money";
    public const string Boolean = "boolean";
    public const string Choice = "choice";
    public const string Choices = "choices";
    public const string DateTime = "datetime";
    public const string Lookup = "lookup";
    public const string State = "state";
    public const string Status = "status";
    public const string Other = "other";
}

public sealed class OptionDto
{
    public int Value { get; init; }
    public string Label { get; init; } = "";
}

/// <summary>One column as the renderer sees it: kind, limits and whether it can be a change target.</summary>
public sealed class ColumnDto
{
    public required string LogicalName { get; init; }
    public string DisplayName { get; init; } = "";
    public string Kind { get; init; } = ColumnKinds.Other;
    public bool Updatable { get; init; }
    public bool IsSecured { get; init; }
    public int? MaxLength { get; init; }
    public double? MinValue { get; init; }
    public double? MaxValue { get; init; }
    public int? Precision { get; init; }
    public List<OptionDto>? Options { get; init; }
    /// <summary>The global choice name, when the column uses one.</summary>
    public string? OptionSetName { get; init; }
    public string[]? Targets { get; init; }
    /// <summary>UserLocal, DateOnly or TimeZoneIndependent.</summary>
    public string? DateBehavior { get; init; }
    /// <summary>DateOnly or DateAndTime.</summary>
    public string? DateFormat { get; init; }
}

/// <summary>
/// Reads attribute metadata by its metadata class, never by <c>AttributeType</c>: multi-select choice,
/// image and file columns all report <c>Virtual</c> there.
/// </summary>
public static class BulkDataUpdaterColumns
{
    /// <summary>Writing these assigns the record or is not allowed. Assign is not part of this tool.</summary>
    private static readonly HashSet<string> OwnerColumns =
        new(StringComparer.OrdinalIgnoreCase) { "ownerid", "owninguser", "owningteam", "owningbusinessunit" };

    public static string Kind(AttributeMetadata attribute) => attribute switch
    {
        MultiSelectPicklistAttributeMetadata => ColumnKinds.Choices,
        StringAttributeMetadata => ColumnKinds.Text,
        MemoAttributeMetadata => ColumnKinds.Memo,
        IntegerAttributeMetadata => ColumnKinds.Integer,
        BigIntAttributeMetadata => ColumnKinds.BigInt,
        DecimalAttributeMetadata => ColumnKinds.Decimal,
        DoubleAttributeMetadata => ColumnKinds.Double,
        MoneyAttributeMetadata => ColumnKinds.Money,
        BooleanAttributeMetadata => ColumnKinds.Boolean,
        StateAttributeMetadata => ColumnKinds.State,
        StatusAttributeMetadata => ColumnKinds.Status,
        PicklistAttributeMetadata => ColumnKinds.Choice,
        DateTimeAttributeMetadata => ColumnKinds.DateTime,
        LookupAttributeMetadata lookup when lookup.AttributeType is AttributeTypeCode.Lookup or AttributeTypeCode.Customer
            => ColumnKinds.Lookup,
        _ => ColumnKinds.Other,
    };

    /// <summary>
    /// A column can be a change target when Dataverse allows updates and the tool can write its type.
    /// Status columns go through Set status, and owner columns would assign the record.
    /// </summary>
    public static bool IsUpdatable(AttributeMetadata attribute)
    {
        if (attribute.IsValidForUpdate != true || attribute.IsPrimaryId == true || attribute.AttributeOf is not null)
            return false;
        if (OwnerColumns.Contains(attribute.LogicalName)) return false;
        var kind = Kind(attribute);
        return kind is not (ColumnKinds.Other or ColumnKinds.State or ColumnKinds.Status);
    }

    public static IEnumerable<AttributeMetadata> Readable(IEnumerable<AttributeMetadata> attributes) =>
        attributes.Where(a => a.AttributeOf is null && !string.IsNullOrEmpty(a.LogicalName));

    public static ColumnDto ToDto(AttributeMetadata attribute)
    {
        var kind = Kind(attribute);
        return new ColumnDto
        {
            LogicalName = attribute.LogicalName,
            DisplayName = Label(attribute.DisplayName) ?? attribute.LogicalName,
            Kind = kind,
            Updatable = IsUpdatable(attribute),
            IsSecured = attribute.IsSecured == true,
            MaxLength = MaxLength(attribute),
            MinValue = MinValue(attribute),
            MaxValue = MaxValue(attribute),
            Precision = Precision(attribute),
            Options = Options(attribute)?.ToList(),
            OptionSetName = OptionSet(attribute) is { IsGlobal: true } global ? global.Name : null,
            Targets = attribute is LookupAttributeMetadata lookup && kind == ColumnKinds.Lookup ? lookup.Targets : null,
            DateBehavior = attribute is DateTimeAttributeMetadata behavior ? DateBehavior(behavior) : null,
            DateFormat = attribute is DateTimeAttributeMetadata format ? DateFormat(format) : null,
        };
    }

    public static int? MaxLength(AttributeMetadata attribute) => attribute switch
    {
        StringAttributeMetadata s => s.MaxLength,
        MemoAttributeMetadata m => m.MaxLength,
        _ => null,
    };

    public static double? MinValue(AttributeMetadata attribute) => attribute switch
    {
        IntegerAttributeMetadata i => i.MinValue,
        DecimalAttributeMetadata d => d.MinValue is { } v ? (double)v : null,
        DoubleAttributeMetadata d => d.MinValue,
        MoneyAttributeMetadata m => m.MinValue,
        _ => null,
    };

    public static double? MaxValue(AttributeMetadata attribute) => attribute switch
    {
        IntegerAttributeMetadata i => i.MaxValue,
        DecimalAttributeMetadata d => d.MaxValue is { } v ? (double)v : null,
        DoubleAttributeMetadata d => d.MaxValue,
        MoneyAttributeMetadata m => m.MaxValue,
        _ => null,
    };

    /// <summary>Decimal places allowed. Money that takes its precision from the currency or the org allows up to 4.</summary>
    public static int? Precision(AttributeMetadata attribute) => attribute switch
    {
        DecimalAttributeMetadata d => d.Precision,
        DoubleAttributeMetadata d => d.Precision,
        MoneyAttributeMetadata m => m.PrecisionSource is null or 0 ? m.Precision ?? 4 : 4,
        _ => null,
    };

    public static string DateBehavior(DateTimeAttributeMetadata attribute) =>
        attribute.DateTimeBehavior?.Value switch
        {
            "DateOnly" => "DateOnly",
            "TimeZoneIndependent" => "TimeZoneIndependent",
            _ => "UserLocal",
        };

    public static string DateFormat(DateTimeAttributeMetadata attribute) =>
        attribute.Format == Microsoft.Xrm.Sdk.Metadata.DateTimeFormat.DateOnly ? "DateOnly" : "DateAndTime";

    public static OptionSetMetadataBase? OptionSet(AttributeMetadata attribute) =>
        attribute is EnumAttributeMetadata e ? e.OptionSet : null;

    public static IEnumerable<OptionDto>? Options(AttributeMetadata attribute)
    {
        if (attribute is BooleanAttributeMetadata boolean)
        {
            return
            [
                new OptionDto { Value = 1, Label = Label(boolean.OptionSet?.TrueOption?.Label) ?? "Yes" },
                new OptionDto { Value = 0, Label = Label(boolean.OptionSet?.FalseOption?.Label) ?? "No" },
            ];
        }

        if (OptionSet(attribute) is not OptionSetMetadata options) return null;
        return options.Options
            .Where(o => o.Value is not null)
            .Select(o => new OptionDto { Value = o.Value!.Value, Label = Label(o.Label) ?? o.Value!.Value.ToString() });
    }

    public static string? Label(Label? label)
    {
        var text = label?.UserLocalizedLabel?.Label ?? label?.LocalizedLabels?.FirstOrDefault()?.Label;
        return string.IsNullOrWhiteSpace(text) ? null : text;
    }
}
