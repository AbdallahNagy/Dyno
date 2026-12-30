using System.Reflection;
using Dyno.Api.Tools.EarlyBound;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;
using Xunit;

namespace Dyno.Api.Tests.Tools.EarlyBound;

public sealed class EarlyBoundMetadataTests
{
    [Fact]
    public void Keeps_every_column_except_helper_columns()
    {
        var entity = Entity("account", "Account",
            Column<StringAttributeMetadata>("name", "Name"),
            Column<FileAttributeMetadata>("new_contract", "new_Contract"),
            Column<ImageAttributeMetadata>("entityimage", "EntityImage"),
            Column<LookupAttributeMetadata>("parentaccountid", "ParentAccountId"),
            Column<StringAttributeMetadata>("parentaccountidname", "ParentAccountIdName", attributeOf: "parentaccountid"));

        var table = EarlyBoundMetadata.ToTable(entity);

        Assert.Equal(
            ["name", "new_contract", "entityimage", "parentaccountid"],
            table.Columns.Select(column => column.LogicalName));
    }

    [Fact]
    public void Reads_options_from_choice_status_and_multi_select_columns()
    {
        var industry = Column<PicklistAttributeMetadata>("industrycode", "IndustryCode");
        industry.OptionSet = Options((1, "Accounting"));
        var state = Column<StateAttributeMetadata>("statecode", "StateCode");
        state.OptionSet = new OptionSetMetadata();
        state.OptionSet.Options.Add(new StateOptionMetadata { Value = 0, Label = English("Active") });
        var regions = Column<MultiSelectPicklistAttributeMetadata>("new_regions", "new_Regions");
        regions.OptionSet = Options((100000000, "North"));
        var flag = Column<BooleanAttributeMetadata>("donotemail", "DoNotEMail");

        var table = EarlyBoundMetadata.ToTable(Entity("account", "Account", industry, state, regions, flag));

        Assert.Equal("Accounting", table.Columns[0].Options![0].Label);
        Assert.Equal("Active", table.Columns[1].Options![0].Label);
        Assert.Equal(100000000, table.Columns[2].Options![0].Value);
        Assert.Null(table.Columns[3].Options);
    }

    [Fact]
    public void Code_labels_prefer_english_and_ignore_the_user_language()
    {
        var label = new Label(
            new LocalizedLabel("الحساب", 1025),
            new[] { new LocalizedLabel("Konto", 1031), new LocalizedLabel("Account", 1033), new LocalizedLabel("الحساب", 1025) });

        Assert.Equal("Account", EarlyBoundMetadata.CodeLabel(label));
    }

    [Fact]
    public void Code_labels_are_english_only()
    {
        var label = new Label(
            new LocalizedLabel("Konto", 1031),
            new[] { new LocalizedLabel("Konto", 1031), new LocalizedLabel("الحساب", 1025) });

        Assert.Null(EarlyBoundMetadata.CodeLabel(label));
        Assert.Null(EarlyBoundMetadata.CodeLabel(null));
    }

    [Fact]
    public void Display_names_without_english_fall_back_to_the_schema_name()
    {
        var column = Column<StringAttributeMetadata>("new_code", "new_Code");
        column.DisplayName = new Label(new LocalizedLabel("Kode", 1031), new[] { new LocalizedLabel("Kode", 1031) });

        var table = EarlyBoundMetadata.ToTable(Entity("account", "Account", column));

        Assert.Equal("new_Code", table.Columns[0].DisplayName);
    }

    private static Label English(string text) => new(text, 1033);

    private static OptionSetMetadata Options(params (int Value, string Label)[] items)
    {
        var set = new OptionSetMetadata();
        foreach (var (value, label) in items) set.Options.Add(new OptionMetadata(English(label), value));
        return set;
    }

    private static T Column<T>(string logicalName, string schemaName, string? attributeOf = null)
        where T : AttributeMetadata, new()
    {
        var column = new T { LogicalName = logicalName, SchemaName = schemaName, DisplayName = English(schemaName) };
        if (attributeOf is not null) Set(column, nameof(AttributeMetadata.AttributeOf), attributeOf);
        return column;
    }

    private static EntityMetadata Entity(string logicalName, string schemaName, params AttributeMetadata[] columns)
    {
        var entity = new EntityMetadata { LogicalName = logicalName, SchemaName = schemaName, DisplayName = English(schemaName) };
        Set(entity, nameof(EntityMetadata.Attributes), columns);
        return entity;
    }

    private static void Set(object target, string property, object value) =>
        target.GetType()
            .GetProperty(property, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)!
            .SetValue(target, value);
}
