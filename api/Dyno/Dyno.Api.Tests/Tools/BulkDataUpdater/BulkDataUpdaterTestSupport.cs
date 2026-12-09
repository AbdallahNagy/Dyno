using System.Reflection;
using System.ServiceModel;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Dyno.Api.Services;
using Dyno.Api.Tools.BulkDataUpdater;

namespace Dyno.Api.Tests.Tools.BulkDataUpdater;

internal sealed class FakeUpdaterClient : IBulkDataUpdaterClient
{
    public Func<QueryBase, EntityCollection> OnQuery { get; init; } = _ => new EntityCollection();
    public Func<OrganizationRequest, OrganizationResponse> OnExecute { get; init; } =
        _ => throw new InvalidOperationException("Unexpected execute");
    public List<QueryBase> Queries { get; } = [];
    public List<OrganizationRequest> Executes { get; } = [];

    public Task<EntityCollection> RetrieveMultipleAsync(QueryBase query, CancellationToken cancellationToken)
    {
        Queries.Add(query);
        return Task.FromResult(OnQuery(query));
    }

    public Task<OrganizationResponse> ExecuteAsync(OrganizationRequest request, CancellationToken cancellationToken)
    {
        Executes.Add(request);
        return Task.FromResult(OnExecute(request));
    }
}

internal sealed class FakeUpdaterDelay : IBulkDataUpdaterDelay
{
    public List<TimeSpan> Waits { get; } = [];
    public Action? OnWait { get; init; }

    public Task WaitAsync(TimeSpan delay, CancellationToken cancellationToken)
    {
        Waits.Add(delay);
        OnWait?.Invoke();
        cancellationToken.ThrowIfCancellationRequested();
        return Task.CompletedTask;
    }
}

/// <summary>Builds attribute and entity metadata the way RetrieveEntity returns it.</summary>
internal static class Meta
{
    public static void Set(object target, string property, object? value)
    {
        for (var type = target.GetType(); type is not null; type = type.BaseType)
        {
            var info = type.GetProperty(property, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly);
            if (info is null) continue;
            info.SetValue(target, value);
            return;
        }

        throw new InvalidOperationException($"No property {property} on {target.GetType().Name}.");
    }

    public static T Column<T>(T attribute, string name, bool updatable = true) where T : AttributeMetadata
    {
        attribute.LogicalName = name;
        attribute.DisplayName = new Label(name, 1033);
        Set(attribute, nameof(AttributeMetadata.IsValidForUpdate), updatable);
        return attribute;
    }

    public static StringAttributeMetadata Text(string name, int maxLength = 100) =>
        Column(new StringAttributeMetadata { MaxLength = maxLength }, name);

    public static MemoAttributeMetadata Memo(string name, int maxLength = 2000) =>
        Column(new MemoAttributeMetadata { MaxLength = maxLength }, name);

    public static IntegerAttributeMetadata Integer(string name, int min = int.MinValue, int max = int.MaxValue) =>
        Column(new IntegerAttributeMetadata { MinValue = min, MaxValue = max }, name);

    public static BigIntAttributeMetadata BigInt(string name) => Column(new BigIntAttributeMetadata(), name);

    public static DecimalAttributeMetadata Decimal(string name, int precision = 2) =>
        Column(new DecimalAttributeMetadata { Precision = precision, MinValue = -1_000_000m, MaxValue = 1_000_000m }, name);

    public static MoneyAttributeMetadata Money(string name) =>
        Column(new MoneyAttributeMetadata { Precision = 2, PrecisionSource = 0, MinValue = 0, MaxValue = 1_000_000 }, name);

    public static BooleanAttributeMetadata Boolean(string name) =>
        Column(new BooleanAttributeMetadata(new BooleanOptionSetMetadata(
            new OptionMetadata(new Label("Yes", 1033), 1),
            new OptionMetadata(new Label("No", 1033), 0))), name);

    public static PicklistAttributeMetadata Choice(string name, string? globalName = null, params int[] values)
    {
        var attribute = Column(new PicklistAttributeMetadata { OptionSet = Options(globalName, values) }, name);
        return attribute;
    }

    public static MultiSelectPicklistAttributeMetadata Choices(string name, params int[] values) =>
        Column(new MultiSelectPicklistAttributeMetadata { OptionSet = Options(null, values) }, name);

    public static DateTimeAttributeMetadata Date(string name, string behavior, DateTimeFormat format = DateTimeFormat.DateAndTime) =>
        Column(new DateTimeAttributeMetadata(format) { DateTimeBehavior = behavior }, name);

    public static LookupAttributeMetadata Lookup(string name, params string[] targets)
    {
        var attribute = Column(new LookupAttributeMetadata { Targets = targets }, name);
        Set(attribute, nameof(AttributeMetadata.AttributeType), AttributeTypeCode.Lookup);
        return attribute;
    }

    public static LookupAttributeMetadata Owner()
    {
        var attribute = Column(new LookupAttributeMetadata { Targets = ["systemuser", "team"] }, "ownerid");
        Set(attribute, nameof(AttributeMetadata.AttributeType), AttributeTypeCode.Owner);
        return attribute;
    }

    public static UniqueIdentifierAttributeMetadata PrimaryId(string name)
    {
        var attribute = Column(new UniqueIdentifierAttributeMetadata(), name, updatable: false);
        Set(attribute, nameof(AttributeMetadata.IsPrimaryId), true);
        return attribute;
    }

    public static StateAttributeMetadata State(params (int Value, string Name)[] states) =>
        Column(new StateAttributeMetadata
        {
            OptionSet = new OptionSetMetadata(new OptionMetadataCollection(states
                .Select(s => (OptionMetadata)new StateOptionMetadata { Value = s.Value, Label = new Label(s.Name, 1033), InvariantName = s.Name })
                .ToList())),
        }, "statecode");

    public static StatusAttributeMetadata Status(params (int Value, int State, string Name)[] reasons) =>
        Column(new StatusAttributeMetadata
        {
            OptionSet = new OptionSetMetadata(new OptionMetadataCollection(reasons
                .Select(r => (OptionMetadata)new StatusOptionMetadata { Value = r.Value, State = r.State, Label = new Label(r.Name, 1033) })
                .ToList())),
        }, "statuscode");

    private static OptionSetMetadata Options(string? globalName, int[] values)
    {
        var options = new OptionSetMetadata(new OptionMetadataCollection(
            values.Select(v => new OptionMetadata(new Label($"Option {v}", 1033), v)).ToList()));
        if (globalName is not null)
        {
            options.Name = globalName;
            options.IsGlobal = true;
        }

        return options;
    }

    public static EntityMetadata Entity(string name, string primaryId, params AttributeMetadata[] attributes)
    {
        var metadata = new EntityMetadata { LogicalName = name };
        Set(metadata, nameof(EntityMetadata.PrimaryIdAttribute), primaryId);
        Set(metadata, nameof(EntityMetadata.PrimaryNameAttribute), "name");
        Set(metadata, nameof(EntityMetadata.IsIntersect), false);
        Set(metadata, nameof(EntityMetadata.IsValidForAdvancedFind), true);
        Set(metadata, nameof(EntityMetadata.Attributes), attributes);
        return metadata;
    }

    /// <summary>An account table with one column of each kind.</summary>
    public static EntityMetadata Account(params AttributeMetadata[] extra) =>
        Entity(
            "account",
            "accountid",
            [
                PrimaryId("accountid"),
                Text("name", 160),
                Text("description", 20),
                Memo("notes"),
                Integer("numberofemployees", 0, 1_000_000),
                BigInt("bigcount"),
                Money("revenue"),
                Choice("industrycode", null, 1, 2, 3),
                Choice("category", null, 1, 2),
                Choices("tags", 10, 20),
                Date("createdon", "UserLocal"),
                Date("startdate", "DateOnly", DateTimeFormat.DateOnly),
                Lookup("parentaccountid", "account"),
                Lookup("primarycontactid", "contact"),
                Owner(),
                State((0, "Active"), (1, "Inactive")),
                Status((1, 0, "Active"), (2, 1, "Inactive"), (3, 1, "Closed")),
                .. extra,
            ]);

    public static RetrieveEntityResponse MetadataResponse(EntityMetadata metadata)
    {
        var response = new RetrieveEntityResponse();
        response.Results["EntityMetadata"] = metadata;
        return response;
    }

    public static FaultException<OrganizationServiceFault> Fault(int code, string message, string? detailKey = null, object? detailValue = null)
    {
        var fault = new OrganizationServiceFault { ErrorCode = code, Message = message };
        if (detailKey is not null) fault.ErrorDetails[detailKey] = detailValue;
        return new FaultException<OrganizationServiceFault>(fault, new FaultReason(message));
    }

    public static ExecuteMultipleResponse Faults(params (int Index, int Code, string Message)[] faults)
    {
        var items = new ExecuteMultipleResponseItemCollection();
        foreach (var (index, code, message) in faults)
        {
            items.Add(new ExecuteMultipleResponseItem
            {
                RequestIndex = index,
                Fault = new OrganizationServiceFault { ErrorCode = code, Message = message },
            });
        }

        var response = new ExecuteMultipleResponse();
        response.Results["Responses"] = items;
        response.Results["IsFaulted"] = faults.Length > 0;
        return response;
    }

    public static OnlineConnectionContext Connection() => new("https://dev.example.test", "token");
}
