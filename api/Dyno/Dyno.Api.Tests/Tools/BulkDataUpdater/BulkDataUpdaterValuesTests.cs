using System.Text.Json;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;
using Dyno.Api.Tools.BulkDataUpdater;
using Xunit;

namespace Dyno.Api.Tests.Tools.BulkDataUpdater;

public sealed class BulkDataUpdaterColumnsTests
{
    [Fact]
    public void Columns_are_typed_by_metadata_class_not_attribute_type()
    {
        Assert.Equal("choices", BulkDataUpdaterColumns.Kind(Meta.Choices("tags", 1)));
        Assert.Equal("choice", BulkDataUpdaterColumns.Kind(Meta.Choice("industrycode", null, 1)));
        Assert.Equal("bigint", BulkDataUpdaterColumns.Kind(Meta.BigInt("n")));
        Assert.Equal("lookup", BulkDataUpdaterColumns.Kind(Meta.Lookup("parentaccountid", "account")));
        Assert.Equal("other", BulkDataUpdaterColumns.Kind(Meta.Owner()));
        Assert.Equal("other", BulkDataUpdaterColumns.Kind(Meta.Column(new ImageAttributeMetadata(), "entityimage")));
    }

    [Fact]
    public void Multi_select_choices_carry_their_options()
    {
        var dto = BulkDataUpdaterColumns.ToDto(Meta.Choices("tags", 10, 20));

        Assert.Equal([10, 20], dto.Options!.Select(o => o.Value).ToArray());
        Assert.True(dto.Updatable);
    }

    [Fact]
    public void Owner_status_primary_id_and_read_only_columns_are_not_change_targets()
    {
        Assert.False(BulkDataUpdaterColumns.IsUpdatable(Meta.Owner()));
        Assert.False(BulkDataUpdaterColumns.IsUpdatable(Meta.PrimaryId("accountid")));
        Assert.False(BulkDataUpdaterColumns.IsUpdatable(Meta.State((0, "Active"))));
        Assert.False(BulkDataUpdaterColumns.IsUpdatable(Meta.Status((1, 0, "Active"))));
        Assert.False(BulkDataUpdaterColumns.IsUpdatable(Meta.Column(Meta.Text("x"), "x", updatable: false)));
        Assert.True(BulkDataUpdaterColumns.IsUpdatable(Meta.Text("name")));
    }

    [Fact]
    public void Date_columns_report_behavior_and_format()
    {
        var dto = BulkDataUpdaterColumns.ToDto(Meta.Date("startdate", "DateOnly", DateTimeFormat.DateOnly));

        Assert.Equal("DateOnly", dto.DateBehavior);
        Assert.Equal("DateOnly", dto.DateFormat);
    }
}

public sealed class BulkDataUpdaterValuesTests
{
    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement.Clone();

    [Fact]
    public void Big_integers_above_int_max_are_kept_as_long()
    {
        var result = BulkDataUpdaterValues.FromJson(Json("\"9007199254740993\""), Meta.BigInt("n"));

        Assert.Null(result.Error);
        Assert.Equal(9007199254740993L, result.Value);
    }

    [Fact]
    public void Date_only_values_are_sent_at_midnight_without_conversion()
    {
        var result = BulkDataUpdaterValues.FromJson(Json("\"2026-03-01\""), Meta.Date("d", "DateOnly", DateTimeFormat.DateOnly));

        var date = Assert.IsType<DateTime>(result.Value);
        Assert.Equal(new DateTime(2026, 3, 1), date);
        Assert.Equal(DateTimeKind.Unspecified, date.Kind);
        Assert.NotNull(BulkDataUpdaterValues.FromJson(Json("\"2026-03-01T10:00:00Z\""), Meta.Date("d", "DateOnly")).Error);
    }

    [Fact]
    public void User_local_values_need_an_offset_and_are_sent_as_utc()
    {
        var column = Meta.Date("d", "UserLocal");
        var result = BulkDataUpdaterValues.FromJson(Json("\"2026-03-01T10:00:00+02:00\""), column);

        var date = Assert.IsType<DateTime>(result.Value);
        Assert.Equal(new DateTime(2026, 3, 1, 8, 0, 0), date);
        Assert.Equal(DateTimeKind.Utc, date.Kind);
        Assert.NotNull(BulkDataUpdaterValues.FromJson(Json("\"2026-03-01T10:00\""), column).Error);
    }

    [Fact]
    public void Time_zone_independent_values_are_sent_as_given()
    {
        var result = BulkDataUpdaterValues.FromJson(Json("\"2026-03-01T10:30\""), Meta.Date("d", "TimeZoneIndependent"));

        Assert.Equal(new DateTime(2026, 3, 1, 10, 30, 0), result.Value);
    }

    [Fact]
    public void Dates_before_1753_are_rejected()
    {
        Assert.NotNull(BulkDataUpdaterValues.FromJson(Json("\"1700-01-01\""), Meta.Date("d", "DateOnly")).Error);
    }

    [Fact]
    public void Lookups_must_point_to_one_of_the_column_targets()
    {
        var column = Meta.Lookup("customerid", "account", "contact");
        var id = Guid.NewGuid();

        var ok = BulkDataUpdaterValues.FromJson(Json($$"""{"id":"{{id}}","logicalName":"contact"}"""), column);
        var bad = BulkDataUpdaterValues.FromJson(Json($$"""{"id":"{{id}}","logicalName":"lead"}"""), column);

        var reference = Assert.IsType<EntityReference>(ok.Value);
        Assert.Equal("contact", reference.LogicalName);
        Assert.Equal(id, reference.Id);
        Assert.NotNull(bad.Error);
    }

    [Fact]
    public void Limits_are_checked_before_sending()
    {
        Assert.NotNull(BulkDataUpdaterValues.FromJson(Json("\"abcdef\""), Meta.Text("t", 5)).Error);
        Assert.NotNull(BulkDataUpdaterValues.FromJson(Json("101"), Meta.Integer("i", 0, 100)).Error);
        Assert.NotNull(BulkDataUpdaterValues.FromJson(Json("1.234"), Meta.Decimal("d", 2)).Error);
        Assert.Null(BulkDataUpdaterValues.FromJson(Json("1.23"), Meta.Decimal("d", 2)).Error);
        Assert.NotNull(BulkDataUpdaterValues.FromJson(Json("9"), Meta.Choice("c", null, 1, 2)).Error);
        Assert.NotNull(BulkDataUpdaterValues.FromJson(Json("[1, 9]"), Meta.Choices("c", 1, 2)).Error);
        Assert.NotNull(BulkDataUpdaterValues.FromJson(Json("\"\""), Meta.Text("t")).Error);
    }

    [Fact]
    public void Money_and_choices_are_typed()
    {
        Assert.Equal(12.5m, Assert.IsType<Money>(BulkDataUpdaterValues.FromJson(Json("12.5"), Meta.Money("m")).Value).Value);
        var options = Assert.IsType<OptionSetValueCollection>(BulkDataUpdaterValues.FromJson(Json("[20, 10, 20]"), Meta.Choices("c", 10, 20)).Value);
        Assert.Equal([20, 10], options.Select(o => o.Value).ToArray());
        Assert.Equal(true, BulkDataUpdaterValues.FromJson(Json("true"), Meta.Boolean("b")).Value);
    }

    [Theory]
    [InlineData("text", "memo", true)]
    [InlineData("memo", "text", true)]
    [InlineData("integer", "bigint", true)]
    [InlineData("bigint", "integer", false)]
    [InlineData("text", "integer", false)]
    [InlineData("money", "money", true)]
    public void Copy_compatibility_follows_the_type_matrix(string from, string to, bool allowed)
    {
        AttributeMetadata Make(string kind, string name) => kind switch
        {
            "text" => Meta.Text(name),
            "memo" => Meta.Memo(name),
            "integer" => Meta.Integer(name),
            "bigint" => Meta.BigInt(name),
            "money" => Meta.Money(name),
            _ => throw new ArgumentOutOfRangeException(nameof(kind)),
        };

        Assert.Equal(allowed, BulkDataUpdaterValues.CopyProblem(Make(from, "source"), Make(to, "target")) is null);
    }

    [Fact]
    public void Choices_copy_only_when_every_source_option_exists_in_the_target()
    {
        Assert.Null(BulkDataUpdaterValues.CopyProblem(Meta.Choice("a", null, 1, 2), Meta.Choice("b", null, 1, 2, 3)));
        Assert.NotNull(BulkDataUpdaterValues.CopyProblem(Meta.Choice("a", null, 1, 4), Meta.Choice("b", null, 1, 2)));
        Assert.Null(BulkDataUpdaterValues.CopyProblem(Meta.Choice("a", "shared", 1, 4), Meta.Choice("b", "shared", 1, 2)));
    }

    [Fact]
    public void Dates_copy_only_between_the_same_behavior_and_lookups_between_compatible_targets()
    {
        Assert.NotNull(BulkDataUpdaterValues.CopyProblem(Meta.Date("a", "UserLocal"), Meta.Date("b", "DateOnly")));
        Assert.Null(BulkDataUpdaterValues.CopyProblem(Meta.Date("a", "DateOnly"), Meta.Date("b", "DateOnly")));
        Assert.Null(BulkDataUpdaterValues.CopyProblem(Meta.Lookup("a", "account"), Meta.Lookup("b", "account", "contact")));
        Assert.NotNull(BulkDataUpdaterValues.CopyProblem(Meta.Lookup("a", "account", "contact"), Meta.Lookup("b", "account")));
        Assert.NotNull(BulkDataUpdaterValues.CopyProblem(Meta.Text("a"), Meta.Text("a")));
    }

    [Fact]
    public void Templates_use_formatted_values_and_empty_text_for_missing_columns()
    {
        var record = new Entity("contact", Guid.NewGuid())
        {
            ["firstname"] = "Ada",
            ["lastname"] = "Lovelace",
            ["parentcustomerid"] = new EntityReference("account", Guid.NewGuid()) { Name = "Contoso" },
            ["industrycode"] = new OptionSetValue(3),
        };
        record.FormattedValues["industrycode"] = "Retail";

        var text = BulkDataUpdaterValues.RenderTemplate("{firstname} {LastName} at {parentcustomerid} ({industrycode}){middlename}", record);

        Assert.Equal("Ada Lovelace at Contoso (Retail)", text);
        Assert.Equal(["firstname", "lastname"], BulkDataUpdaterValues.TemplateColumns("{firstname} {lastname} {firstname}"));
        Assert.Null(BulkDataUpdaterValues.RenderTemplate("{middlename}", record));
    }

    [Fact]
    public void Only_if_changed_compares_typed_values()
    {
        var lookup = Meta.Lookup("parentaccountid", "account");
        var id = Guid.NewGuid();
        Assert.True(BulkDataUpdaterValues.SameValue(new EntityReference("account", id), new EntityReference("ACCOUNT", id), lookup));
        Assert.False(BulkDataUpdaterValues.SameValue(new EntityReference("account", id), new EntityReference("account", Guid.NewGuid()), lookup));
        Assert.True(BulkDataUpdaterValues.SameValue(new Money(1.50m), new Money(1.5m), Meta.Money("m")));
        Assert.True(BulkDataUpdaterValues.SameValue(
            new OptionSetValueCollection([new OptionSetValue(1), new OptionSetValue(2)]),
            new OptionSetValueCollection([new OptionSetValue(2), new OptionSetValue(1)]),
            Meta.Choices("c", 1, 2)));
        Assert.False(BulkDataUpdaterValues.SameValue("Name", "name", Meta.Text("t")));
        Assert.True(BulkDataUpdaterValues.SameValue(null, "", Meta.Text("t")));
        Assert.True(BulkDataUpdaterValues.SameValue(
            new DateTime(2026, 3, 1, 0, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 3, 1),
            Meta.Date("d", "DateOnly")));
        Assert.False(BulkDataUpdaterValues.SameValue(
            new DateTime(2026, 3, 1, 8, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 3, 1, 9, 0, 0, DateTimeKind.Utc),
            Meta.Date("d", "UserLocal")));
    }
}

public sealed class BulkDataUpdaterStatusTests
{
    [Theory]
    [InlineData("opportunity", 1, "Won", true)]
    [InlineData("opportunity", 2, "Lost", true)]
    [InlineData("opportunity", 0, "Open", false)]
    [InlineData("lead", 1, "Qualified", true)]
    [InlineData("lead", 2, "Disqualified", false)]
    [InlineData("incident", 1, "Resolved", true)]
    [InlineData("incident", 2, "Cancelled", false)]
    [InlineData("quote", 2, "Won", true)]
    [InlineData("quote", 3, "Closed", true)]
    [InlineData("quote", 1, "Active", false)]
    [InlineData("salesorder", 3, "Fulfilled", true)]
    [InlineData("salesorder", 2, "Canceled", true)]
    [InlineData("account", 1, "Inactive", false)]
    public void Only_the_close_and_qualify_states_are_blocked(string entity, int value, string name, bool blocked)
    {
        Assert.Equal(blocked, BulkDataUpdaterStatus.IsBlocked(entity, value, name));
    }

    [Fact]
    public void Status_reasons_are_grouped_under_their_state()
    {
        var states = BulkDataUpdaterStatus.States("account", [Meta.State((0, "Active"), (1, "Inactive")), Meta.Status((1, 0, "Active"), (2, 1, "Inactive"), (3, 1, "Closed"))]);

        Assert.Equal([1], states[0].Reasons.Select(r => r.Value).ToArray());
        Assert.Equal([2, 3], states[1].Reasons.Select(r => r.Value).ToArray());
        Assert.All(states, s => Assert.False(s.Blocked));
    }
}
