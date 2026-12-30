using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Dyno.Api.Tests.Tools.ManyToManyMigration.Support;
using Dyno.Api.Tools.ManyToManyMigration;
using Xunit;

namespace Dyno.Api.Tests.Tools.ManyToManyMigration;

public sealed class ManyToManyRunTests
{
    private static readonly Guid UserA = Guid.Parse("00000000-0000-0000-0000-0000000000a1");
    private static readonly Guid UserB = Guid.Parse("00000000-0000-0000-0000-0000000000a2");
    private static readonly Guid RoleAdmin = Guid.Parse("00000000-0000-0000-0000-0000000000b1");
    private static readonly Guid RoleSales = Guid.Parse("00000000-0000-0000-0000-0000000000b2");
    private const string Schema = "systemuserroles_association";

    [Fact]
    public async Task Associates_only_missing_links_and_skips_existing()
    {
        var source = Org().AddLink(Schema, UserA, RoleAdmin).AddLink(Schema, UserB, RoleSales);
        var target = Org().AddLink(Schema, UserA, RoleAdmin);
        var progress = await Run(source, target, associate: true);

        Assert.Equal(ManyToManyJobStatus.Completed, progress.Status);
        Assert.Equal(1, progress.Associated);
        Assert.Equal(1, progress.AlreadyLinked);
        Assert.True(target.HasLink(Schema, UserB, RoleSales));
    }

    [Fact]
    public async Task Reports_not_found_when_a_record_is_missing_in_the_target()
    {
        var source = Org().AddLink(Schema, UserA, RoleAdmin);
        var target = Org(includeUserA: false);
        var progress = await Run(source, target, associate: true);

        Assert.Equal(1, progress.NotFound);
        Assert.Equal(0, progress.Associated);
        Assert.Empty(target.Associates);
    }

    [Fact]
    public async Task Records_faults_per_pair_and_continues()
    {
        var source = Org().AddLink(Schema, UserA, RoleAdmin).AddLink(Schema, UserB, RoleSales);
        var target = Org();
        target.FailingPairs.Add((UserA, RoleAdmin));
        var progress = await Run(source, target, associate: true);

        Assert.Equal(ManyToManyJobStatus.Completed, progress.Status);
        Assert.Equal(1, progress.Failed);
        Assert.Equal(1, progress.Associated);
        Assert.Contains(progress.Errors, e => e.Pair.Contains(UserA.ToString()) && e.Message == "Association rejected.");
        Assert.True(target.HasLink(Schema, UserB, RoleSales));
    }

    [Fact]
    public async Task Duplicate_fault_counts_as_already_linked()
    {
        var source = Org().AddLink(Schema, UserA, RoleAdmin);
        var target = Org();
        target.DuplicatePairs.Add((UserA, RoleAdmin));
        var progress = await Run(source, target, associate: true);

        Assert.Equal(1, progress.AlreadyLinked);
        Assert.Equal(0, progress.Failed);
    }

    [Fact]
    public async Task Target_relationship_missing_fails_with_the_clear_message()
    {
        var source = Org().AddLink(Schema, UserA, RoleAdmin);
        var target = new FakeManyToManyDataverse()
            .AddTable("systemuser", "systemuserid", "fullname")
            .AddTable("role", "roleid", "name");
        var progress = await Run(source, target, associate: true);

        Assert.Equal(ManyToManyJobStatus.Failed, progress.Status);
        Assert.Contains("does not exist in Target", Assert.Single(progress.Errors).Message);
        Assert.Contains("Import the solution", progress.Errors[0].Message);
    }

    [Fact]
    public async Task Disassociate_removes_only_in_scope_extra_links()
    {
        var source = Org()
            .AddRecord("systemuser", UserA, "Ada", ("fullname", "Ada"))
            .AddLink(Schema, UserA, RoleAdmin);
        var target = Org()
            .AddRecord("systemuser", UserA, "Ada", ("fullname", "Ada"))
            .AddLink(Schema, UserA, RoleAdmin)
            .AddLink(Schema, UserA, RoleSales)
            .AddLink(Schema, UserB, RoleSales);
        var progress = await Run(
            source,
            target,
            associate: false,
            disassociate: true,
            confirmed: 1,
            filter1: "<filter><condition attribute=\"fullname\" operator=\"eq\" value=\"Ada\" /></filter>");

        Assert.Equal(1, progress.Disassociated);
        Assert.False(target.HasLink(Schema, UserA, RoleSales));
        Assert.True(target.HasLink(Schema, UserB, RoleSales));
        Assert.True(target.HasLink(Schema, UserA, RoleAdmin));
    }

    [Fact]
    public async Task Disassociate_is_blocked_when_count_exceeds_confirmed()
    {
        var source = Org().AddLink(Schema, UserA, RoleAdmin);
        var target = Org().AddLink(Schema, UserA, RoleSales).AddLink(Schema, UserB, RoleSales);
        var progress = await Run(source, target, associate: false, disassociate: true, confirmed: 1);

        Assert.Equal(ManyToManyJobStatus.Completed, progress.Status);
        Assert.Equal(1, progress.Failed);
        Assert.Contains("more than the 1 you confirmed", Assert.Single(progress.Errors).Message);
        Assert.True(target.HasLink(Schema, UserA, RoleSales));
    }

    [Fact]
    public async Task Self_referential_sets_PrimaryEntityRole_Referencing()
    {
        var contactA = Guid.Parse("00000000-0000-0000-0000-0000000000c1");
        var contactB = Guid.Parse("00000000-0000-0000-0000-0000000000c2");
        var source = SelfOrg().AddLink("contact_contact", contactA, contactB);
        var target = SelfOrg();
        var progress = new ManyToManyProgress();

        await new ManyToManyRun(source, target, "Target").RunAsync(
            new ManyToManyRequest("contact_contact", null, null, new ManyToManyOptions(true, false)),
            progress,
            CancellationToken.None);

        var associate = Assert.Single(target.Associates);
        Assert.Equal(EntityRole.Referencing, associate.Relationship.PrimaryEntityRole);
        Assert.Equal(1, progress.Snapshot().Associated);
    }

    [Fact]
    public async Task Connections_are_closed()
    {
        var source = new ClosingClient(Org().AddLink(Schema, UserA, RoleAdmin));
        var target = new ClosingClient(Org());
        var progress = new ManyToManyProgress();

        await new ManyToManyRun(source, target, "Target").RunAsync(
            new ManyToManyRequest(Schema, null, null, new ManyToManyOptions(true, false)),
            progress,
            CancellationToken.None);

        Assert.True(source.Closed);
        Assert.True(target.Closed);
    }

    private static async Task<ManyToManyStatusSnapshot> Run(
        FakeManyToManyDataverse source,
        FakeManyToManyDataverse target,
        bool associate,
        bool disassociate = false,
        int? confirmed = null,
        string? filter1 = null)
    {
        var progress = new ManyToManyProgress();
        await new ManyToManyRun(source, target, "Target").RunAsync(
            new ManyToManyRequest(Schema, filter1, null, new ManyToManyOptions(associate, disassociate, confirmed)),
            progress,
            CancellationToken.None);
        return progress.Snapshot();
    }

    private static FakeManyToManyDataverse Org(bool includeUserA = true)
    {
        var org = new FakeManyToManyDataverse()
            .AddTable("systemuser", "systemuserid", "fullname", "User")
            .AddTable("role", "roleid", "name", "Security Role")
            .AddRelationship(Schema, "systemuser", "role", "systemuserroles", "systemuserid", "roleid")
            .AddRecord("systemuser", UserB, "Grace", ("fullname", "Grace"))
            .AddRecord("role", RoleAdmin, "Admin", ("name", "Admin"))
            .AddRecord("role", RoleSales, "Sales", ("name", "Sales"));
        if (includeUserA) org.AddRecord("systemuser", UserA, "Ada", ("fullname", "Ada"));
        return org;
    }

    private static FakeManyToManyDataverse SelfOrg()
    {
        var contactA = Guid.Parse("00000000-0000-0000-0000-0000000000c1");
        var contactB = Guid.Parse("00000000-0000-0000-0000-0000000000c2");
        return new FakeManyToManyDataverse()
            .AddTable("contact", "contactid", "fullname", "Contact")
            .AddRelationship("contact_contact", "contact", "contact", "contact_contact", "contactidone", "contactidtwo", isCustom: true)
            .AddRecord("contact", contactA, "Ada")
            .AddRecord("contact", contactB, "Grace");
    }

    private sealed class ClosingClient(FakeManyToManyDataverse fake) : IManyToManyClient, IDisposable
    {
        public bool Closed { get; private set; }

        public Task<EntityCollection> RetrieveMultipleAsync(Microsoft.Xrm.Sdk.Query.QueryBase query, CancellationToken cancellationToken) =>
            fake.RetrieveMultipleAsync(query, cancellationToken);

        public Task<OrganizationResponse> ExecuteAsync(OrganizationRequest request, CancellationToken cancellationToken) =>
            fake.ExecuteAsync(request, cancellationToken);

        public void Dispose() => Closed = true;
    }
}
