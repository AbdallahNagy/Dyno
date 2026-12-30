using System.Collections.Concurrent;
using System.Reflection;
using System.ServiceModel;
using System.Xml.Linq;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.PowerPlatform.Dataverse.Client;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Metadata.Query;
using Microsoft.Xrm.Sdk.Query;

namespace Dyno.Api.Tests.Tools.SqlQuery.Support;

/// <summary>
/// An environment with accounts and contacts, served in pages like Dataverse does. It applies page size, top and
/// counts, but no filters or joins; tests that need those look at the FetchXML that was sent.
/// </summary>
public sealed class FakeSqlDataverse
{
    public const int PageSize = 5_000;
    private readonly ConcurrentQueue<OrganizationRequest> _sent = new();

    public int Accounts { get; init; } = 25;
    public string Version { get; init; } = "9.2.24000.1";
    /// <summary>Whether a page says how to get the next one. Without that, Dataverse stops at 50,000 rows.</summary>
    public bool SendsPagingCookies { get; init; } = true;
    /// <summary>The tables that keep deleted records. Null for an environment without a recycle bin.</summary>
    public string[]? RecycleBin { get; set; }
    /// <summary>Runs before a request is answered. It may throw, or block to act as a slow server.</summary>
    public Action<OrganizationRequest>? BeforeAnswer { get; set; }
    public int Closed;

    public IReadOnlyList<OrganizationRequest> Sent => [.. _sent];
    /// <summary>The requests that would have changed data, answered or not.</summary>
    public IReadOnlyList<OrganizationRequest> Changes =>
        [.. _sent.Where(request => !request.RequestName.StartsWith("Retrieve", StringComparison.Ordinal) && request is not WhoAmIRequest)];
    public IReadOnlyList<XElement> Queries =>
        [.. _sent.OfType<RetrieveMultipleRequest>().Select(request => request.Query).OfType<FetchExpression>().Select(fetch => XElement.Parse(fetch.Query))];
    public IReadOnlyList<XElement> QueriesOf(string table) =>
        [.. Queries.Where(fetch => (string?)fetch.Element("entity")!.Attribute("name") == table)];

    public IOrganizationServiceAsync2 AsService() => ServiceProxy.Create(this);

    public static FaultException<OrganizationServiceFault> Fault(int code, string message, params (string Key, object Value)[] details)
    {
        var fault = new OrganizationServiceFault { ErrorCode = code, Message = message };
        foreach (var (key, value) in details) fault.ErrorDetails[key] = value;
        return new FaultException<OrganizationServiceFault>(fault, message);
    }

    public static FaultException<OrganizationServiceFault> Throttled(TimeSpan retryAfter) =>
        Fault(-2147015902, "Number of requests exceeded the limit of 6000 over time window of 300 seconds.", ("Retry-After", retryAfter));

    private OrganizationResponse Answer(OrganizationRequest request)
    {
        _sent.Enqueue(request);
        BeforeAnswer?.Invoke(request);
        return request switch
        {
            RetrieveVersionRequest => new RetrieveVersionResponse { Results = { ["Version"] = Version } },
            RetrieveEntityRequest { LogicalName: "account" } => new RetrieveEntityResponse { Results = { ["EntityMetadata"] = Account() } },
            RetrieveEntityRequest { LogicalName: "contact" } => new RetrieveEntityResponse { Results = { ["EntityMetadata"] = Contact() } },
            RetrieveEntityRequest { LogicalName: "recyclebinconfig" } when RecycleBin is not null => new RetrieveEntityResponse { Results = { ["EntityMetadata"] = new EntityMetadata { LogicalName = "recyclebinconfig" } } },
            RetrieveEntityRequest other => throw Fault(unchecked((int)0x80040217), $"Could not find an entity with name {other.LogicalName}"),
            RetrieveMetadataChangesRequest changes => new RetrieveMetadataChangesResponse { Results = { ["EntityMetadata"] = Tables(changes.Query) } },
            RetrieveTotalRecordCountRequest count => new RetrieveTotalRecordCountResponse
            {
                Results = { ["EntityRecordCountCollection"] = Counts(count.EntityNames) },
            },
            RetrieveMultipleRequest { Query: FetchExpression fetch } => new RetrieveMultipleResponse { Results = { ["EntityCollection"] = Rows(XElement.Parse(fetch.Query)) } },
            // The engine reads the environment's language and sort order when it connects.
            RetrieveMultipleRequest { Query: QueryExpression { EntityName: "organization" } } => new RetrieveMultipleResponse
            {
                Results = { ["EntityCollection"] = new EntityCollection([new Entity("organization", Guid.NewGuid()) { ["name"] = "example", ["lcid"] = 1033, ["localeid"] = 1033 }]) },
            },
            CreateRequest => new CreateResponse { Results = { ["id"] = Guid.NewGuid() } },
            UpdateRequest => new UpdateResponse(),
            DeleteRequest => new DeleteResponse(),
            ExecuteTransactionRequest => new ExecuteTransactionResponse(),
            _ => throw new NotSupportedException(request.RequestName),
        };
    }

    /// <summary>Every table, or the one the query names.</summary>
    private static EntityMetadataCollection Tables(EntityQueryExpression query)
    {
        var name = query.Criteria.Conditions.FirstOrDefault(condition => condition.PropertyName == nameof(EntityMetadata.LogicalName))?.Value as string;
        var found = new EntityMetadataCollection();
        foreach (var table in new[] { Account(), Contact() }.Where(table => name is null || table.LogicalName == name)) found.Add(table);
        return found;
    }

    private EntityRecordCountCollection Counts(IEnumerable<string> tables)
    {
        var counts = new EntityRecordCountCollection();
        foreach (var table in tables) counts.Add(table, table == "account" ? Accounts : 0);
        return counts;
    }

    private EntityCollection Rows(XElement fetch)
    {
        var entity = fetch.Element("entity")!;
        var table = (string)entity.Attribute("name")!;
        if ((string?)fetch.Attribute("aggregate") is "1" or "true")
        {
            var total = new Entity(table);
            foreach (var attribute in entity.Elements("attribute").Where(attribute => attribute.Attribute("aggregate") is not null))
                total[(string)attribute.Attribute("alias")!] = new AliasedValue(table, (string)attribute.Attribute("name")!, Accounts);
            return new EntityCollection([total]);
        }

        if (table == "recyclebinconfig")
            return new EntityCollection([.. RecycleBin!.Select(name => new Entity(table) { ["entity.logicalname"] = new AliasedValue("entity", "logicalname", name) })]);
        if (table != "account") return new EntityCollection([]) { EntityName = table };
        var page = (int?)fetch.Attribute("page") ?? 1;
        var size = (int?)fetch.Attribute("top") ?? (int?)fetch.Attribute("count") ?? PageSize;
        var last = fetch.Attribute("top") is null ? Accounts : Math.Min(size, Accounts);
        var first = (page - 1) * size;
        var rows = Enumerable.Range(first, Math.Max(0, Math.Min(size, last - first))).Select(AccountRow).ToList();
        var more = first + rows.Count < last;
        return new EntityCollection(rows)
        {
            EntityName = table,
            MoreRecords = more,
            PagingCookie = more && SendsPagingCookies ? $"<cookie page=\"{page}\" />" : null,
        };
    }

    public static Guid AccountId(int index) => new(index + 1, 0, 0, new byte[8]);

    private static Entity AccountRow(int index) => new("account", AccountId(index))
    {
        ["accountid"] = AccountId(index),
        ["name"] = $"Account {index}",
        ["statecode"] = new OptionSetValue(0),
        ["primarycontactid"] = index == 0 ? null : new EntityReference("contact", AccountId(index)) { Name = "Someone" },
        ["createdon"] = new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc),
        ["versionnumber"] = 9_007_199_254_740_993L,
    };

    private static EntityMetadata Account() => Table("account", 1, "Account", "accountid", "name",
    [
        Column(new StringAttributeMetadata { MaxLength = 160 }, "name", "Account Name"),
        Column(new StringAttributeMetadata { MaxLength = 80 }, "address1_city", "City"),
        Column(new StateAttributeMetadata { OptionSet = new OptionSetMetadata() }, "statecode", "Status"),
        Column(new LookupAttributeMetadata { Targets = ["contact"] }, "primarycontactid", "Primary Contact"),
        Column(new LookupAttributeMetadata { Targets = ["account", "contact"] }, "ownerid", "Owner"),
        ColumnOf(Column(new StringAttributeMetadata(), "owneridname", ""), "ownerid"),
        Column(new StringAttributeMetadata(), "key", "Key"),
        Column(new DateTimeAttributeMetadata { DateTimeBehavior = DateTimeBehavior.UserLocal }, "createdon", "Created On"),
        Column(new BigIntAttributeMetadata(), "versionnumber", "Version Number"),
    ]);

    private static EntityMetadata Contact() => Table("contact", 2, "Contact", "contactid", "fullname",
        [Column(new StringAttributeMetadata { MaxLength = 160 }, "fullname", "Full Name")]);

    private static EntityMetadata Table(string name, int code, string displayName, string primaryId, string primaryName, AttributeMetadata[] columns)
    {
        var id = Column(new UniqueIdentifierAttributeMetadata(), primaryId, displayName);
        Set(id, "IsPrimaryId", true);
        AttributeMetadata[] all = [id, .. columns];
        for (var i = 0; i < all.Length; i++)
        {
            Set(all[i], "EntityLogicalName", name);
            Set(all[i], "ColumnNumber", (int?)i + 1);
        }

        var primaryContact = new OneToManyRelationshipMetadata
        {
            SchemaName = "account_primary_contact",
            ReferencedEntity = "contact",
            ReferencedAttribute = "contactid",
            ReferencingEntity = "account",
            ReferencingAttribute = "primarycontactid",
        };
        var table = new EntityMetadata { LogicalName = name, SchemaName = displayName, DisplayName = Label(displayName) };
        Set(table, "ObjectTypeCode", (int?)code);
        Set(table, "PrimaryIdAttribute", primaryId);
        Set(table, "PrimaryNameAttribute", primaryName);
        Set(table, "Attributes", all);
        Set(table, "OneToManyRelationships", name == "contact" ? new[] { primaryContact } : []);
        Set(table, "ManyToOneRelationships", name == "account" ? new[] { primaryContact } : []);
        Set(table, "ManyToManyRelationships", Array.Empty<ManyToManyRelationshipMetadata>());
        return table;
    }

    private static AttributeMetadata Column(AttributeMetadata column, string name, string displayName)
    {
        column.LogicalName = name;
        column.SchemaName = name;
        column.DisplayName = Label(displayName);
        foreach (var use in new[] { "IsValidForRead", "IsValidForCreate", "IsValidForUpdate" }) Set(column, use, true);
        return column;
    }

    private static AttributeMetadata ColumnOf(AttributeMetadata column, string parent)
    {
        Set(column, "AttributeOf", parent);
        return column;
    }

    private static Label Label(string text) => new() { UserLocalizedLabel = new LocalizedLabel(text, 1033) };

    /// <summary>Metadata the server fills in has no public setter.</summary>
    private static void Set(object target, string property, object? value)
    {
        for (var type = target.GetType(); type is not null; type = type.BaseType)
        {
            var setter = type.GetProperty(property, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly)?.GetSetMethod(true);
            if (setter is null) continue;
            setter.Invoke(target, [value]);
            return;
        }

        throw new MissingMemberException(target.GetType().Name, property);
    }

    public interface IDisposableService : IOrganizationServiceAsync2, IDisposable;

    public class ServiceProxy : DispatchProxy
    {
        private FakeSqlDataverse _fake = null!;

        public static IOrganizationServiceAsync2 Create(FakeSqlDataverse fake)
        {
            var proxy = DispatchProxy.Create<IDisposableService, ServiceProxy>();
            ((ServiceProxy)(object)proxy)._fake = fake;
            return proxy;
        }

        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method!.Name == nameof(IDisposable.Dispose))
            {
                Interlocked.Increment(ref _fake.Closed);
                return null;
            }

            // Everything goes through Execute. Any other call is one the tool must not make.
            if (method.Name != "Execute") throw new NotSupportedException(method.Name);
            return _fake.Answer((OrganizationRequest)args![0]!);
        }
    }
}
