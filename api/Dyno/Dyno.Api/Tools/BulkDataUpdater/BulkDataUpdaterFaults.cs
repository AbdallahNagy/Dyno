using System.ServiceModel;
using Microsoft.Xrm.Sdk;
using Dyno.Api.Services;

namespace Dyno.Api.Tools.BulkDataUpdater;

public sealed record BulkDataUpdaterProblem(int Status, string Code, string Message);

public sealed record BulkDataUpdaterResult<T>(T? Value, BulkDataUpdaterProblem? Problem)
{
    public static BulkDataUpdaterResult<T> Ok(T value) => new(value, null);

    public static BulkDataUpdaterResult<T> Fail(BulkDataUpdaterProblem problem) => new(default, problem);
}

public static class BulkDataUpdaterFaults
{
    public const int NumberOfRequestsLimitExceeded = unchecked((int)0x80072322);
    public const int TimeLimitExceeded = unchecked((int)0x80072321);
    public const int ConcurrencyLimitExceeded = unchecked((int)0x80072326);

    public static BulkDataUpdaterProblem Local(string code, string message) =>
        new(StatusCodes.Status400BadRequest, code, message);

    public static BulkDataUpdaterProblem From(Exception exception)
    {
        var fault = Unwrap(exception);
        var message = DataverseErrorFormatter.Format(exception);
        if (fault is not null && IsServiceProtection(fault.Detail.ErrorCode))
            return new BulkDataUpdaterProblem(StatusCodes.Status429TooManyRequests, "ServiceProtection", message);
        return new BulkDataUpdaterProblem(StatusCodes.Status400BadRequest, "DataverseFault", message);
    }

    public static FaultException<OrganizationServiceFault>? Unwrap(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is FaultException<OrganizationServiceFault> fault) return fault;
        }

        return null;
    }

    public static bool IsServiceProtection(int errorCode) =>
        errorCode is NumberOfRequestsLimitExceeded or TimeLimitExceeded or ConcurrencyLimitExceeded;

    /// <summary>The batch-size limit carried by an ExecuteMultiple fault, when that is why it failed.</summary>
    public static int? MaxBatchSize(OrganizationServiceFault? fault)
    {
        if (fault?.ErrorDetails is not { } details || !details.Contains("MaxBatchSize")) return null;
        return details["MaxBatchSize"] switch
        {
            int value => value,
            long value => (int)value,
            string text when int.TryParse(text, out var parsed) => parsed,
            _ => null,
        };
    }

    /// <summary>Readable text for a per-record fault.</summary>
    public static string ItemMessage(OrganizationServiceFault fault)
    {
        var code = fault.ErrorCode != 0 ? $" (0x{fault.ErrorCode:X8})" : "";
        var text = string.IsNullOrWhiteSpace(fault.Message) ? "Dataverse error" : fault.Message.Trim();
        return $"{text}{code}";
    }
}
