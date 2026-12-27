using System.Xml.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;
using Dyno.Api.Tools.Fetch;
using Xunit;

namespace Dyno.Api.Tests.Tools.Fetch;

public sealed class FetchKeyColumnsTests
{
    private static readonly FetchTable Account = new("accountid", "name", new Dictionary<string, string>
    {
        ["accountid"] = "Account",
        ["name"] = "Account Name",
        ["createdon"] = "Created On",
        ["address1_city"] = "City",
    });

    private static string[] RootAttributes(string fetchXml) => XElement.Parse(fetchXml)
        .Element("entity")!.Elements("attribute").Select(attribute => (string)attribute.Attribute("name")!).ToArray();

    [Fact]
    public void A_record_query_shows_the_primary_column_the_id_and_created_on()
    {
        const string fetchXml = """
            <fetch top="5"><entity name="account"><attribute name="address1_city" /><attribute name="name" />
            <filter><condition attribute="statecode" operator="eq" value="0" /></filter><order attribute="name" />
            <link-entity name="contact" from="contactid" to="primarycontactid" alias="c"><attribute name="fullname" /></link-entity></entity></fetch>
            """;

        var plan = FetchKeyColumns.Apply(fetchXml, Account);

        Assert.Equal(["name", "accountid", "createdon"], plan.Columns);
        Assert.Equal(["Account Name", "Account", "Created On"], plan.Columns!.Select(column => plan.Labels[column]));
        Assert.Equal(["address1_city", "name", "accountid", "createdon"], RootAttributes(plan.FetchXml));

        // Everything but the added columns stays as the user wrote it.
        var original = XElement.Parse(fetchXml);
        var changed = XElement.Parse(plan.FetchXml);
        changed.Element("entity")!.Elements("attribute").Where(a => (string?)a.Attribute("name") is "accountid" or "createdon").Remove();
        Assert.True(XNode.DeepEquals(original, changed));
    }

    [Theory]
    [InlineData("<fetch><entity name=\"account\"><all-attributes /></entity></fetch>")]
    [InlineData("<fetch><entity name=\"account\"><attribute name=\"name\" /><attribute name=\"accountid\" /><attribute name=\"createdon\" /></entity></fetch>")]
    public void A_query_that_already_has_the_columns_runs_unchanged(string fetchXml)
    {
        var plan = FetchKeyColumns.Apply(fetchXml, Account);

        Assert.Equal(fetchXml, plan.FetchXml);
        Assert.Equal(["name", "accountid", "createdon"], plan.Columns);
    }

    [Fact]
    public void An_aliased_column_is_read_from_its_alias()
    {
        var plan = FetchKeyColumns.Apply("<fetch><entity name=\"account\"><attribute name=\"name\" alias=\"title\" /></entity></fetch>", Account);

        Assert.Equal(["title", "accountid", "createdon"], plan.Columns);
        Assert.Equal("Account Name", plan.Labels["title"]);
        Assert.Equal(["name", "accountid", "createdon"], RootAttributes(plan.FetchXml));
    }

    [Theory]
    [InlineData("<fetch aggregate=\"true\"><entity name=\"account\"><attribute name=\"accountid\" alias=\"total\" aggregate=\"count\" /></entity></fetch>")]
    [InlineData("<fetch distinct=\"true\"><entity name=\"account\"><attribute name=\"address1_city\" /></entity></fetch>")]
    public void Totals_and_distinct_values_keep_their_own_columns(string fetchXml)
    {
        var plan = FetchKeyColumns.Apply(fetchXml, Account);

        Assert.Equal(fetchXml, plan.FetchXml);
        Assert.Null(plan.Columns);
        Assert.Equal("City", plan.Labels["address1_city"]);
    }

    [Fact]
    public void A_distinct_query_with_the_id_still_returns_records()
    {
        var plan = FetchKeyColumns.Apply(
            "<fetch distinct=\"true\"><entity name=\"account\"><attribute name=\"accountid\" /></entity></fetch>", Account);

        Assert.Equal(["name", "accountid", "createdon"], plan.Columns);
    }

    [Fact]
    public void Columns_a_table_does_not_have_are_left_out()
    {
        var table = new FetchTable("teammembershipid", null, new Dictionary<string, string> { ["teammembershipid"] = "teammembershipid" });

        var plan = FetchKeyColumns.Apply("<fetch><entity name=\"teammembership\"><no-attrs /></entity></fetch>", table);

        Assert.Equal(["teammembershipid"], plan.Columns);
        Assert.DoesNotContain("no-attrs", plan.FetchXml);
    }

    [Fact]
    public void Headers_fall_back_to_the_logical_name()
    {
        var named = new StringAttributeMetadata { LogicalName = "name", DisplayName = new Label(new LocalizedLabel("Account Name", 1033), Array.Empty<LocalizedLabel>()) };
        var unnamed = new StringAttributeMetadata { LogicalName = "createdon" };
        var metadata = new EntityMetadata { LogicalName = "account" };
        typeof(EntityMetadata).GetProperty(nameof(EntityMetadata.Attributes))!.SetValue(metadata, new AttributeMetadata[] { named, unnamed });

        var labels = FetchKeyColumns.FromMetadata(metadata).Labels;

        Assert.Equal("Account Name", labels["name"]);
        Assert.Equal("createdon", labels["createdon"]);
    }

    [Fact]
    public void The_projection_returns_only_the_chosen_columns_in_order()
    {
        var id = Guid.Parse("11111111-1111-1111-1111-111111111111");
        var account = new Entity("account", id) { ["accountid"] = id, ["address1_city"] = "Cairo", ["name"] = "Contoso" };

        var projection = FetchResultProjector.Project([account], FetchValueModes.Raw, ["name", "accountid", "createdon"]);

        Assert.Equal(["name", "accountid", "createdon"], projection.Columns);
        Assert.Equal(["name", "accountid", "createdon"], projection.Records[0].Keys);
        Assert.Equal("Contoso", projection.Records[0]["name"]);
        Assert.Null(projection.Records[0]["createdon"]);
        Assert.Equal(id.ToString(), projection.RecordIds[0]);
    }
}
