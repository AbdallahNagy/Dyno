using System.Text.Json.Nodes;
using Dyno.Api.Tests.Tools.ManyToManyMigration.Support;
using Xunit;

namespace Dyno.Api.Tests.Tools.ManyToManyMigration;

public sealed class ManyToManyRoutesTests
{
    private static readonly Guid UserA = Guid.Parse("00000000-0000-0000-0000-0000000000a1");
    private static readonly Guid RoleAdmin = Guid.Parse("00000000-0000-0000-0000-0000000000b1");
    private const string Schema = "systemuserroles_association";

    [Fact]
    public async Task Relationships_lists_schema_tables_and_intersect()
    {
        await using var api = new ManyToManyApi(Org().AddLink(Schema, UserA, RoleAdmin), Org());

        var (status, body) = await api.GetAsync("/api/many-to-many/relationships");

        Assert.Equal(200, status);
        var item = Assert.Single(body!.AsArray());
        Assert.Equal(Schema, (string)item!["schemaName"]!);
        Assert.Equal("systemuser", (string)item["entity1"]!["logicalName"]!);
        Assert.Equal("User", (string)item["entity1"]!["displayName"]!);
        Assert.Equal("systemuserroles", (string)item["intersectEntity"]!);
        Assert.False((bool)item["isSelfReferential"]!);
    }

    [Fact]
    public async Task Preview_lists_pairs_with_names()
    {
        await using var api = new ManyToManyApi(Org().AddLink(Schema, UserA, RoleAdmin), Org());

        var (status, body) = await api.PostAsync("/api/many-to-many/preview", new { schemaName = Schema, pageSize = 50, page = 1 });

        Assert.Equal(200, status);
        var pair = Assert.Single(body!["pairs"]!.AsArray());
        Assert.Equal(UserA.ToString(), (string)pair!["id1"]!);
        Assert.Equal("Ada", (string)pair["name1"]!);
        Assert.Equal("Admin", (string)pair["name2"]!);
    }

    [Fact]
    public async Task Count_returns_the_pair_count()
    {
        await using var api = new ManyToManyApi(Org().AddLink(Schema, UserA, RoleAdmin), Org());

        var (status, body) = await api.PostAsync("/api/many-to-many/count", new { schemaName = Schema });

        Assert.Equal(200, status);
        Assert.Equal(1, (int)body!["count"]!);
    }

    [Fact]
    public async Task Plan_counts_associate_already_linked_and_not_found()
    {
        var source = Org().AddLink(Schema, UserA, RoleAdmin);
        var target = Org();
        await using var api = new ManyToManyApi(source, target);

        var (status, body) = await api.PostAsync("/api/many-to-many/plan", new { schemaName = Schema, disassociate = false });

        Assert.Equal(200, status);
        Assert.Equal(1, (int)body!["sourceCount"]!);
        Assert.Equal(1, (int)body["toAssociate"]!);
        Assert.Equal(0, (int)body["toDisassociate"]!);
    }

    [Fact]
    public async Task Classify_says_what_happens_to_each_pair_in_the_target()
    {
        var userB = Guid.Parse("00000000-0000-0000-0000-0000000000a2");
        var roleSales = Guid.Parse("00000000-0000-0000-0000-0000000000b2");
        var target = Org()
            .AddRecord("systemuser", userB, "Bo", ("fullname", "Bo"))
            .AddLink(Schema, UserA, RoleAdmin);
        await using var api = new ManyToManyApi(Org(), target);

        var (status, body) = await api.PostAsync("/api/many-to-many/classify", new
        {
            schemaName = Schema,
            pairs = new[]
            {
                new { id1 = UserA, id2 = RoleAdmin },
                new { id1 = userB, id2 = RoleAdmin },
                new { id1 = userB, id2 = roleSales },
            },
        });

        Assert.Equal(200, status);
        var actions = body!["actions"]!.AsArray();
        Assert.Equal(["linked", "associate", "notFound"], actions.Select(a => (string)a!["action"]!).ToArray());
        Assert.Equal(userB.ToString(), (string)actions[1]!["id1"]!);
        Assert.Equal(2, (int)actions[2]!["missingSide"]!);
        Assert.Null(actions[0]!["missingSide"]);
    }

    [Fact]
    public async Task Run_needs_associate_or_disassociate()
    {
        await using var api = new ManyToManyApi(Org(), Org());

        var (status, body) = await api.PostAsync("/api/many-to-many/run", Run(associate: false, disassociate: false));

        Assert.Equal(400, status);
        Assert.Equal("Choose Associate or Disassociate.", (string)body!["error"]!);
    }

    [Fact]
    public async Task Run_needs_a_confirmed_count_to_disassociate()
    {
        await using var api = new ManyToManyApi(Org(), Org());

        var (status, body) = await api.PostAsync("/api/many-to-many/run", Run(associate: false, disassociate: true));

        Assert.Equal(400, status);
        Assert.Equal("Confirm the links to remove before starting.", (string)body!["error"]!);
    }

    [Fact]
    public async Task Run_associates_missing_links_and_reports_job_status()
    {
        var target = Org();
        await using var api = new ManyToManyApi(Org().AddLink(Schema, UserA, RoleAdmin), target);

        var job = await api.RunAsync(Run());

        Assert.Equal("completed", (string)job["status"]!);
        Assert.Equal(1, (int)job["associated"]!);
        Assert.Equal(0, (int)job["failed"]!);
        Assert.True(target.HasLink(Schema, UserA, RoleAdmin));
        Assert.NotNull(job["alreadyLinked"]);
        Assert.NotNull(job["notFound"]);
        Assert.NotNull(job["disassociated"]);
        Assert.NotNull(job["errors"]);
    }

    [Fact]
    public async Task Unknown_job_is_not_found()
    {
        await using var api = new ManyToManyApi(Org(), Org());

        var (status, _) = await api.GetAsync($"/api/many-to-many/jobs/{Guid.NewGuid()}");

        Assert.Equal(404, status);
    }

    [Fact]
    public async Task Preview_reports_a_Dataverse_error_as_a_bad_request()
    {
        var source = Org();
        source.FailEverything = new InvalidOperationException("Source unreachable.");
        await using var api = new ManyToManyApi(source, Org());

        var (status, body) = await api.PostAsync("/api/many-to-many/preview", new { schemaName = Schema });

        Assert.Equal(400, status);
        Assert.Equal("Source unreachable.", (string)body!["error"]!);
    }

    private static FakeManyToManyDataverse Org() =>
        new FakeManyToManyDataverse()
            .AddTable("systemuser", "systemuserid", "fullname", "User")
            .AddTable("role", "roleid", "name", "Security Role")
            .AddRelationship(Schema, "systemuser", "role", "systemuserroles", "systemuserid", "roleid")
            .AddRecord("systemuser", UserA, "Ada", ("fullname", "Ada"))
            .AddRecord("role", RoleAdmin, "Admin", ("name", "Admin"));

    private static object Run(bool associate = true, bool disassociate = false, int? confirmed = null) => new
    {
        schemaName = Schema,
        associate,
        disassociate,
        confirmedDisassociateCount = confirmed,
    };
}
