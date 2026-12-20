namespace Dyno.Api.Tools.ManyToManyMigration.Dtos;

public record PreviewPairsRequest(
    string SchemaName,
    string? Entity1Filter = null,
    string? Entity2Filter = null,
    int PageSize = 50,
    string? PagingCookie = null,
    int Page = 1);

public record PairCountRequest(
    string SchemaName,
    string? Entity1Filter = null,
    string? Entity2Filter = null);

public record TargetPlanRequest(
    string SchemaName,
    string? Entity1Filter = null,
    string? Entity2Filter = null,
    bool Disassociate = false);

public record RunManyToManyRequest(
    string SchemaName,
    string? Entity1Filter,
    string? Entity2Filter,
    bool Associate,
    bool Disassociate,
    int? ConfirmedDisassociateCount = null);

public record PairIds(Guid Id1, Guid Id2);

public record ClassifyPairsRequest(string SchemaName, List<PairIds> Pairs);
