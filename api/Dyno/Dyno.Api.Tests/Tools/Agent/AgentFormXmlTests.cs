using Dyno.Api.Tools.Agent;
using Xunit;

namespace Dyno.Api.Tests.Tools.Agent;

public class AgentFormXmlTests
{
    /// <summary>
    /// A form shaped like a real main form: two tabs, three sections, existing rows, a header, an empty rows element,
    /// single-quoted attributes, odd whitespace, comments and self-closing tags written both ways.
    /// </summary>
    internal const string Form = """
        <form shownavigationbar="true" showImage="false">
          <tabs>
            <tab verticallayout="true" id="{11111111-1111-1111-1111-111111111111}" IsUserDefined="0" name='general' expanded="true">
              <labels>
                <label description="General" languagecode="1033" />
              </labels>
              <columns>
                <column width="100%">
                  <sections>
                    <section showlabel="false" showbar="false" IsUserDefined="0" id="{22222222-2222-2222-2222-222222222222}" name="summary" columns="11">
                      <labels><label description="Summary" languagecode="1033"/></labels>
                      <rows>
                        <row>
                          <cell id="{33333333-3333-3333-3333-333333333333}" showlabel="true">
                            <labels><label description="Account Name" languagecode="1033"/></labels>
                            <control id="name" classid="{4273EDBD-AC1D-40d3-9FB2-095C621B552D}" datafieldname="name" disabled="false"/>
                          </cell>
                        </row>
                      </rows>
                    </section>
                    <section name="address" id="{44444444-4444-4444-4444-444444444444}" columns="11">
                      <labels><label description="Address" languagecode="1033"/></labels>
                      <rows />
                    </section>
                  </sections>
                </column>
              </columns>
            </tab>
            <!-- the second tab -->
            <tab name="details_tab" id="{55555555-5555-5555-5555-555555555555}">
              <labels><label description="Details" languagecode="1033"/></labels>
              <columns>
                <column width="100%">
                  <sections>
                    <section name="notes" id="{66666666-6666-6666-6666-666666666666}">
                      <labels><label description="Notes" languagecode="1033"/></labels>
                      <rows>
                        <row>
                          <cell id="{77777777-7777-7777-7777-777777777777}">
                            <labels><label description="Phone" languagecode="1033"/></labels>
                            <control id="telephone1" classid="{4273EDBD-AC1D-40d3-9FB2-095C621B552D}" datafieldname="telephone1"/>
                          </cell>
                        </row>
                        <row>
                          <cell id="{88888888-8888-8888-8888-888888888888}"><control id="websiteurl" classid="{4273EDBD-AC1D-40d3-9FB2-095C621B552D}" datafieldname="websiteurl"/></cell>
                        </row>
                      </rows>
                    </section>
                  </sections>
                </column>
              </columns>
            </tab>
          </tabs>
          <header id="{99999999-9999-9999-9999-999999999999}" columns="111">
            <rows><row><cell id="{AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA}"><control id="header_ownerid" classid="{270BD3DB-D9AF-4782-9025-509E298DEC0A}" datafieldname="ownerid"/></cell></row></rows>
          </header>
        </form>
        """;

    [Theory]
    [InlineData("text", "{4273EDBD-AC1D-40d3-9FB2-095C621B552D}")]
    [InlineData("memo", "{E0DECE4B-6FC8-4a8f-A065-082708572369}")]
    [InlineData("integer", "{C6D124CA-7EDA-4a60-AEA9-7FB8D318B68F}")]
    [InlineData("decimal", "{C3EFE0C3-0EC6-42be-8349-CBD9079DFD8E}")]
    [InlineData("money", "{533B9E00-756B-4312-95A0-DC888637AC78}")]
    [InlineData("boolean", "{67FAC785-CD58-4f9f-ABB3-4B7DDC6ED5ED}")]
    [InlineData("datetime", "{5B773807-9FB2-42db-97C3-7A91EFF8ADFF}")]
    [InlineData("choice", "{3EF39988-22BB-4f0b-BBBE-64B5A3748AEE}")]
    [InlineData("lookup", "{270BD3DB-D9AF-4782-9025-509E298DEC0A}")]
    [InlineData("anything-else", "{4273EDBD-AC1D-40d3-9FB2-095C621B552D}")]
    public void Control_class_ids_follow_the_column_kind(string kind, string expected) =>
        Assert.Equal(expected, AgentFormXml.ClassId(kind));
}
