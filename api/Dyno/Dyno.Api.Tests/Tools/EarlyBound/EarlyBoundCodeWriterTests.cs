using Dyno.Api.Tools.EarlyBound;
using Xunit;

namespace Dyno.Api.Tests.Tools.EarlyBound;

public sealed class EarlyBoundCodeWriterTests
{
    private static EarlyBoundTable Account() => new(
        "account",
        "Account",
        "Account",
        [
            new EarlyBoundColumn("name", "Name", "Account Name"),
            new EarlyBoundColumn("accountid", "AccountId", "Account"),
            new EarlyBoundColumn("new_contract", "new_Contract", "Contract"),
            new EarlyBoundColumn(
                "industrycode",
                "IndustryCode",
                "Industry",
                [new EarlyBoundOption(2, "Agriculture & Food"), new EarlyBoundOption(1, "Accounting")]),
        ]);

    [Fact]
    public void Writes_a_static_class_of_logical_names_per_table()
    {
        var code = EarlyBoundCodeWriter.Write("Contoso.Model", [Account()]);

        Assert.Contains("namespace Contoso.Model", code);
        Assert.Contains("/// <summary>Account</summary>\n    public static partial class Account\n", code);
        Assert.Contains("public const string EntityLogicalName = \"account\";", code);
        Assert.Contains("public static class Fields", code);
        Assert.Contains("/// <summary>Account Name</summary>\n            public const string Name = \"name\";", code);
        Assert.Contains("public const string new_Contract = \"new_contract\";", code);
    }

    [Fact]
    public void Has_no_sdk_types_or_assembly_attributes()
    {
        var code = EarlyBoundCodeWriter.Write("Contoso.Model", [Account()]);

        Assert.DoesNotContain("using ", code);
        Assert.DoesNotContain("[assembly:", code);
        Assert.DoesNotContain(": Entity", code);
        Assert.DoesNotContain("get ", code);
    }

    [Fact]
    public void Writes_choices_as_nested_enums_sorted_by_value()
    {
        var code = EarlyBoundCodeWriter.Write("Contoso.Model", [Account()]);

        Assert.Contains("/// <summary>Industry</summary>\n        public enum IndustryCode\n", code);
        var accounting = code.IndexOf("Accounting = 1,", StringComparison.Ordinal);
        var agriculture = code.IndexOf("AgricultureFood = 2,", StringComparison.Ordinal);
        Assert.True(accounting > 0 && agriculture > accounting);
    }

    [Fact]
    public void Header_records_namespace_and_sorted_tables_for_regeneration()
    {
        var contact = new EarlyBoundTable("contact", "Contact", "Contact", []);
        var code = EarlyBoundCodeWriter.Write("Contoso.Model", [contact, Account()]);

        Assert.Contains("\n// Namespace: Contoso.Model\n", code);
        Assert.Contains("\n// Tables: account, contact\n", code);
    }

    [Fact]
    public void Output_is_the_same_whatever_order_the_metadata_arrives_in()
    {
        var contact = new EarlyBoundTable("contact", "Contact", "Contact", []);
        var account = Account();
        var reversed = account with { Columns = account.Columns.Reverse().ToList() };

        Assert.Equal(
            EarlyBoundCodeWriter.Write("Contoso.Model", [account, contact]),
            EarlyBoundCodeWriter.Write("Contoso.Model", [contact, reversed]));
        Assert.DoesNotContain("\r", EarlyBoundCodeWriter.Write("Contoso.Model", [account]));
    }

    [Fact]
    public void Renames_names_that_would_not_compile()
    {
        var table = new EarlyBoundTable(
            "new_item",
            "new_Item",
            "Item",
            [
                new EarlyBoundColumn("new_fields", "Fields", "Fields"),
                new EarlyBoundColumn("new_class", "class", "Keyword"),
                new EarlyBoundColumn("new_1st", "1st", "First"),
                new EarlyBoundColumn("new_item", "new_Item", "Same as table", [new EarlyBoundOption(1, "One")]),
                new EarlyBoundColumn("new_state", "EntityLogicalName", "Clashes", [new EarlyBoundOption(1, "On")]),
            ]);

        var code = EarlyBoundCodeWriter.Write("Contoso.Model", [table]);

        Assert.Contains("public const string Fields2 = \"new_fields\";", code);
        Assert.Contains("public const string class_ = \"new_class\";", code);
        Assert.Contains("public const string _1st = \"new_1st\";", code);
        Assert.Contains("public const string new_Item = \"new_item\";", code);
        Assert.Contains("public enum new_Item2", code);
        Assert.Contains("public enum EntityLogicalName2", code);
    }

    [Fact]
    public void Renames_table_classes_that_clash()
    {
        var code = EarlyBoundCodeWriter.Write("Contoso.Model",
        [
            new EarlyBoundTable("new_fields", "Fields", "Fields", []),
            new EarlyBoundTable("new_a", "new_A", "A", []),
            new EarlyBoundTable("new_a2", "new-A", "A2", []),
        ]);

        Assert.Contains("public static partial class Fields2", code);
        Assert.Contains("public static partial class new_A\n", code);
        Assert.Contains("public static partial class new_A2\n", code);
    }

    [Fact]
    public void Names_enum_members_from_labels_and_keeps_every_value()
    {
        var table = new EarlyBoundTable("new_item", "new_Item", "Item",
        [
            new EarlyBoundColumn("new_kind", "new_Kind", "Kind",
            [
                new EarlyBoundOption(-1, ""),
                new EarlyBoundOption(1, "Same"),
                new EarlyBoundOption(2, "Same"),
                new EarlyBoundOption(3, "2nd choice"),
                new EarlyBoundOption(4, "العربية"),
                new EarlyBoundOption(5, "new_Kind"),
            ]),
        ]);

        var code = EarlyBoundCodeWriter.Write("Contoso.Model", [table]);

        Assert.Contains("ValueMinus1 = -1,", code);
        Assert.Contains("Same = 1,", code);
        Assert.Contains("Same_2 = 2,", code);
        Assert.Contains("_2ndChoice = 3,", code);
        Assert.Contains("Value4 = 4,", code);
        Assert.Contains("NewKind = 5,", code);
    }

    [Fact]
    public void Escapes_display_names_in_doc_comments()
    {
        var table = new EarlyBoundTable("new_item", "new_Item", "R&D <items>", []);

        var code = EarlyBoundCodeWriter.Write("Contoso.Model", [table]);

        Assert.Contains("/// <summary>R&amp;D &lt;items&gt;</summary>", code);
    }

    [Theory]
    [InlineData("Contoso.Model", true)]
    [InlineData("Contoso", true)]
    [InlineData("_Contoso.V2", true)]
    [InlineData("Contoso..Model", false)]
    [InlineData("Contoso.class", false)]
    [InlineData("1Contoso", false)]
    [InlineData("Contoso Model", false)]
    public void Validates_namespaces(string value, bool expected) =>
        Assert.Equal(expected, EarlyBoundCodeWriter.IsValidNamespace(value));

    [Fact]
    public void Normalizes_requested_tables()
    {
        Assert.Equal(
            ["account", "contact"],
            EarlyBoundEndpoints.NormalizeTables([" Contact", "account", "", "ACCOUNT"]));
    }
}
