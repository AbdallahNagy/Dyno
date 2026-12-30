using System.Text.Json;

namespace Dyno.Api.Tools.Agent.Kernel;

/// <summary>The part of every apply spec the kernel reads: the solution changes go into.</summary>
public interface IApplySpec
{
    string? Solution { get; }
}

/// <summary>A component family's planner. It only reads; the kernel runs and verifies what it plans.</summary>
public interface IComponentPlanner<in TSpec>
{
    Task<Plan> PlanAsync(TSpec spec, PlanContext context, CancellationToken ct);
}

/// <summary>What a planner reads with. Made fresh for each plan, so a re-check or verification never sees stale metadata.</summary>
public sealed class PlanContext(IAgentClient client, Capabilities capabilities, string connectionKey)
{
    private Task<int>? baseLanguage;
    private readonly Dictionary<string, Task<SolutionContext>> solutions = new(StringComparer.OrdinalIgnoreCase);

    public IAgentClient Client { get; } = client;

    public Capabilities Capabilities { get; } = capabilities;

    public string ConnectionKey { get; } = connectionKey;

    public MetadataCache Metadata { get; } = new(client);

    public Task<int> BaseLanguageAsync(CancellationToken ct) => baseLanguage ??= Labels.BaseLanguageAsync(Client, ct);

    public Task<SolutionContext> SolutionAsync(string solution, CancellationToken ct)
    {
        if (!solutions.TryGetValue(solution, out var found))
            solutions[solution] = found = SolutionContext.ResolveAsync(Client, solution, ct);
        return found;
    }
}

/// <summary>A family as the routes see it: a name, and plans made from a JSON spec.</summary>
public interface IApplyFamily
{
    string Name { get; }

    /// <summary>Reads the spec, or throws an <see cref="AgentProblemException"/> that says what is wrong with it.</summary>
    IApplySpec ReadSpec(JsonElement spec);

    Task<Plan> PlanAsync(IApplySpec spec, PlanContext context, CancellationToken ct);

    /// <summary>
    /// The spec verification plans with after the steps ran. Normally the same spec; a family whose spec asks to run
    /// a step even when nothing differs (a forced re-import) answers the spec without that request.
    /// </summary>
    IApplySpec ForVerification(IApplySpec spec) => spec;

    /// <summary>
    /// False for a family whose steps are not safe to run twice (record creates and updates). Its plan cannot be made
    /// again to find what is left, so after a partial run the remaining steps are the ones that did not run.
    /// </summary>
    bool Idempotent => true;
}

public sealed class ApplyFamily<TSpec>(
    string name, IComponentPlanner<TSpec> planner, Func<TSpec, TSpec>? forVerification = null, bool idempotent = true) : IApplyFamily
    where TSpec : class, IApplySpec
{
    public string Name => name;

    public bool Idempotent => idempotent;

    public IApplySpec ForVerification(IApplySpec spec) => forVerification is null ? spec : forVerification((TSpec)spec);

    public IApplySpec ReadSpec(JsonElement spec)
    {
        try
        {
            return spec.Deserialize<TSpec>(JsonSerializerOptions.Web)
                ?? throw new AgentProblemException(AgentFaults.InvalidRequest("The spec must be a JSON object."));
        }
        catch (JsonException ex)
        {
            throw new AgentProblemException(AgentFaults.InvalidRequest($"The spec is not valid for {name}: {ex.Message}"));
        }
    }

    public Task<Plan> PlanAsync(IApplySpec spec, PlanContext context, CancellationToken ct) =>
        planner.PlanAsync((TSpec)spec, context, ct);
}

public sealed record KernelOptions(TimeSpan LockTimeout, RetryPolicy Retry)
{
    /// <summary>Changes made but not yet published, shared by every kernel built with these options.</summary>
    public PendingPublishes Pending { get; init; } = new();

    public static KernelOptions Default { get; } = new(TimeSpan.FromSeconds(60), new RetryPolicy());
}

/// <summary>
/// Plan, check, run, publish, verify. The approved plan's hash must match a fresh plan made under the components'
/// locks, so what runs is what the user approved.
/// </summary>
public sealed class ApplyKernel(IApplyFamily family, Func<PlanContext> newContext, KernelOptions? options = null)
{
    private readonly KernelOptions options = options ?? KernelOptions.Default;

    /// <summary>Code for a partly applied call whose changes were made but whose publish failed.</summary>
    public const string NotPublishedCode = "NotPublished";

    public async Task<PlanPreview> PlanAsync(IApplySpec spec, CancellationToken ct) =>
        (await PlanWithPendingAsync(spec, newContext(), ct)).ToPreview();

    /// <summary>The family's plan, with a publish step in front when its components still wait to be published.</summary>
    private async Task<Plan> PlanWithPendingAsync(IApplySpec spec, PlanContext context, CancellationToken ct) =>
        options.Pending.AddTo(await family.PlanAsync(spec, context, ct), context.ConnectionKey);

    public async Task<ApplyResult> ApplyAsync(IApplySpec spec, string approvedHash, CancellationToken ct)
    {
        var firstContext = newContext();
        var first = await family.PlanAsync(spec, firstContext, ct);
        // Names such as entity:account are the same in every environment, and a change in one must not wait for another.
        // The publish key already names its environment.
        var publish = Locks.PublishKey(firstContext.ConnectionKey);
        var keys = first.LockKeys.Select(lockKey => lockKey == publish ? lockKey : $"{firstContext.ConnectionKey}|{lockKey}");
        using var held = await Locks.TryHoldAllAsync(keys, options.LockTimeout, ct);
        if (held is null)
        {
            return ApplyResult.Refused(
                ApplyResult.LockTimeoutCode,
                "Another change to the same components did not finish in time. Nothing was changed; run the call again.");
        }

        var context = newContext();
        var plan = await PlanWithPendingAsync(spec, context, ct);
        if (!string.Equals(plan.Hash, approvedHash, StringComparison.Ordinal))
        {
            return ApplyResult.Refused(
                ApplyResult.PlanChangedCode,
                "The environment changed after the plan was approved. Nothing was changed; run the call again to see the new plan.",
                plan);
        }

        if (plan.IsEmpty) return ApplyResult.Unchanged(plan.Warnings);

        var execution = await new PlanExecutor(context.Client, options.Retry, context.ConnectionKey, options.Pending)
            .RunAsync(plan, spec.Solution, ct);
        if (!family.Idempotent)
        {
            options.Pending.Remember(context.ConnectionKey, plan.LockKeys, execution.Unpublished);
            return CombineNotIdempotent(plan, execution);
        }

        var verifyContext = newContext();
        var verification = await family.PlanAsync(family.ForVerification(spec), verifyContext, ct);
        // A component created by this call locks under a new key once it exists (a form by its id), so the pending
        // publish is kept under the keys of both plans: the same spec sent again finds it either way.
        options.Pending.Remember(context.ConnectionKey, plan.LockKeys.Concat(verification.LockKeys), execution.Unpublished);
        verification = options.Pending.AddTo(verification, verifyContext.ConnectionKey);
        return Combine(plan, execution, verification);
    }

    /// <summary>
    /// For a family whose steps must not run twice: what remains is exactly the steps that did not finish, so sending
    /// the whole spec again would repeat the done ones. The result says so.
    /// </summary>
    public static ApplyResult CombineNotIdempotent(Plan plan, Execution execution)
    {
        var left = plan.Steps.Where((_, i) => i >= execution.Steps.Count || execution.Steps[i].Status != StepStatus.Done).ToList();
        var result = Combine(plan, execution, new Plan(left));
        if (result.Outcome != ApplyOutcome.PartlyApplied) return result;
        return result with
        {
            Warnings = [.. result.Warnings,
                "The done steps already ran and are not safe to run again. Send only the operations listed in remaining, not the whole spec."],
        };
    }

    public static ApplyResult Combine(Plan plan, Execution execution, Plan verification)
    {
        var warnings = plan.Warnings.Concat(execution.Warnings).ToList();
        var remaining = new RemainingPlan(verification.Steps.Select(PlanStepDto.From).ToList());

        ApplyOutcome outcome;
        string? code = execution.StopCode;
        string? message = execution.StopMessage;
        if (!execution.Changed && execution.Stopped)
        {
            outcome = ApplyOutcome.Failed;
        }
        else if (execution.Stopped || !verification.IsEmpty || execution.Warnings.Count > 0)
        {
            outcome = ApplyOutcome.PartlyApplied;
            if (code is null && execution.Unpublished.Count > 0)
            {
                code = NotPublishedCode;
                message = "The changes were made but not published. Send the same spec again to publish them.";
            }
            else if (code is null && !verification.IsEmpty)
            {
                code = "VerificationFailed";
                message = "Every step ran, but the environment still differs from the spec. See remaining.";
            }
        }
        else
        {
            outcome = ApplyOutcome.Applied;
        }

        return new ApplyResult(outcome, execution.Steps, execution.Published, remaining, warnings, code, message);
    }
}
