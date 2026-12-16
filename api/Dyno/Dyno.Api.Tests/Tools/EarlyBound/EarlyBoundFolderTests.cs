using Dyno.Api.Tools.EarlyBound;
using Xunit;

namespace Dyno.Api.Tests.Tools.EarlyBound;

public sealed class EarlyBoundFolderTests : IDisposable
{
    private readonly string folder = Directory.CreateTempSubdirectory("dyno-early-bound-").FullName;

    public void Dispose() => Directory.Delete(folder, recursive: true);

    private static EarlyBoundTable Table(string logicalName, string schemaName, params string[] columns) => new(
        logicalName,
        schemaName,
        schemaName,
        columns.Select(column => new EarlyBoundColumn(column, column, column)).ToList());

    private string PathOf(string fileName) => Path.Combine(folder, fileName);

    [Fact]
    public void Writes_one_file_per_table_named_after_its_class()
    {
        var files = EarlyBoundFolder.Write(folder, "Contoso.Model", [Table("contact", "Contact"), Table("account", "Account")]);

        Assert.Equal(
            [
                new EarlyBoundWrittenFile("account", "Account.cs", EarlyBoundFileStatus.Created),
                new EarlyBoundWrittenFile("contact", "Contact.cs", EarlyBoundFileStatus.Created),
            ],
            files);
        Assert.Contains("public static partial class Account", File.ReadAllText(PathOf("Account.cs")));
    }

    [Fact]
    public void Scan_finds_generated_files_and_their_namespace()
    {
        EarlyBoundFolder.Write(folder, "Contoso.Model", [Table("account", "Account"), Table("new_project", "new_Project")]);
        File.WriteAllText(PathOf("Helpers.cs"), "namespace Contoso { }");
        Directory.CreateDirectory(PathOf("Sub"));
        File.WriteAllText(Path.Combine(folder, "Sub", "Contact.cs"), EarlyBoundCodeWriter.WriteFile("Other", Table("contact", "Contact")));

        var scan = EarlyBoundFolder.Scan(folder);

        Assert.Equal("Contoso.Model", scan.Namespace);
        Assert.Equal(
            [new EarlyBoundFolderFile("account", "Account.cs"), new EarlyBoundFolderFile("new_project", "new_Project.cs")],
            scan.Files);
    }

    [Fact]
    public void Scan_of_a_folder_without_generated_files_is_empty()
    {
        var scan = EarlyBoundFolder.Scan(folder);

        Assert.Null(scan.Namespace);
        Assert.Empty(scan.Files);
    }

    [Fact]
    public void Regenerating_updates_changed_files_and_leaves_the_rest_untouched()
    {
        EarlyBoundFolder.Write(folder, "Contoso.Model", [Table("account", "Account", "name"), Table("contact", "Contact")]);
        var written = File.GetLastWriteTimeUtc(PathOf("Contact.cs"));

        var files = EarlyBoundFolder.Write(folder, "Contoso.Model",
            [Table("account", "Account", "name", "new_tier"), Table("contact", "Contact"), Table("lead", "Lead")]);

        Assert.Equal(
            [EarlyBoundFileStatus.Updated, EarlyBoundFileStatus.Unchanged, EarlyBoundFileStatus.Created],
            files.Select(file => file.Status));
        Assert.Contains("\"new_tier\"", File.ReadAllText(PathOf("Account.cs")));
        Assert.Equal(written, File.GetLastWriteTimeUtc(PathOf("Contact.cs")));
    }

    [Fact]
    public void Never_deletes_files_of_tables_left_out()
    {
        EarlyBoundFolder.Write(folder, "Contoso.Model", [Table("account", "Account"), Table("contact", "Contact")]);

        EarlyBoundFolder.Write(folder, "Contoso.Model", [Table("account", "Account")]);

        Assert.True(File.Exists(PathOf("Contact.cs")));
    }

    [Fact]
    public void Keeps_the_file_name_and_crlf_line_endings_a_table_already_has()
    {
        var code = EarlyBoundCodeWriter.WriteFile("Contoso.Model", Table("account", "Account")).Replace("\n", "\r\n");
        File.WriteAllText(PathOf("AccountNames.cs"), code);

        var files = EarlyBoundFolder.Write(folder, "Contoso.Model", [Table("account", "Account")]);

        Assert.Equal([new EarlyBoundWrittenFile("account", "AccountNames.cs", EarlyBoundFileStatus.Unchanged)], files);
        Assert.False(File.Exists(PathOf("Account.cs")));

        EarlyBoundFolder.Write(folder, "Contoso.Model", [Table("account", "Account", "name")]);
        var updated = File.ReadAllText(PathOf("AccountNames.cs"));
        Assert.Contains("\"name\"", updated);
        Assert.DoesNotContain("\n", updated.Replace("\r\n", ""));
    }

    [Fact]
    public void Refuses_to_overwrite_a_file_it_did_not_generate_and_writes_nothing()
    {
        File.WriteAllText(PathOf("Contact.cs"), "// my own code");

        var error = Assert.Throws<EarlyBoundFolderException>(() =>
            EarlyBoundFolder.Write(folder, "Contoso.Model", [Table("account", "Account"), Table("contact", "Contact")]));

        Assert.Contains("Contact.cs", error.Message);
        Assert.Equal("// my own code", File.ReadAllText(PathOf("Contact.cs")));
        Assert.False(File.Exists(PathOf("Account.cs")));
    }

    [Fact]
    public void Refuses_two_tables_that_would_share_a_file()
    {
        var error = Assert.Throws<EarlyBoundFolderException>(() =>
            EarlyBoundFolder.Write(folder, "Contoso.Model", [Table("new_a", "new_A"), Table("new_a2", "new-A")]));

        Assert.Contains("new_A.cs", error.Message);
        Assert.Empty(Directory.EnumerateFiles(folder));
    }

    [Theory]
    [InlineData(null, "Choose a folder.")]
    [InlineData("relative\\path", "Choose a full folder path.")]
    public void Validates_the_folder(string? value, string expected) =>
        Assert.Equal(expected, EarlyBoundFolder.Validate(value));

    [Fact]
    public void Rejects_a_folder_that_does_not_exist()
    {
        Assert.Null(EarlyBoundFolder.Validate(folder));
        Assert.Contains("does not exist", EarlyBoundFolder.Validate(PathOf("missing")));
    }
}
