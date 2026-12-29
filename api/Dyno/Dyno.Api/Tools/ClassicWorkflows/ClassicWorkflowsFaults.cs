using System.ServiceModel;
using Dyno.Api.Services;
using Microsoft.Xrm.Sdk;

namespace Dyno.Api.Tools.ClassicWorkflows;

public sealed record ClassicWorkflowsProblem(int Status, string Code, string Message);

public sealed record ClassicWorkflowsResult<T>(T? Value, ClassicWorkflowsProblem? Problem)
{
    public static ClassicWorkflowsResult<T> Ok(T value) => new(value, null);

    public static ClassicWorkflowsResult<T> Fail(ClassicWorkflowsProblem problem) => new(default, problem);
}

public static class ClassicWorkflowsFaults
{
    public const int ObjectDoesNotExist = unchecked((int)0x80040217);
    public const int PrivilegeDenied = unchecked((int)0x80040220);
    public const int AccessDenied = unchecked((int)0x80048306);
    public const int NumberOfRequestsLimitExceeded = unchecked((int)0x80072322);
    public const int TimeLimitExceeded = unchecked((int)0x80072321);
    public const int ConcurrencyLimitExceeded = unchecked((int)0x80072326);

    public static ClassicWorkflowsProblem NotFound() =>
        new(StatusCodes.Status404NotFound, "ProcessNotFound", "This workflow or action was not found in this environment.");

    public static ClassicWorkflowsProblem From(Exception exception)
    {
        var fault = exception as FaultException<OrganizationServiceFault>
            ?? exception.InnerException as FaultException<OrganizationServiceFault>;
        var message = DataverseErrorFormatter.Format(exception);
        switch (fault?.Detail.ErrorCode)
        {
            case ObjectDoesNotExist:
                return NotFound();
            case PrivilegeDenied or AccessDenied:
                return new ClassicWorkflowsProblem(
                    StatusCodes.Status403Forbidden,
                    "PrivilegeDenied",
                    "You do not have permission to read processes in this environment. "
                    + $"Your security role needs read access to the Process table (prvReadWorkflow). {message}");
            case NumberOfRequestsLimitExceeded or TimeLimitExceeded or ConcurrencyLimitExceeded:
                return new ClassicWorkflowsProblem(StatusCodes.Status429TooManyRequests, "ServiceProtection", $"{message}{RetryAfter(fault)}");
            default:
                return new ClassicWorkflowsProblem(StatusCodes.Status400BadRequest, "DataverseFault", message);
        }
    }

    // On-premises does not send Retry-After.
    private static string RetryAfter(FaultException<OrganizationServiceFault> fault) =>
        fault.Detail.ErrorDetails is { } details && details.Contains("Retry-After")
        && details["Retry-After"]?.ToString() is { Length: > 0 } wait
            ? $" Retry after {wait}."
            : "";
}
