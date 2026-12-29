using System.Globalization;
using Dyno.Api.Tools.SqlQuery;
using Microsoft.Xrm.Sdk;
using Xunit;

namespace Dyno.Api.Tests.Tools.SqlQuery;

public sealed class SqlValuesTests
{
    [Fact]
    public void Values_are_exact_and_do_not_follow_the_computers_language()
    {
        var culture = CultureInfo.CurrentCulture;
        CultureInfo.CurrentCulture = new CultureInfo("de-DE");
        try
        {
            Assert.Null(SqlValues.ToCell(DBNull.Value));
            Assert.Equal("", SqlValues.ToCell(""));
            Assert.Equal("9223372036854775807", SqlValues.ToCell(long.MaxValue));
            Assert.Equal("1234567890123456.7890", SqlValues.ToCell(1234567890123456.7890m));
            Assert.Equal("0.5", SqlValues.ToCell(0.5d));
            Assert.Equal("1", SqlValues.ToCell(true));
            Assert.Equal("0x0A1B", SqlValues.ToCell(new byte[] { 10, 27 }));
            Assert.Equal("2026-12-28 09:05:00", SqlValues.ToCell(new DateTime(2026, 12, 28, 9, 5, 0)));
            Assert.Equal("2026-12-28", SqlValues.ToCell(new DateTime(2026, 12, 28), "date"));
            var id = Guid.NewGuid();
            Assert.Equal(new SqlRecordCellDto(id.ToString(), "contact"), SqlValues.ToCell(new EntityReference("contact", id)));
        }
        finally
        {
            CultureInfo.CurrentCulture = culture;
        }
    }

    [Fact]
    public void Csv_quotes_what_needs_it_and_writes_the_id_of_a_record()
    {
        var csv = SqlValues.ToCsv(
            [new("name", "nvarchar"), new("", "int"), new("a,b", "nvarchar")],
            [["say \"hi\"", null, "two\nlines"], ["", "1", new SqlRecordCellDto("id-1", "account")]]);

        Assert.Equal("name,,\"a,b\"\r\n\"say \"\"hi\"\"\",,\"two\nlines\"\r\n,1,id-1\r\n", csv);
    }
}
