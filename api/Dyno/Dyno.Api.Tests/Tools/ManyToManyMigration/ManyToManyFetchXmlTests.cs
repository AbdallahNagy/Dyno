using System.Xml.Linq;
using Dyno.Api.Tools.ManyToManyMigration;
using Xunit;

namespace Dyno.Api.Tests.Tools.ManyToManyMigration;

public sealed class ManyToManyFetchXmlTests
{
    private static readonly ManyToManyRelationshipInfo Roles = new(
        "systemuserroles_association",
        new SideInfo("systemuser", "User", "systemuserid", "fullname"),
        new SideInfo("role", "Security Role", "roleid", "name"),
        "systemuserroles",
        "systemuserid",
        "roleid",
        IsCustom: false,
        IsManaged: true);

    private static readonly ManyToManyRelationshipInfo Self = new(
        "contact_contact",
        new SideInfo("contact", "Contact", "contactid", "fullname"),
        new SideInfo("contact", "Contact", "contactid", "fullname"),
        "contact_contact",
        "contactidone",
        "contactidtwo",
        IsCustom: true,
        IsManaged: false);

    private const string UserFilter =
        "<filter><condition attribute=\"fullname\" operator=\"eq\" value=\"Ada\" /></filter>";

    [Fact]
    public void No_filters_reads_only_the_intersect_ids()
    {
        Assert.Equal(
            "<fetch><entity name=\"systemuserroles\"><attribute name=\"systemuserid\" /><attribute name=\"roleid\" /></entity></fetch>",
            ManyToManyFetchXml.BuildPairs(Roles, null, null));
    }

    [Fact]
    public void Filter_on_side_1_adds_an_inner_link()
    {
        var xml = ManyToManyFetchXml.BuildPairs(Roles, UserFilter, null);
        Assert.Contains("alias=\"e1\"", xml);
        Assert.Contains("to=\"systemuserid\"", xml);
        Assert.Contains(UserFilter, xml);
        Assert.DoesNotContain("alias=\"e2\"", xml);
    }

    [Fact]
    public void Filter_on_side_2_adds_an_inner_link()
    {
        var xml = ManyToManyFetchXml.BuildPairs(Roles, null, "<filter><condition attribute=\"name\" operator=\"eq\" value=\"Admin\" /></filter>");
        Assert.Contains("alias=\"e2\"", xml);
        Assert.Contains("to=\"roleid\"", xml);
        Assert.DoesNotContain("alias=\"e1\"", xml);
    }

    [Fact]
    public void Filters_on_both_sides_add_both_links()
    {
        var xml = ManyToManyFetchXml.BuildPairs(
            Roles,
            UserFilter,
            "<filter><condition attribute=\"name\" operator=\"eq\" value=\"Admin\" /></filter>");
        Assert.Contains("alias=\"e1\"", xml);
        Assert.Contains("alias=\"e2\"", xml);
    }

    [Fact]
    public void Full_fetch_xml_filter_is_reduced_to_its_filter()
    {
        var xml = ManyToManyFetchXml.BuildPairs(
            Roles,
            """
            <fetch>
              <entity name="systemuser">
                <attribute name="fullname" />
                <filter type="and">
                  <condition attribute="fullname" operator="eq" value="Ada" />
                </filter>
              </entity>
            </fetch>
            """,
            null);
        Assert.Contains("<filter type=\"and\"><condition attribute=\"fullname\" operator=\"eq\" value=\"Ada\" /></filter>", xml);
        Assert.DoesNotContain("<attribute name=\"fullname\" />", xml);
    }

    [Fact]
    public void Nested_link_entity_is_cleaned_of_columns_and_order()
    {
        var xml = ManyToManyFetchXml.BuildPairs(
            Roles,
            """
            <link-entity name="businessunit" from="businessunitid" to="businessunitid" alias="bu">
              <attribute name="name" />
              <order attribute="name" />
              <filter><condition attribute="name" operator="eq" value="HQ" /></filter>
            </link-entity>
            """,
            null);
        Assert.Contains("name=\"businessunit\"", xml);
        Assert.DoesNotContain("<attribute name=\"name\" />", xml);
        Assert.DoesNotContain("<order", xml);
        Assert.Contains("HQ", xml);
    }

    [Fact]
    public void Self_referential_links_use_aliases_and_intersect_attributes()
    {
        var xml = ManyToManyFetchXml.BuildPairs(Self, UserFilter, UserFilter, includeNames: true);
        Assert.Contains("to=\"contactidone\"", xml);
        Assert.Contains("to=\"contactidtwo\"", xml);
        Assert.Contains("alias=\"e1\"", xml);
        Assert.Contains("alias=\"e2\"", xml);
        Assert.Equal(2, XElement.Parse(xml).Descendants("link-entity").Count(e => (string?)e.Attribute("name") == "contact"));
    }

    [Fact]
    public void Preview_adds_primary_names()
    {
        var xml = ManyToManyFetchXml.BuildPairs(Roles, null, null, includeNames: true);
        Assert.Contains("alias=\"e1name\"", xml);
        Assert.Contains("name=\"fullname\"", xml);
        Assert.Contains("alias=\"e2name\"", xml);
        Assert.Contains("name=\"name\"", xml);
    }

    [Fact]
    public void Invalid_filter_throws()
    {
        Assert.Throws<ArgumentException>(() => ManyToManyFetchXml.ParseFilter("<nope />", "systemuser"));
        Assert.Throws<ArgumentException>(() =>
            ManyToManyFetchXml.ParseFilter("<fetch><entity name=\"account\"><filter /></entity></fetch>", "systemuser"));
    }
}
