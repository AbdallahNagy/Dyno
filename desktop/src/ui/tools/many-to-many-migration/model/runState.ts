import type { ManyToManyJobStatus, RunManyToManyArgs } from "../api/useRunJobs";

export type ManyToManySettings = Omit<RunManyToManyArgs, "targetConnectionId" | "confirmedDisassociateCount">;

export type TargetState = "pending" | "running" | "succeeded" | "partial" | "failed";

export function isJobActive(job: ManyToManyJobStatus | undefined): boolean {
  return job?.status === "queued" || job?.status === "running";
}

/** Results count only for the exact settings they ran with. Any change starts a new run. */
export function settingsKey(settings: ManyToManySettings): string {
  return JSON.stringify([
    settings.sourceConnectionId,
    settings.schemaName,
    settings.entity1Filter ?? "",
    settings.entity2Filter ?? "",
    settings.associate,
    settings.disassociate,
  ]);
}

export function targetState(result: ManyToManyJobStatus | undefined, running: boolean): TargetState {
  if (running) return "running";
  if (!result) return "pending";
  if (result.status === "failed") return "failed";
  return result.failed > 0 ? "partial" : "succeeded";
}

/** Targets that have not finished with these settings, in the user's order. */
export function nextPendingTargets(
  targetIds: string[],
  results: Record<string, ManyToManyJobStatus>,
  runningIds: ReadonlySet<string>,
): string[] {
  return targetIds.filter((id) => !results[id] && !runningIds.has(id));
}

export function resultSummary(
  job: Pick<ManyToManyJobStatus, "associated" | "alreadyLinked" | "notFound" | "failed" | "disassociated">,
): string {
  const parts = [
    `${job.associated} associated`,
    `${job.alreadyLinked} already linked`,
    `${job.notFound} not found`,
    `${job.failed} failed`,
  ];
  if (job.disassociated > 0) parts.splice(3, 0, `${job.disassociated} disassociated`);
  return parts.join(" · ");
}

export const targetStateLabels: Record<TargetState, string> = {
  pending: "Not run",
  running: "Running",
  succeeded: "Done",
  partial: "Done with errors",
  failed: "Failed",
};

export const DISASSOCIATE_EXPLANATION =
  "Disassociate removes links from the target. In each target, every link of this relationship that matches " +
  "the filters and is not among the source associations is removed. With no filters this means every link of " +
  "the relationship that is not in the source. Removed links cannot be restored from here.";
